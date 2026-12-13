import { useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import { Activity, ArrowLeft, ArrowRight, BookOpen, FolderOpen, Map, Plus, RefreshCw, Route, Settings, X } from "lucide-react";
import { CampusScene } from "./CampusScene";
import { campusImage } from "./campusMap";
import { campusAsset } from "./campusAssets";
import { campusRoles, campusRooms, isOfficeRole, roleKeys, roomKeys, type CampusRoom, type OfficeRole } from "./campusRegistry";
import { allChapterKeys, chapterMeta, go, statuses, type D } from "./domain";
import { EvidencePane, SectionEvidence, SourceModal } from "./Evidence";
import { Brand } from "./navigation";
import { CampusPaperReport } from "./CampusPaperReport";
import { campusReportAvailable } from "./campusWorkflow";
import { actualActor, officeReportAvailable, useOfficeProjectState, type WorkspaceSnapshot } from "./ResearchOffice";
import { api, Btn, ErrorNote, Modal } from "./shared";
import { publishedChapter, reportCompletion, reportReady } from "./writing";

export function officeStatus(project: D, actor = "") {
  if (reportReady(project)) return "完整报告已就绪";
  if (project.status === "completed" && project.report_state === "evidence") return "待核实资料版";
  if (project.status === "completed") return "阶段成果已保存";
  return actor && project.status === "running" ? actor + "正在处理" : statuses[project.status] || "研究项目";
}

function nextAction(project: D) {
  if (project.status === "ready") return ["确认研究计划", "clarify"] as const;
  if (reportReady(project)) return ["阅读完整报告", "report"] as const;
  if (project.status === "completed" && project.report_state === "evidence") return ["查看资料版", "report"] as const;
  return [["paused", "interrupted", "failed", "needs_attention"].includes(project.status)
    ? "继续处理研究" : "查看任务", "workspace"] as const;
}

const smallPanelNames: Record<string, string> = {
  reception: "项目柜", archive: "本轮资料柜", board: "计划白板",
  review: "证据核对台", team: "研究员名册", report: "阅读桌",
};

export function PixelOfficeHome({ caps, projects, projectId, room, sceneRun, onProject, onNew, onSample, onModelSettings, modelPanel, workbench, workspaceSnapshot, formalHref, watchProject }: {
  caps: D | null;
  projects: D[];
  projectId: string | null;
  sceneRun: string | null;
  room: CampusRoom;
  onProject: (id: string | null) => void;
  onNew: () => void;
  onSample: () => void;
  onModelSettings: (open: boolean) => void;
  modelPanel?: ReactNode;
  workspaceSnapshot?: WorkspaceSnapshot | null;
  formalHref: string;
  watchProject: boolean;
  workbench?: { title: string; content: ReactNode; role?: OfficeRole; reading?: boolean; progress?: boolean; chat?: boolean;
    dialogue?: "intake" | "plan"; dismissOnBackdrop?: boolean };
}) {
  const [deliveredRun, setDeliveredRun] = useState<string | null>(null);
  const [dismissedDelivery, setDismissedDelivery] = useState<string | null>(null);
  const onDelivery = useCallback((id: string) => {
    setDeliveredRun(id);
    setDismissedDelivery(null);
  }, []);
  const reenact = !!projectId && projectId === sceneRun;
  const watching = reenact && deliveredRun !== projectId;
  const { project, syncedAt, error, retry } = useOfficeProjectState(projectId ?? undefined, watching || watchProject, workspaceSnapshot);
  const [follow, setFollow] = useState(false);
  const [panel, setPanel] = useState<string | null>(null);
  const [source, setSource] = useState<D | null>(null);
  const [map, setMap] = useState(false);
  const [command, setCommand] = useState("");
  const [commandError, setCommandError] = useState("");
  const [area, setArea] = useState(room);
  const [travel, setTravel] = useState(0);
  const receipt = useRef<{ action: string; id: string } | null>(null);
  const backdropPressed = useRef(false);
  const actor = error ? "" : actualActor(project);
  const completion = project && reportCompletion(project);
  const action = project && nextAction(project);
  const role = panel?.startsWith("role:") ? panel.slice(5) : undefined;
  const resident = isOfficeRole(role) ? campusRoles[role] : null;
  const brief = project?.brief ?? projects.find(item => item.id === projectId)?.brief;
  const hasReport = campusReportAvailable(project);
  const sample = caps?.office_sample;
  const currentRoom = campusRooms[area];
  const showingTools = !!workbench;
  const active = !error && ["queued", "running", "pausing"].includes(project?.status || "");
  const delivering = watching && hasReport && ["completed", "needs_attention", "failed", "interrupted"].includes(project?.status);
  const deliveryVisible = reenact && deliveredRun === projectId && dismissedDelivery !== projectId && !showingTools && !panel && !map && !modelPanel;
  const revisit = (destination: CampusRoom) => {
    if (room === destination && !showingTools) setTravel(value => value + 1);
  };

  useEffect(() => setFollow(!!sceneRun), [sceneRun]);
  useEffect(() => {
    setPanel(null);
    setSource(null);
    setMap(false);
  }, [room, showingTools]);
  useEffect(() => {
    if (error === "missing") {
      onProject(null);
      go("home/reception");
    }
  }, [error, onProject]);
  useEffect(() => {
    if (!showingTools) return;
    const escape = (event: KeyboardEvent) => {
      if (event.key === "Escape" && !event.defaultPrevented && !document.querySelector("[aria-modal=true]"))
        go("home/" + room);
    };
    window.addEventListener("keydown", escape);
    return () => window.removeEventListener("keydown", escape);
  }, [room, showingTools]);

  function select(target: string) {
    if (target === "clerk") {
      if (hasReport) setPanel("folio");
      else if (project && project.status !== "ready") go("workspace/" + project.id);
      else onNew();
      return;
    }
    if (target === "new") { onNew(); return; }
    if (["assistant", "documents", "quality"].includes(target)) { go(target); return; }
    if (target === "plan") { projectId ? go("clarify/" + projectId) : onNew(); return; }
    if (target === "workspace" && projectId) { go("workspace/" + projectId); return; }
    if (target === "report") {
      setPanel(hasReport ? "folio" : "report");
      return;
    }
    if (target === "export") {
      if (project && hasReport) go("report/" + project.id + "/export");
      else setPanel("report");
      return;
    }
    setPanel(target === "workspace" ? "reception" : target);
  }

  const tasks = project && resident ? allChapterKeys(project.brief)
    .filter(key => chapterMeta(project.brief, caps, key).actor === resident.actor) : [];
  const disputes: D[] = (project?.evidence_quality?.numeric_checks || []).filter((issue: D) => issue.code === "different_values");
  const pending: string[] = project?.report_summary?.pending || [];
  const checkedSections = Object.entries<D>(project?.evidence_quality?.sections || {});
  const rewriting = Object.values<D>(project?.chapter_rewrites || {}).some(node => node.status === "running");
  const canRewrite = !error && !!project && project.brief.mode === "ai" && !!caps?.ai_available &&
    ["completed", "needs_attention", "failed", "interrupted"].includes(project.status) && !!project.passages.length;
  const next = () => {
    onModelSettings(false);
    setMap(false);
    if (hasReport) setPanel(previous => previous === "folio" ? null : "folio");
    else if (project && action) go(action[1] + "/" + project.id);
    else onNew();
  };
  const newResearch = () => {
    setPanel(null);
    setMap(false);
    onModelSettings(false);
    onNew();
  };
  const toggleProgress = () => {
    setPanel(null);
    setMap(false);
    onModelSettings(false);
    go(workbench?.progress ? "home/" + room : "workspace/" + projectId);
  };
  const dismissWorkbench = () => go("home/" + room);

  async function runCommand(action: string, chapter?: string) {
    if (!project || error || command) return;
    const receiptKey = project.id + "/" + action + "/" + (chapter || "");
    setCommand(action);
    setCommandError("");
    try {
      if (chapter) {
        if (receipt.current?.action !== receiptKey) receipt.current = { action: receiptKey, id: crypto.randomUUID() };
        await api("/projects/" + project.id + "/chapters/" + chapter + "/rewrite", { request_id: receipt.current.id });
        receipt.current = null;
      } else {
        await api("/projects/" + project.id + "/" + action, {});
      }
      retry();
    } catch (err) {
      setCommandError((err as Error).message);
    } finally {
      setCommand("");
    }
  }

  return <div className="campus" data-tools={showingTools}>
    <header className="campus-top campus-glass">
      <a className="campus-brand" href="#/home/reception" aria-label="研序接待门"
        onClick={() => revisit("reception")}><Brand small /></a>
      <span className="campus-location"><strong>{currentRoom.name}</strong></span>
      <div className="campus-project" aria-label="当前研究项目">
        {brief && <strong title={brief.industry}>{brief.industry}</strong>}
        <span role="status">{error === "offline" ? "同步中断" :
          project ? (delivering ? (reportReady(project) ? "报告已就绪 · 正在送达" : "阶段成果正在送达") : officeStatus(project, actor))
            : projectId ? "正在读取项目" : "未选择项目"}</span>
        {completion && <span className="campus-tally">{completion.accepted}/{completion.total} 章</span>}
        {error === "offline" && <button type="button" aria-label="重试同步" title={syncedAt ? "上次同步 " + new Date(syncedAt).toLocaleTimeString("zh-CN") : "重试同步"}
          onClick={retry}><RefreshCw size={15} /></button>}
      </div>
      <nav className="campus-top-tools" aria-label="研究所快捷入口">
        <a href={formalHref} className="campus-top-action campus-return">
          <ArrowLeft size={16} aria-hidden="true" /><span>返回正式版</span>
        </a>
        <button type="button" className="campus-top-action" aria-label="模型设置" title="模型设置" aria-expanded={!!modelPanel}
          onClick={() => { setPanel(null); setMap(false); onModelSettings(!modelPanel); }}><Settings size={16} /></button>
        <button type="button" className="campus-top-action campus-new" onClick={newResearch}>
          <Plus size={16} /><span>新建研究</span>
        </button>
        <button type="button" className="campus-top-action" aria-expanded={panel === "reception"}
          onClick={() => { onModelSettings(false); setMap(false); setPanel(previous => previous === "reception" ? null : "reception"); }}>
          <FolderOpen size={16} /><span>项目</span>
        </button>
        {projectId && <button type="button" className="campus-top-action campus-progress"
          aria-expanded={!!workbench?.progress} data-active={active} onClick={toggleProgress}>
          <Activity size={16} /><span>研究进度</span>
        </button>}
        {project && (hasReport || !active) && <button type="button" className="campus-top-action campus-next" onClick={next}
          aria-expanded={hasReport ? panel === "folio" : undefined}>
          {hasReport ? "翻阅报告" : action?.[0] || "打开项目"}<ArrowRight size={16} />
        </button>}
        {workbench ? <a className="campus-top-action campus-map-link" href={"#/home/" + room} aria-label="返回场景" title="返回场景"><Map size={17} /><span>返回场景</span></a>
          : <button type="button" aria-label="地图" title="地图" className="campus-top-action campus-map-link"
            onClick={() => { setPanel(null); onModelSettings(false); setMap(true); }}><Map size={17} /></button>}
      </nav>
    </header>

    <div className="campus-viewport">
      <CampusScene room={room} area={area} travel={travel} projectId={projectId}
        project={error ? null : project} reenact={reenact} follow={follow && watching}
        onDelivery={onDelivery} onExplore={() => setFollow(false)} focused={workbench?.role ?? (isOfficeRole(role) ? role : undefined)}
        blocked={showingTools || panel !== null || source !== null || map || !!modelPanel} onSelect={select} onArea={setArea} />
      {!showingTools && panel === null && watching && (active || delivering) && <div className="campus-observe">
        <button type="button" aria-pressed={follow} onClick={() => setFollow(value => !value)}><Route size={16} />
          {follow ? "跟随送件中" : "跟随送件"}</button>
      </div>}
      {project && deliveryVisible && <aside className="campus-delivery" aria-label="送达通知">
        <BookOpen size={17} aria-hidden="true" />
        <strong role="status">{reportReady(project) ? "报告已送达" : "阶段成果已送达"}</strong>
        <Btn onClick={() => setDismissedDelivery(projectId)}>确认</Btn>
      </aside>}
      {workbench && <div className="campus-workbench-backdrop" aria-hidden="true"
        onPointerDown={event => { backdropPressed.current = event.button === 0; }}
        onPointerCancel={() => { backdropPressed.current = false; }}
        onClick={() => {
          if (workbench.dismissOnBackdrop && backdropPressed.current) dismissWorkbench();
          backdropPressed.current = false;
        }} />}
      {workbench?.chat && <div className="campus-chat-slot"
        data-side={workbench.role && campusRoles[workbench.role].position[0] >= 62 ? "left" : "right"}>
        {workbench.content}
      </div>}
      {workbench && !workbench.chat && <section className={`campus-surface campus-glass${workbench.reading ? " campus-reading" : " campus-dark-panel"}`}
        data-dialogue={workbench.dialogue} aria-label={workbench.title}>
        <header className="campus-surface-title">
          {workbench.dialogue && <span className="campus-speaker" aria-hidden="true" />}
          <h2>{workbench.title}</h2>
          <a href={"#/home/" + room} aria-label="关闭操作台" title="关闭操作台"><X size={22} /></a>
        </header>
        <div className="campus-surface-body">{workbench.content}</div>
      </section>}
    {modelPanel}
    {map && <Modal title="研究所地图" dismissOnBackdrop onClose={() => setMap(false)} className="campus-dialog campus-overview campus-dark-panel">
      <div className="campus-overview-map">
        <img src={campusImage} className="campus-overview-image" alt="从左下接待门过石桥，沿河途经档案馆、温室和研究主楼，向上到钟楼及印刷室" />
        {roomKeys.map((id, index) => {
          const [x, y] = campusRooms[id].arrival;
          return <span key={id} className="campus-overview-pin" aria-hidden="true" data-current={area === id}
            style={{ left: x + "%", top: y + "%" }}>{index + 1}</span>;
        })}
      </div>
      <ol className="campus-route-picker">
        {roomKeys.map(id => <li key={id}><a href={"#/home/" + id} aria-current={area === id ? "location" : undefined}
          onClick={() => { setMap(false); revisit(id); }}>{campusRooms[id].name}</a></li>)}
      </ol>
    </Modal>}

    {panel && !source && <Modal title={panel === "folio" ? "阅读桌上的报告" : resident?.name || smallPanelNames[panel] || "研究所"}
      onClose={() => setPanel(null)} className={panel === "folio" ? "campus-folio-modal campus-dark-panel" : "campus-dialog campus-dark-panel"}
      overlayClassName={panel === "folio" ? "campus-folio-overlay campus-top-overlay" :
        panel === "reception" ? "campus-project-overlay campus-top-overlay" : "campus-conversation"} dismissOnBackdrop>
      <ErrorNote error={commandError} />
      {panel === "reception" && <>
        <div className="campus-actions">
          {sample && <Btn onClick={onSample}>新能源汽车示例</Btn>}
          <Btn onClick={() => go("library")}>全部研究</Btn>
        </div>
        <div className="campus-project-list">
          {projects.length === 0 && <p>暂无已保存的研究。</p>}
          {projects.map(item => <button key={item.id} type="button" aria-pressed={item.id === projectId}
            title={reportReady(item) ? "打开报告并设为当前项目" : "设为当前项目"}
            onClick={() => {
              onProject(item.id);
              setPanel(null);
              if (reportReady(item)) go("report/" + item.id);
              else if (workbench) dismissWorkbench();
            }}>
            <div><strong>{item.brief.industry}</strong><small>{item.brief.region} · {item.brief.period}</small></div>
            <span>{officeStatus(item)}</span>
          </button>)}
        </div>
      </>}
      {panel === "archive" && <>
        <div className="campus-actions"><Btn onClick={() => go("documents")}>打开档案馆／导入资料</Btn></div>
        {project ? <EvidencePane key={project.id} r={project} onSelect={setSource} /> : <p>选择项目后可看本轮来源。</p>}
      </>}
      {panel === "board" && <>
        {project ? <>
          <h3>{brief.industry}</h3>
          <p className="campus-dialog-status">{officeStatus(project, actor)} · {completion?.accepted}/{completion?.total} 章</p>
          <ol className="campus-board-chapters">
            {allChapterKeys(project.brief).map(key => (
              <li key={key}>{chapterMeta(project.brief, caps, key).title}
                <span>{publishedChapter(project, key) ? "已采纳" : project.nodes?.[key]?.status === "running" ? "执行中" :
                  project.sections?.[key] ? "待处理" : "待执行"}</span>
              </li>
            ))}
          </ol>
          <div className="campus-actions">
            <Btn primary onClick={() => go("clarify/" + project.id)}>打开研究计划</Btn>
            <Btn onClick={() => go("workspace/" + project.id)}>任务与恢复</Btn>
            {project.status === "running" && <Btn disabled={!!command || !!error} onClick={() => void runCommand("pause")}>暂停</Btn>}
            {project.status === "paused" && <Btn disabled={!!command || !!error} onClick={() => void runCommand("resume")}>继续</Btn>}
            {["queued", "running", "paused", "pausing"].includes(project.status) &&
              <Btn disabled={!!command || !!error} onClick={() => {
                if (window.confirm("停止本轮执行并保留已有结果？")) void runCommand("stop");
              }}>停止</Btn>}
          </div>
        </> : <><p>选择项目后可核对章节和执行进度。</p><Btn onClick={onNew}>新建研究</Btn></>}
      </>}
      {panel === "report" && <>
        <p>报告尚未生成。可先查看任务或创建研究。</p>
        <Btn onClick={next}>{projectId ? "查看项目" : "新建研究"}</Btn>
      </>}
      {panel === "folio" && project && <CampusPaperReport key={project.id} project={project} caps={caps} onSource={setSource}
        rewriteBusy={!!command || rewriting} rewriteError={commandError}
        onRewrite={canRewrite ? key => void runCommand("rewrite", key) : undefined} />}
      {panel === "team" && <div className="campus-project-list">
        {roleKeys.filter(id => campusRoles[id].room === "research").map(id => (
          <button key={id} type="button" onClick={() => setPanel("role:" + id)}>
            <div><strong>{campusRoles[id].name}</strong><small>{campusRoles[id].focus}</small></div>
            <span>{actor === campusRoles[id].actor ? "正在处理" : "查看工位"}</span>
          </button>
        ))}
      </div>}
      {panel === "review" && <>
        {project ? <>
          <p className="campus-dialog-status">已采纳 {completion?.accepted} / {completion?.total} 章 · {officeStatus(project, actor)}</p>
          {disputes.map((conflict, index) => <section className="campus-review-card" key={index}>
            <strong>{conflict.title || conflict.message || conflict.name || "同口径数字对照"}</strong>
            <div className="campus-compare">
              {conflict.metric_ids.map((id: string) => {
                const metric = project.metrics.find((item: D) => item.id === id);
                const origin = project.sources.find((item: D) => item.id === metric?.source_id);
                return metric && <button type="button" key={id} className="campus-review-value"
                  onClick={() => setSource({ metric, source: origin })} disabled={!origin}>
                  <strong>{metric.name} {metric.value}{metric.unit}</strong>
                  <span>{metric.period} · {metric.region} · {metric.scope}</span>
                  <span>{origin?.title}</span>
                </button>;
              })}
            </div>
          </section>)}
          {pending.map(key => {
            const draft = project.sections?.[key];
            return <section className="campus-review-card" key={key}>
              <strong>{chapterMeta(project.brief, caps, key).title}</strong>
              <p>{draft?.review?.reason || draft?.failure?.reason || draft?.gaps?.join("，") || "尚无可采纳结论。"}</p>
              {canRewrite && <Btn disabled={!!command || rewriting}
                onClick={() => void runCommand("rewrite", key)}>重写本章</Btn>}
            </section>;
          })}
          {!disputes.length && !pending.length && <p>当前没有需要处理的复核条目。</p>}
          {!!checkedSections.length && <details className="campus-review-card">
            <summary>{checkedSections.length} 章的检查记录</summary>
            {checkedSections.map(([key, entry]) => <section className="campus-review-record" key={key}>
              <h4>{chapterMeta(project.brief, caps, key).title}</h4>
              <SectionEvidence state={entry} coverage={project.source_collection?.coverage?.[key]} />
            </section>)}
          </details>}
          <div className="campus-actions">
            <Btn onClick={() => setPanel("archive")}>对照本轮原文</Btn>
            <Btn onClick={() => go("documents")}>补充资料</Btn>
            <Btn onClick={() => go("workspace/" + project.id)}>任务与恢复</Btn>
            {hasReport && <Btn primary onClick={() => go("report/" + project.id)}>查看章节与返修</Btn>}
          </div>
        </> : <p>选择项目后，复核意见和待核查条目会显示在这里。</p>}
      </>}
      {resident && <>
        <div className="campus-role-card">
          <span className="campus-role-portrait" style={{ backgroundImage: `url("${campusAsset(`campus/${role}.png`)}")` }} />
          <div><strong>{project ? "想聊聊这轮研究吗？" : "有什么想一起研究的？"}</strong>
            <p>{resident.focus}</p></div>
        </div>
        {project && tasks.map(key => {
          const section = project.sections?.[key];
          const meta = chapterMeta(project.brief, caps, key);
          const cited: D[] = section?.evidence_ids ? project.passages.filter((item: D) => section.evidence_ids.includes(item.id)) : [];
          return <section className="campus-review-card" key={key}>
            <strong>{meta.title}</strong>
            <p>{project.nodes?.[key]?.status === "running" ? "执行中" : publishedChapter(project, key) ? "已采纳" :
              section ? "待处理" : "待执行"}</p>
            <p>{publishedChapter(project, key) ? section?.conclusion : meta.task}</p>
            {cited.slice(0, 3).map(item => {
              const origin = project.sources.find((entry: D) => entry.id === item.source_id);
              return origin && <Btn key={item.id} onClick={() => setSource({ passage: item, source: origin })}>{item.title}</Btn>;
            })}
          </section>;
        })}
        <div className="campus-actions">
          {project && <Btn onClick={() => go("workspace/" + project.id)}>查看本轮任务</Btn>}
          {isOfficeRole(role) && <Btn primary onClick={() => go(!error && project && officeReportAvailable(project)
            ? `assistant/digital/${project.id}/${role}` : `assistant/chat/${role}`)}>聊一聊</Btn>}
        </div>
      </>}
    </Modal>}
    {!showingTools && source && <SourceModal selected={source} r={project} onClose={() => setSource(null)} />}
    </div>
    <footer className="campus-dock campus-glass">
      <nav aria-label="研究路线">
        {roomKeys.map(id => <a key={id} href={"#/home/" + id} aria-current={area === id ? "location" : undefined}
          onClick={() => revisit(id)}>{campusRooms[id].name}</a>)}
      </nav>
      {!showingTools && <span className="campus-help">点地面移动 · 点人物或地点交互</span>}
    </footer>
  </div>;
}
