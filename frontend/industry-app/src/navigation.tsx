import { useState } from "react";
import {
  House,
  FolderOpen,
  Library,
  Plus,
  PanelLeftClose,
  PanelLeftOpen,
  ArrowLeft,
  MessageSquare,
  ChartNoAxesColumnIncreasing,
  Map,
  Settings,
} from "lucide-react";
import { go } from "./domain";
import { FloatingAssistant } from "./Assistant";
import { Btn } from "./shared";
export const pixelOfficeHref = "/pixel/#/home/reception";
export function Brand({ small = false }: { small?: boolean }) {
  return (
    <span className={"brand " + (small ? "small" : "")}>
      <svg viewBox="0 0 48 48" aria-hidden="true">
        <path
          d="M19 3h10l16 16v10L29 45H19L3 29V19Zm5 10L13 24l11 11 11-11Z"
          fill="#d8c39c"
          fillRule="evenodd"
        />
        <path
          d="m19 3 5 10-11 11-10-5Zm26 26L29 45H19l5-10 11-11Z"
          fill="#f0e4cc"
        />
        <path
          d="m29 3 16 16v10L35 19l-11-6ZM3 29l16 16h10L13 29v-5Z"
          fill="#b69a6c"
        />
      </svg>
      <span>研序</span>
    </span>
  );
}
export function Sidebar({ page, count, onNew, onModelSettings }: {
  page: string; count: number; onNew: () => void; onModelSettings: () => void;
}) {
  const [collapsed, setCollapsed] = useState(
    localStorage.getItem("industry.studio.sidebar") === "true",
  );
  return (
    <aside className={"sidebar " + (collapsed ? "collapsed" : "")}>
      <a className="brand-link" href="#/home" aria-label="研序行研首页">
        <Brand />
      </a>
      <Btn primary className="new-research" onClick={onNew} title="新建研究">
        <Plus size={17} />
        新建研究
      </Btn>
      <nav>
        {[
          ["home", "研究工作台", House],
          ["library", "我的研究", FolderOpen],
          ["documents", "资料库", Library],
          ["assistant", "AI 问答", MessageSquare],
          ["quality", "研究质量", ChartNoAxesColumnIncreasing],
        ].map(([p, t, I]: any) => (
          <a
            key={p}
            href={"#/" + p}
            title={t}
            className={page === p ? "selected" : ""}
            aria-current={page === p ? "page" : undefined}
          >
            <I size={18} strokeWidth={1.65} />
            <span>{t}</span>
            {p === "library" && <small>{count}</small>}
          </a>
        ))}
        <a href={pixelOfficeHref} className="pixel-office-nav" title="像素研究所（BETA）" aria-label="像素研究所（BETA）">
          <Map size={18} strokeWidth={1.65} />
          <span>像素研究所</span>
          <small className="pixel-office-beta">BETA</small>
        </a>
      </nav>
      <div className="sidebar-bottom">
        <div className="sidebar-tools">
        <button type="button" className="sidebar-model-settings" title="模型设置" aria-label="模型设置"
          aria-haspopup="dialog" onClick={onModelSettings}>
          <Settings size={18} strokeWidth={1.65} />
          <span>模型设置</span>
        </button>
          <FloatingAssistant hidden={page === "assistant"} />
        </div>
        <div className="sidebar-user">
          <span className="user-avatar">研</span>
          <div>本地工作空间</div>
          <button
            className="icon-button"
            title={collapsed ? "展开侧栏" : "收起侧栏"}
            aria-label={collapsed ? "展开侧栏" : "收起侧栏"}
            onClick={() => {
              localStorage.setItem(
                "industry.studio.sidebar",
                String(!collapsed),
              );
              setCollapsed(!collapsed);
            }}
          >
            {collapsed ? (
              <PanelLeftOpen size={18} />
            ) : (
              <PanelLeftClose size={18} />
            )}
          </button>
        </div>
      </div>
    </aside>
  );
}
export function TaskHeader({
  title,
  subtitle,
  back = "library",
  backLabel,
  onBack,
  report = false,
  onNew,
  children,
}: any) {
  return (
    <header
      className={"task-header " + (report ? "with-report-navigation" : "")}
    >
      <button
        className="icon-button"
        title={
          backLabel || (back.startsWith("workspace/")
            ? "返回研究过程"
            : back === "home"
              ? "返回首页"
              : "返回我的研究")
        }
        aria-label={
          backLabel || (back.startsWith("workspace/")
            ? "返回研究过程"
            : back === "home"
              ? "返回首页"
              : "返回我的研究")
        }
        onClick={onBack || (() => go(back))}
      >
        <ArrowLeft size={19} />
      </button>
      <a className="task-brand" href="#/home" aria-label="研序行研首页">
        <Brand small />
      </a>
      <span className="header-divider" />
      <div className="task-heading">
        <strong>{title}</strong>
        <small>{subtitle}</small>
      </div>
      <FloatingAssistant />
      <div className="task-actions">
        {report && (
          <>
            <Btn onClick={() => go("home")}>
              <House size={15} />
              返回首页
            </Btn>
            <Btn primary onClick={onNew}>
              <Plus size={15} />
              新建研究
            </Btn>
            <span className="report-action-divider" />
          </>
        )}
        {children}
      </div>
    </header>
  );
}
