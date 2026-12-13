import React, { useEffect, useRef, useState } from "react";
import {
  Activity,
  Layers,
  BookOpen,
  Pause,
  Play,
  Square,
  RefreshCw,
  ArrowRight,
  Check,
  Library,
  MessageSquare,
  FileText,
  X,
} from "lucide-react";
import {
  type D,
  go,
  active,
  statuses,
  stages,
  allChapterKeys,
  chapterMeta,
} from "./domain";
import { Btn, Modal, ErrorNote, api } from "./shared";
import { TaskHeader } from "./navigation";
import { BriefGuide, PlanContent } from "./Brief";
import { EvidencePane, SourceModal, MetricText } from "./Evidence";
import { Report } from "./Report";
import { ResearcherAvatar } from "./ResearcherAvatar";
import { reportReady, reportCompletion } from "./writing";
import { PlanDiscussion } from "./PlanDiscussion";
import {
  executionTime,
  stepTime,
  duration,
  RuntimeLabel,
  SyncStatus,
} from "./runtime";
const sectionStates: D = {
  analyzed: "已完成分析",
  insufficient: "待补资料",
  failed: "检查未通过，待修改",
  challenged: "待复核",
};
const eventNames: D = {
  assignment: "任务派发",
  thinking: "执行中",
  sources: "资料准备",
  result: "研究发现",
  complete: "本轮结束",
  confirmed: "开始研究",
  failure: "未完成",
  revision: "审核退回 · 修改",
  attention: "研究待处理",
  pause: "暂停请求",
  plan: "研究计划",
  review: "证据复核",
  resume: "继续研究",
  stop: "停止研究",
};
export function Project({ id, page, caps, onNew, onDraft, reportView, onSnapshot }: any) {
  const [r, setR] = useState<D | null>(null),
    [error, setError] = useState(""),
    [busy, setBusy] = useState(false),
    [discussing, setDiscussing] = useState(false),
    [selected, setSelected] = useState<D | null>(null),
    [plan, setPlan] = useState(false),
    [recover, setRecover] = useState(false),
    [consent, setConsent] = useState(false),
    [mobileEvidence, setMobileEvidence] = useState(false),
    [tab, setTab] = useState("stream"),
    [filter, setFilter] = useState(""),
    [clockNow, setClockNow] = useState(Date.now()),
    [lastSyncAt, setLastSyncAt] = useState(0),
    [syncFailed, setSyncFailed] = useState(false);
  const requestKey = useRef(crypto.randomUUID()),
    stream = useRef<HTMLDivElement>(null),
    follow = useRef(true),
    mounted = useRef(true);
  async function load() {
    try {
      const requestedAt = Date.now();
      const v = await api("/projects/" + id);
      if (mounted.current) {
        setR(v);
        const received = Date.now();
        setLastSyncAt(received);
        onSnapshot?.({ project: v, requestedAt, received });
        setClockNow(received);
        setSyncFailed(false);
        setError("");
      }
    } catch (e) {
      if (mounted.current) {
        setSyncFailed(true);
        setError(
          "暂时无法读取状态。正在自动重新连接，研究任务不会因此重复启动。",
        );
      }
    }
  }
  useEffect(() => {
    mounted.current = true;
    let inflight = false;
    async function poll(force = false) {
      if (inflight || (!force && document.hidden)) return;
      inflight = true;
      try {
        await load();
      } finally {
        inflight = false;
      }
    }
    void poll(true);
    const visible = () => {
      if (!document.hidden) void poll(true);
    };
    document.addEventListener("visibilitychange", visible);
    const timer = setInterval(() => void poll(), 2500);
    return () => {
      mounted.current = false;
      clearInterval(timer);
      document.removeEventListener("visibilitychange", visible);
    };
  }, [id]);
  useEffect(() => {
    if (!r || !active(r)) return;
    const ticker = setInterval(() => setClockNow(Date.now()), 1000);
    return () => clearInterval(ticker);
  }, [r?.status]);
  useEffect(() => {
    if (follow.current && page === "workspace")
      stream.current?.scrollTo({ top: stream.current.scrollHeight });
  }, [r?.events.length, page, tab]);
  async function start() {
    if (busy) return;
    setBusy(true);
    setError("");
    try {
      if (recover && checkModel) {
        const { base_url, model, enabled } = await api("/model-settings");
        await api("/model-settings/test", { base_url, model, enabled }, 25000);
      }
      await api("/projects/" + id + "/start", {
        request_id: requestKey.current,
        allow_uncertain: consent,
      });
      requestKey.current = crypto.randomUUID();
      setRecover(false);
      go("workspace/" + id);
      await load();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }
  async function control(action: string) {
    if (busy) return;
    setBusy(true);
    setError("");
    try {
      await api("/projects/" + id + "/" + action, {});
      await load();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }
  if (!r)
    return (
      <div className="immersive">
        <TaskHeader
          title="读取行业研究"
          subtitle="读取保存的任务与来源"
          back="library"
        />
        <ErrorNote error={error} />
        <div className="busy" role="status">
          <RefreshCw size={18} className="spin" />
          <span className="shimmer">正在读取研究空间…</span>
        </div>
      </div>
    );
  const b = r.brief,
    uncertain =
      ["running", "uncertain"].includes(r.source_collection?.status) ||
      Object.entries(r.nodes).some(([key, n]) =>
        !key.includes(":rewrite:") && (n as D).status === "uncertain"),
    viewPlan =
      page === "clarify" || (page === "workspace" && r.status === "ready"),
    isReport = page === "report";
  const readyReport = reportReady(r),
    evidenceReport = r.report_state === "evidence",
    completion = reportCompletion(r);
  const modelIssue = r.completion_control?.model_error?.message;
  const checkModel = b.mode === "ai" && !active(r) && !readyReport &&
    (Boolean(modelIssue) || Object.entries(r.nodes).some(([key, n]) =>
      !key.includes(":rewrite:") && (n as D).status === "uncertain"));
  const recoveryLabel = checkModel ? "检查模型并继续" : "恢复未完成任务";
  const modelMessage = modelIssue || "上次模型请求未确认，请先检查模型连接和账户余额。";
  const reusable = Object.values(r.sections).filter(
    (s: any) => s.recovery?.cached_numeric_check_passed,
  ).length;
  const issues: D[] = r.completion_control?.issues || [];
  const needsSources = !checkModel && !readyReport && issues.length > 0 && issues.every(issue => issue.status === "insufficient") &&
    r.review_status !== "failed" && !uncertain;
  const numberText = (text: string, annotated = true) => (
    <MetricText text={text} r={r} onSelect={setSelected} annotated={annotated} />
  );
  const currentNode = Object.entries(r.nodes).find(
    ([, n]: any) => n.status === "running",
  );
  const currentActor =
    r.source_collection?.status === "running"
      ? "资料管理员"
      : currentNode
        ? (currentNode[1] as D).actor || "研究系统"
        : "研究主控";
  const edit = () =>
    onDraft({
      ...b,
      chapters: [...b.chapters],
      source_ids: [...b.source_ids],
      questions: [...b.questions],
    });
  const phase = stages(r),
    running = active(r) && r.status !== "paused";
  const elapsed = executionTime(r, clockNow, lastSyncAt),
    stepElapsed = stepTime(r, clockNow, lastSyncAt);
  const visibleEvents = filter
    ? r.events.filter(
        (e: D) =>
          e.chapter === filter ||
          e.actor === chapterMeta(b, caps, filter).actor,
      )
    : r.events;
  function editRequirements() {
    if (busy || discussing || r?.plan_proposals?.some((proposal: D) => proposal.status === "pending")) return;
    onDraft(b, id);
  }
  return (
    <div className={"immersive " + (isReport ? "report-page" : "")}>
      <TaskHeader
        title={b.industry}
        subtitle={b.region + " · " + b.period + " · " + b.purpose}
        back={isReport ? "workspace/" + id : viewPlan ? "workspace/" + id : "library"}
        backLabel={viewPlan ? "返回上一步" : undefined}
        onBack={viewPlan && r.status === "ready" ? editRequirements : undefined}
        report={isReport}
        onNew={onNew}
      >
        {!isReport && (
          <>
            <div className="industry-run-status">
              <span className={"badge " + (running ? "running" : "")}>
                {running && <i className="live-dot" />}
                {r.completion_control?.phase === "revising" && active(r)
                  ? `第${r.completion_control.round}轮修改中`
                  : r.completion_control?.phase === "reviewing" && active(r)
                    ? "证据复核中"
                    : evidenceReport ? "报告已生成"
                    : r.status === "completed" && r.outcome === "partial"
                      ? "部分结果已保存"
                      : statuses[r.status]}
              </span>
              <RuntimeLabel value={elapsed} status={r.status} />
            </div>
            <Btn onClick={() => setPlan(true)}>
              <Layers size={16} />
              研究计划
            </Btn>
            {active(r) ? (
              <>
                <Btn
                  disabled={busy}
                  onClick={() =>
                    void control(r.status === "paused" ? "resume" : "pause")
                  }
                >
                  {r.status === "paused" ? (
                    <Play size={15} />
                  ) : (
                    <Pause size={15} />
                  )}{" "}
                  {r.status === "paused"
                    ? "继续"
                    : r.status === "pausing"
                      ? "暂停中"
                      : "暂停"}
                </Btn>
                <button
                  className="icon-button"
                  title="停止研究，保留结果"
                  aria-label="停止研究，保留结果"
                  disabled={busy}
                  onClick={() => void control("stop")}
                >
                  <Square size={17} />
                </button>
              </>
            ) : r.status !== "ready" &&
              !readyReport &&
              b.mode === "ai" ? (
              <Btn onClick={needsSources ? edit : () => setRecover(true)}>
                <RefreshCw size={15} />
                {needsSources ? "补充资料" : recoveryLabel}
              </Btn>
            ) : null}
            <Btn
              primary
              disabled={!readyReport && !evidenceReport}
              onClick={() => go("report/" + id)}
            >
              <BookOpen size={16} />
              {evidenceReport ? "阅读报告" : "阅读完整报告"}
            </Btn>
          </>
        )}
        {isReport && (
          <Btn onClick={() => setPlan(true)}>
            <Layers size={15} />
            研究计划
          </Btn>
        )}
        {!viewPlan && (
          <Btn onClick={() => go("assistant/digital/" + id)}>
            <MessageSquare size={15} />
            {isReport ? "带报告去问" : "研究所"}
          </Btn>
        )}
      </TaskHeader>
      <ErrorNote error={error} />
      {viewPlan ? (
        <div className="clarify-layout">
          <BriefGuide b={b} planning />
          <section className="clarify-main">
            <div className="clarify-content">
              <PlanContent
                r={r}
                caps={caps}
                onEdit={r.status === "ready" ? edit : undefined}
              />
              {r.status === "ready" && (
                <PlanDiscussion
                  r={r}
                  caps={caps}
                  onReload={load}
                  onBusy={setDiscussing}
                />
              )}
            </div>
            <footer className="clarify-footer">
              <span>
                {r.sources.length} 份资料已保存 · {allChapterKeys(b).length}{" "}
                项任务
              </span>
              <div>
                <Btn disabled={discussing || busy} onClick={r.status === "ready" ? editRequirements : () => go("workspace/" + id)}>返回上一步</Btn>
                {r.status === "ready" ? (
                  <Btn
                    primary
                    disabled={
                      busy ||
                      discussing ||
                      r.plan_proposals?.some((p: D) => p.status === "pending")
                    }
                    onClick={start}
                  >
                    {discussing
                      ? "计划讨论中…"
                      : busy
                        ? "正在启动…"
                        : "确认计划，开始研究"}
                    <ArrowRight size={16} />
                  </Btn>
                ) : (
                  <Btn primary onClick={() => go("workspace/" + id)}>
                    查看研究过程
                    <ArrowRight size={16} />
                  </Btn>
                )}
              </div>
            </footer>
          </section>
        </div>
      ) : isReport ? (
        <Report
          openExport={reportView === "export"}
          r={r}
          caps={caps}
          numberText={numberText}
          onSelect={setSelected}
          reload={load}
        />
      ) : (
        <div className="work-grid">
          <aside className="work-left">
            <div className="flow-title">
              <Activity size={17} />
              研究流程
            </div>
            <ol className="research-flow">
              {phase.map((s: D, i: number) => (
                <li
                  className={s.done ? "recorded" : s.running ? "running" : ""}
                  key={s.title}
                >
                  <span>
                    {s.done ? (
                      <Check size={13} />
                    ) : (
                      String(i + 1).padStart(2, "0")
                    )}
                  </span>
                  <div>
                    <strong>{s.title}</strong>
                    <small>{s.detail}</small>
                  </div>
                  {s.running && <i className="live-dot" />}
                </li>
              ))}
            </ol>
            <div className="left-section-title">
              专项任务
              <small>
                {
                  allChapterKeys(b).filter(
                    (k) =>
                      r.sections[k]?.status === "analyzed" &&
                      (b.mode !== "ai" ||
                        r.sections[k]?.review?.supported === true),
                  ).length
                }{" "}
                / {allChapterKeys(b).length} 审核通过
              </small>
            </div>
            <div className="work-task-list">
              {allChapterKeys(b).map((k: string, i: number) => {
                const n = r.nodes[k],
                  s = r.sections[k];
                return (
                  <button
                    key={k}
                    aria-pressed={filter === k}
                    onClick={() => {
                      setFilter(filter === k ? "" : k);
                      follow.current = false;
                    }}
                  >
                    <span className="task-short-id">
                      {String(i + 1).padStart(2, "0")}
                    </span>
                    <ResearcherAvatar
                      actor={chapterMeta(b, caps, k).actor}
                      compact
                    />
                    <div>
                      <strong>{chapterMeta(b, caps, k).actor}</strong>
                      <small>
                        {n?.status === "running"
                          ? s
                            ? "正在修改"
                            : "正在分析"
                          : n?.status === "uncertain"
                            ? "请求结果待确认"
                            : s
                              ? s.status === "analyzed" && b.mode === "ai"
                                ? s.review?.supported
                                  ? "审核通过"
                                  : "分析完成，待审核"
                                : sectionStates[s.status]
                              : "等待派发"}
                      </small>
                    </div>
                  </button>
                );
              })}
            </div>
          </aside>
          <section className="work-center">
            <div className="stream-toolbar">
              <div className="stream-tabs">
                <button
                  aria-pressed={tab === "stream"}
                  onClick={() => setTab("stream")}
                >
                  <MessageSquare size={17} />
                  协作记录
                </button>
                <button
                  aria-pressed={tab === "tasks"}
                  onClick={() => setTab("tasks")}
                >
                  <FileText size={17} />
                  任务产出
                </button>
              </div>
              <button
                className="evidence-toggle"
                onClick={() => setMobileEvidence(true)}
              >
                <Library size={17} />
                本轮证据
              </button>
            </div>
            {filter && (
              <div className="stream-filter">
                只看：{chapterMeta(b, caps, filter).title}
                <button
                  aria-label="清除任务筛选"
                  onClick={() => {
                    setFilter("");
                    follow.current = true;
                  }}
                >
                  <X size={15} />
                </button>
              </div>
            )}
            <div
              className="agent-stream"
              ref={stream}
              onScroll={(e) => {
                const el = e.currentTarget;
                follow.current =
                  el.scrollHeight - el.scrollTop - el.clientHeight < 100;
              }}
            >
              {tab === "stream"
                ? visibleEvents.map((e: D) => (
                    <article className="agent-message" key={e.id}>
                      <ResearcherAvatar actor={e.actor} />
                      <div className="message-body">
                        <header className="message-meta">
                          <strong>{e.actor}</strong>
                          {e.recipient && <span>→ {e.recipient}</span>}
                          <time>
                            {new Date(e.at).toLocaleTimeString("zh-CN", {
                              hour: "2-digit",
                              minute: "2-digit",
                              second: "2-digit",
                            })}
                          </time>
                        </header>
                        <div className="message-card">
                          <span
                            className={
                              "message-kind " +
                              (e.kind === "failure" ? "failure" : "")
                            }
                          >
                            {eventNames[e.kind] || e.kind}
                          </span>
                          <p>{numberText(e.text)}</p>
                        </div>
                      </div>
                    </article>
                  ))
                : allChapterKeys(b)
                    .filter((k: string) => !filter || k === filter)
                    .map((k: string) => {
                      const s = r.sections[k];
                      return (
                        <article className="industry-task-output" key={k}>
                          <header>
                            <h3>{chapterMeta(b, caps, k).title}</h3>
                            <span className="badge">
                              {s
                                ? sectionStates[s.status]
                                : r.nodes[k]?.status === "running"
                                  ? "正在分析"
                                  : "等待结果"}
                            </span>
                          </header>
                          <p>
                            {s
                              ? ["failed", "challenged"].includes(s.status)
                                ? "本节草稿尚未获复核支持，请在报告查看原因。"
                                : numberText(s.conclusion)
                              : chapterMeta(b, caps, k).task}
                          </p>
                        </article>
                      );
                    })}
              {running && (
                <article
                  className="agent-message industry-working"
                  aria-label="当前执行任务"
                >
                  <ResearcherAvatar actor={currentActor} />
                  <div className="message-body">
                    <header className="message-meta">
                      <strong>{currentActor}</strong>
                      <span>正在执行</span>
                      {currentNode &&
                        (currentNode[1] as D).writing_parts > 1 && (
                          <span>
                            写作 {(currentNode[1] as D).completed_parts || 0} /{" "}
                            {(currentNode[1] as D).writing_parts} 段
                          </span>
                        )}
                      {stepElapsed !== null && (
                        <time className="industry-step-time">
                          本步骤 {duration(stepElapsed)}
                        </time>
                      )}
                    </header>
                    <div className="message-card">
                      <div className="industry-progress-title">
                        <strong className="shimmer">
                          {r.status === "pausing"
                            ? "等待当前请求返回后暂停"
                            : r.source_collection?.status === "running"
                              ? "正在检索与整理公开资料"
                              : currentActor === "终审编辑"
                                ? "正在核对证据并修订正文"
                                : currentActor === "证据复核员"
                                  ? "正在复核章节证据"
                                  : currentNode
                                  ? "正在分析并整理研究结果"
                                  : "正在衔接下一个研究步骤"}
                        </strong>
                        <span className="industry-activity-dots" aria-hidden="true">
                          <i /><i /><i />
                        </span>
                      </div>
                      {r.source_collection?.status === "running" && (
                        <p>
                          已保存 {r.source_collection.count || 0} 份来源、
                          {r.source_collection.metric_count || 0} 项指标
                        </p>
                      )}
                      <SyncStatus
                        now={clockNow}
                        lastSyncAt={lastSyncAt}
                        failed={syncFailed}
                      />
                    </div>
                  </div>
                </article>
              )}
              {r.status === "paused" && (
                <div className="industry-status-note">
                  <Pause size={17} />
                  后续任务已暂停，点击上方“继续”即可恢复。
                </div>
              )}
              {!active(r) && r.status !== "ready" && !r.sources.length && (
                <div className="industry-work-done">
                  <Library size={19} />
                  <div>
                    <strong>资料暂未取得</strong>
                    <p>
                      研究停在资料准备阶段，尚未生成报告。可重新准备公开来源，或调整资料方式。
                    </p>
                  </div>
                  <Btn onClick={edit}>调整资料方式</Btn>
                  {b.collect_public && b.mode === "ai" && (
                    <Btn onClick={() => setRecover(true)}>
                      重新准备资料
                      <RefreshCw size={15} />
                    </Btn>
                  )}
                </div>
              )}
              {!active(r) && r.status !== "ready" && r.sources.length > 0 && (
                <div className="industry-work-done">
                  {readyReport || evidenceReport ? <Check size={19} /> : <FileText size={19} />}
                  <div>
                    <strong>
                      {readyReport
                        ? "完整报告已就绪"
                        : evidenceReport ? "阶段成果可阅读" : "研究仍需处理，完整报告尚未就绪"}
                    </strong>
                    {!readyReport && (
                      <div>
                        <p>{checkModel ? modelMessage : evidenceReport
                          ? "待核查事项可在报告末尾查看。"
                          : `已有 ${completion.accepted ?? completion.analyzed}/${completion.total} 章可阅读。`}</p>
                        {!!issues.length && <details>
                          <summary>查看待核实原因</summary>
                          {issues.map(issue => (
                            <p key={issue.key}>{chapterMeta(b, caps, issue.key).title} · {numberText(issue.reason)}</p>
                          ))}
                        </details>}
                      </div>
                    )}
                    {reusable > 0 && (
                      <p>
                        {reusable}
                        章保存的回复已通过新版数字检查。恢复时可复用，随后进行语义复核。
                      </p>
                    )}
                  </div>
                  {!readyReport && !evidenceReport && b.mode === "ai" && (
                    <Btn onClick={needsSources ? edit : () => setRecover(true)}>
                      {needsSources ? "补充资料" : recoveryLabel}
                    </Btn>
                  )}
                  {(readyReport || evidenceReport || completion.accepted > 0) && <Btn primary={readyReport || evidenceReport} onClick={() => go("report/" + id)}>
                    {readyReport ? "阅读完整报告" : evidenceReport ? "阅读报告" : "查看已通过章节"}
                    <ArrowRight size={16} />
                  </Btn>}
                </div>
              )}
            </div>
            <footer className="stream-footer">
              <span>
                <i className={running ? "live-dot" : ""} />
                {readyReport ? "报告已就绪" : evidenceReport ? "报告已生成 · 部分待核实" : statuses[r.status]}
              </span>
              <button
                onClick={() => {
                  follow.current = true;
                  stream.current?.scrollTo({
                    top: stream.current.scrollHeight,
                    behavior: "smooth",
                  });
                }}
              >
                定位最新 ↓
              </button>
            </footer>
          </section>
          <aside className="industry-work-evidence">
            <EvidencePane r={r} onSelect={setSelected} />
          </aside>
        </div>
      )}
      {plan && (
        <Modal title="本轮研究计划" onClose={() => setPlan(false)}>
          <PlanContent r={r} caps={caps} />
        </Modal>
      )}
      {selected && (
        <SourceModal
          selected={selected}
          r={r}
          onClose={() => setSelected(null)}
        />
      )}
      {mobileEvidence && (
        <Modal title="本轮证据" onClose={() => setMobileEvidence(false)}>
          <EvidencePane
            r={r}
            onSelect={(s: D) => {
              setMobileEvidence(false);
              setSelected(s);
            }}
          />
        </Modal>
      )}
      {recover && (
        <Modal title={recoveryLabel} onClose={() => setRecover(false)}>
          <p>
            {checkModel && modelMessage + " 将先发送一次简短测试请求，连接成功后再继续。"}
            系统会保留已通过的章节，复用已有草稿，只补写或补审剩余部分。
          </p>
          {uncertain && (
            <label className="industry-consent">
              <input
                type="checkbox"
                checked={consent}
                onChange={(e) => setConsent(e.target.checked)}
              />
              上次部分模型请求结果未确认，我了解重发可能重复计费，同意继续。
            </label>
          )}
          <ErrorNote error={error} />
          <div className="modal-actions">
            <Btn onClick={() => setRecover(false)}>取消</Btn>
            <Btn
              primary
              disabled={busy || (uncertain && !consent)}
              onClick={start}
            >
              {checkModel ? "检测通过后继续" : "确认恢复"}
            </Btn>
          </div>
        </Modal>
      )}
    </div>
  );
}
