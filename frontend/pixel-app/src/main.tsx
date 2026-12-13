import React, { useState, useEffect, useCallback, useRef } from "react";
import { currentProjectKey, useModelRevision, useStudioData } from "../../shared/studioSync";
import { RefreshCw } from "lucide-react";
import {
  type D,
  parseRoute,
  go,
  blankBrief,
  getDraft,
  saveDraft,
} from "./domain";
import { api, ErrorNote, ImportModal, Btn } from "./shared";
import { LibraryPage, DocumentsPage } from "./Home";
import { CampusCommission } from "./CampusCommission";
import { ModelSettings } from "./ModelSettings";
import { BriefPage } from "./Brief";
import { Project } from "./Project";
import { SourceModal } from "./Evidence";
import { ResearchQuality } from "./ResearchQuality";
import type { WorkspaceSnapshot } from "./ResearchOffice";
import { PixelOfficeHome } from "./PixelOfficeHome";
import { campusRoles, campusRooms, isCampusRoom, type CampusRoom } from "./campusRegistry";
import {
  AssistantProvider,
  AssistantPage,
} from "./Assistant";
import "./studio.css";
import "./style.css";
import "./pixel-office.css";
import "./campus-commission.css";
import "./campus-chat.css";
import "./campus-panels.css";

const pageTitles: Record<string, string> = {
  home: "接待员",
  clarify: "研究计划",
  workspace: "研究工作区",
  report: "行业研究报告",
  library: "我的研究",
  documents: "资料库",
  assistant: "聊一聊",
  quality: "研究质量",
  missing: "页面未找到",
};

const featureRooms: Record<string, CampusRoom> = {
  clarify: "planning", workspace: "research", report: "reading",
  documents: "archive", assistant: "reception", quality: "review",
};

class ErrorBoundary extends React.Component<
  { children: React.ReactNode },
  { failed: boolean }
> {
  state = { failed: false };
  static getDerivedStateFromError() {
    return { failed: true };
  }
  render() {
    return this.state.failed ? (
      <div className="industry-fatal">
        <h1>当前页面暂时无法展示</h1>
        <p>已保存的研究记录仍然保留。刷新后可重新读取。</p>
        <Btn onClick={() => location.reload()}>重新加载</Btn>
        <a href="#/home" onClick={() => location.reload()}>
          返回首页
        </a>
      </div>
    ) : (
      this.props.children
    );
  }
}
function App() {
  const [route, setRoute] = useState(() => parseRoute(location.hash)),
    [draft, setDraft] = useState<D | null>(getDraft),
    [importIndustry, setImport] = useState<string | null>(null),
    [selected, setSelected] = useState<D | null>(null),
    [sceneRun, setSceneRun] = useState<string | null>(null),
    [workspaceSnapshot, setWorkspaceSnapshot] = useState<WorkspaceSnapshot | null>(null),
    [modelSettings, setModelSettings] = useState(false),
    [officeProjectId, setOfficeProjectId] = useState(() => localStorage.getItem(currentProjectKey));
  const { modelRevision, notifyModelSaved } = useModelRevision();
  const { caps, sources, projects, error, refresh } = useStudioData(api, route.page + "/" + (route.id || ""), modelRevision);
  const room = route.page === "home" && isCampusRoom(route.id) ? route.id
    : route.officeRole ? campusRoles[route.officeRole].room : featureRooms[route.page] || "reception";
  const officeHome = route.page === "home" && !["new", "back", "sample"].includes(route.id ?? "");
  const panelTitle = pageTitles[route.page];
  const layout = useRef<HTMLElement>(null);
  const updateOfficeProject = useCallback((id: string | null) => {
    setOfficeProjectId(id);
    setSceneRun(previous => previous === id ? previous : null);
  }, []);
  const selectOfficeProject = useCallback((id: string | null) => {
    if (id) localStorage.setItem(currentProjectKey, id);
    else localStorage.removeItem(currentProjectKey);
    updateOfficeProject(id);
  }, [updateOfficeProject]);
  useEffect(() => {
    const id = route.officeProjectId || (["clarify", "workspace", "report"].includes(route.page)
      ? route.id?.replace(/^edit-/, "") : undefined);
    if (id && /^[0-9a-f]{32}$/.test(id)) selectOfficeProject(id);
  }, [route.page, route.id, route.officeProjectId, selectOfficeProject]);
  useEffect(() => {
    if (!officeHome || route.officeProjectId) return;
    const syncSelection = () => updateOfficeProject(localStorage.getItem(currentProjectKey));
    const onStorage = (event: StorageEvent) => {
      if (event.key === currentProjectKey || event.key === null) syncSelection();
    };
    syncSelection();
    window.addEventListener("storage", onStorage);
    return () => window.removeEventListener("storage", onStorage);
  }, [officeHome, route.officeProjectId, updateOfficeProject]);
  useEffect(() => {
    const fn = () => setRoute(parseRoute(location.hash));
    addEventListener("hashchange", fn);
    return () => removeEventListener("hashchange", fn);
  }, []);
  useEffect(() => {
    document.title = (officeHome ? campusRooms[room].name : panelTitle) + " · 研序研究所";
  }, [officeHome, room, panelTitle]);
  useEffect(() => {
    layout.current?.scrollTo(0, 0);
    layout.current?.querySelector(".campus-surface-body")?.scrollTo(0, 0);
  }, [route]);
  const startDraft = (b: D, projectId?: string) => {
    if (projectId) {
      sessionStorage.setItem("industry.studio.edit." + projectId, JSON.stringify(b));
      go("clarify/edit-" + projectId);
      return;
    }
    saveDraft(b);
    setDraft(b);
    go("clarify/new");
  };
  const newHome = () => {
    localStorage.removeItem("industry.studio.brief");
    setDraft(null);
    go("home/new");
  };
  const immersive = ["clarify", "workspace", "report"].includes(route.page);
  const editingProject = route.page === "clarify" && route.id?.startsWith("edit-")
    ? route.id.slice(5) : undefined;
  const editDraft = editingProject && sessionStorage.getItem("industry.studio.edit." + editingProject);
  let content: React.ReactNode;
  if (editingProject && !editDraft)
    content = <Btn onClick={() => go("clarify/" + editingProject)}>返回研究计划</Btn>;
  else if (route.page === "clarify" && (route.id === "new" || editingProject))
    content = caps ? (
      <BriefPage
        key={JSON.stringify(draft?.industry)}
        initial={editDraft ? JSON.parse(editDraft) : draft || blankBrief(caps)}
        projectId={editingProject}
        caps={caps}
        sources={sources}
        refresh={refresh}
        onImport={setImport}
        onNew={newHome}
        onBack={() => go(editingProject ? "clarify/" + editingProject : "home/back")}
        onCreated={(r: D) => {
          if (editingProject) sessionStorage.removeItem("industry.studio.edit." + editingProject);
          selectOfficeProject(r.id);
          saveDraft(r.brief);
          setDraft(r.brief);
          go("clarify/" + r.id);
        }}
      />
    ) : (
      <div className="busy">
        <RefreshCw className="spin" size={18} />
        正在读取需求设置…
      </div>
    );
  else if (immersive && route.id)
    content = (
      <Project
        key={route.id}
        id={route.id}
        page={route.page}
        caps={caps}
        onNew={newHome}
        onDraft={startDraft}
        reportView={route.reportView}
        onSnapshot={setWorkspaceSnapshot}
      />
    );
  else if (route.page === "home" && !officeHome)
    content = (
      <CampusCommission
        key={route.id === "sample" && caps?.office_sample ? "filled-sample" : route.id}
        initial={route.id === "sample" ? caps?.office_sample || null : route.id === "back" ? getDraft() : null}
        prefillSample={route.id === "sample"}
        caps={caps}
        sources={sources}
        onDetails={startDraft}
        onStarted={started => {
          saveDraft(started.brief);
          setDraft(started.brief);
          selectOfficeProject(started.id);
          setSceneRun(started.id);
          go("home/reception");
          void refresh();
        }}
      />
    );
  else if (route.page === "library")
    content = <LibraryPage projects={projects} onNew={newHome} />;
  else if (route.page === "documents")
    content = (
      <DocumentsPage
        sources={sources}
        onImport={() => setImport("")}
        onSource={setSelected}
      />
    );
  else if (route.page === "assistant") content = <AssistantPage
    officeProjectId={route.officeProjectId} officeRole={route.officeRole} embedded returnTo={"home/" + room}
    onModelSettings={() => setModelSettings(true)} />;
  else if (route.page === "quality") content = <ResearchQuality />;
  else if (!officeHome)
    content = (
      <div className="industry-empty">
        <h1>没有找到这个页面</h1>
        <Btn onClick={() => go("home")}>返回首页</Btn>
      </div>
    );
  return (
    <AssistantProvider
      projects={projects}
      page={route.page}
      currentId={route.id}
      modelRevision={modelRevision}
    >
      <div className="app industry-studio campus-app">
        <main className="app-main" ref={layout}>
          {error && (
            <div className="industry-service-error">
              <ErrorNote error={error} />
              <Btn onClick={refresh}>重新连接</Btn>
            </div>
          )}
          <PixelOfficeHome caps={caps} projects={projects} projectId={officeProjectId} room={room} sceneRun={sceneRun}
            workspaceSnapshot={workspaceSnapshot}
            watchProject={officeHome && !!route.officeProjectId}
            formalHref={["clarify", "workspace", "report"].includes(route.page) && /^[0-9a-f]{32}$/.test(route.id || "")
              ? "/#/" + route.page + "/" + route.id : officeHome && route.officeProjectId && officeProjectId
                ? "/#/workspace/" + officeProjectId : "/#/home"}
            onProject={selectOfficeProject} onNew={newHome} onSample={() => go("home/sample")}
            onModelSettings={setModelSettings}
            modelPanel={modelSettings && <ModelSettings onClose={() => setModelSettings(false)} onSaved={() => {
              setModelSettings(false);
              notifyModelSaved();
            }} />}
            workbench={officeHome ? undefined : { title: panelTitle, content,
              role: route.officeRole, reading: route.page === "report", chat: route.page === "assistant",
              progress: route.page === "workspace",
              dismissOnBackdrop: route.page !== "home" && !(route.page === "clarify" && route.id === "new"),
              dialogue: route.page === "home" ? "intake" : route.page === "clarify" ? "plan" : undefined }} />
        </main>
      </div>
      {importIndustry !== null && (
        <ImportModal
          initialIndustry={importIndustry}
          onClose={() => setImport(null)}
          onSaved={() => {
            void refresh();
            setImport(null);
          }}
        />
      )}
      {selected && (
        <SourceModal selected={selected} onClose={() => setSelected(null)} />
      )}
    </AssistantProvider>
  );
}
export default function Studio() {
  return <ErrorBoundary><App /></ErrorBoundary>;
}
