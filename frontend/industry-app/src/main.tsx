import React, { useState, useEffect } from "react";
import { currentProjectKey, useModelRevision, useStudioData } from "../../shared/studioSync";
import { ModelSettingsForm } from "../../shared/ModelSettingsForm";
import { RefreshCw } from "lucide-react";
import {
  type D,
  parseRoute,
  go,
  blankBrief,
  getDraft,
  saveDraft,
} from "./domain";
import { api, ErrorNote, ImportModal, Btn, Modal } from "./shared";
import { Sidebar } from "./navigation";
import { Home, LibraryPage, DocumentsPage } from "./Home";
import { BriefPage } from "./Brief";
import { Project } from "./Project";
import { SourceModal } from "./Evidence";
import { ResearchQuality } from "./ResearchQuality";
import {
  AssistantProvider,
  AssistantPage,
} from "./Assistant";
import "./studio.css";
import "./style.css";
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
    [modelSettings, setModelSettings] = useState(false),
    [selected, setSelected] = useState<D | null>(null);
  const { modelRevision, notifyModelSaved } = useModelRevision();
  const { caps, sources, projects, error, refresh } = useStudioData(api, route.page + "/" + (route.id || ""), modelRevision);
  useEffect(() => {
    const fn = () => setRoute(parseRoute(location.hash));
    addEventListener("hashchange", fn);
    return () => removeEventListener("hashchange", fn);
  }, []);
  useEffect(() => {
    const projectId = route.officeProjectId || (["clarify", "workspace", "report"].includes(route.page)
      ? route.id?.replace(/^edit-/, "") : undefined);
    if (projectId && /^[0-9a-f]{32}$/.test(projectId)) {
      localStorage.setItem(currentProjectKey, projectId);
    }
  }, [route.page, route.id, route.officeProjectId]);
  useEffect(() => {
    document.title =
      (
        {
          home: "行业研究工作台",
          clarify: "研究需求",
          workspace: "研究工作区",
          report: "行业研究报告",
          library: "我的研究",
          documents: "资料库",
          assistant: "AI 问答",
          quality: "研究质量",
        } as D
      )[route.page] + " · 研序";
  }, [route.page]);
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
  let content;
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
      />
    );
  else if (route.page === "home")
    content = (
      <Home
        key={route.id || "home"}
        fresh={route.id === "new"}
        initial={route.id === "back" ? getDraft() : null}
        caps={caps}
        projects={projects}
        onDraft={startDraft}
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
  else if (route.page === "assistant") content = <AssistantPage digital={route.id === "digital"}
    officeProjectId={route.officeProjectId} />;
  else if (route.page === "quality") content = <ResearchQuality />;
  else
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
      <div
        className={"app industry-studio " + (immersive ? "immersive-app" : "")}
      >
        {!immersive && (
          <Sidebar page={route.page} count={projects.length} onNew={newHome}
            onModelSettings={() => setModelSettings(true)} />
        )}
        <main className={immersive ? "immersive-main" : "app-main"}>
          {error && (
            <div className="industry-service-error">
              <ErrorNote error={error} />
              <Btn onClick={refresh}>重新连接</Btn>
            </div>
          )}
          {content}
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
      {modelSettings && (
        <Modal title="模型设置" className="studio-model-settings" onClose={() => setModelSettings(false)}>
          <ModelSettingsForm api={api} Btn={Btn} ErrorNote={ErrorNote} onSaved={() => {
            notifyModelSaved();
            setModelSettings(false);
          }} />
        </Modal>
      )}
    </AssistantProvider>
  );
}
export default function Studio() {
  return <ErrorBoundary><App /></ErrorBoundary>;
}
