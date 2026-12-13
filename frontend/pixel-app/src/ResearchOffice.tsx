import { useEffect, useRef, useState } from "react";
import type { CSSProperties, ReactNode } from "react";
import type { D } from "./domain";
import { campusRoles, isOfficeRole, type OfficeRole } from "./campusRegistry";
import { campusAsset } from "./campusAssets";

export { campusRoles as officeRoles };
export type { OfficeRole };

type Point = readonly [number, number];
type Resident = {
  name: string;
  actor: string;
  activity: string;
  focus: string;
  question: string;
  desk: Point;
  walk: readonly Point[];
};

const legacyResidents = {
  guide: {
    name: "行研助手", actor: "研究主控", activity: "读书", focus: "报告概览与阅读顺序",
    question: "这份报告最值得先看哪几章？",
    desk: [36, 77], walk: [[38, 70], [47, 66], [56, 70], [48, 75]],
  },
  market: {
    name: "市场研究员", actor: "市场研究员", activity: "看图表", focus: "供需、增速和数据可比性",
    question: "这份报告里的市场规模和销量分别是什么口径？",
    desk: [75, 50], walk: [[75, 57], [87, 57], [87, 53], [80, 54]],
  },
  archive: {
    name: "资料管理员", actor: "资料管理员", activity: "整理资料", focus: "原文、发布机构和统计口径",
    question: "报告中的核心数字来自哪些原始资料？",
    desk: [30, 49], walk: [[29, 54], [38, 56], [46, 55], [36, 53]],
  },
} satisfies Record<string, Resident>;
const roles = ["guide", "market", "archive"] as const;
const stages = ["0%", "50%", "100%"];

export function officeRoleName(role: unknown) {
  return typeof role === "string" && isOfficeRole(role) ? campusRoles[role].name : "";
}

type OfficeSnapshot = {
  id: string;
  project: D | null;
  syncedAt: number | null;
  error: "missing" | "offline" | null;
};

export type WorkspaceSnapshot = { project: D; requestedAt: number; received: number };

export function useOfficeProjectState(projectId?: string, watch = false, workspace?: WorkspaceSnapshot | null) {
  const [snapshot, setSnapshot] = useState<(OfficeSnapshot & { requestedAt: number }) | null>(null);
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    if (!projectId) return;
    const controller = new AbortController();
    let timer = 0;
    const refresh = async () => {
      const requestedAt = Date.now();
      try {
        const response = await fetch("/api/projects/" + encodeURIComponent(projectId), {
          signal: AbortSignal.any([controller.signal, AbortSignal.timeout(6000)]),
        });
        if (response.status === 404) {
          if (!controller.signal.aborted) setSnapshot({ id: projectId, project: null, syncedAt: null, error: "missing", requestedAt });
          return;
        }
        if (!response.ok) throw new Error("Project unavailable");
        const payload = await response.json();
        if (controller.signal.aborted) return;
        setSnapshot({ id: projectId, project: payload, syncedAt: Date.now(), error: null, requestedAt });
      } catch {
        if (controller.signal.aborted) return;
        setSnapshot(previous => ({
          id: projectId,
          project: previous?.id === projectId ? previous.project : null,
          syncedAt: previous?.id === projectId ? previous.syncedAt : null,
          error: "offline",
          requestedAt,
        }));
      }
      timer = window.setTimeout(refresh, watch ? 950 : 4000);
    };
    void refresh();
    return () => {
      controller.abort();
      window.clearTimeout(timer);
    };
  }, [projectId, attempt, watch]);
  const polled = snapshot?.id === projectId ? snapshot : null;
  const current = workspace && workspace.project.id === projectId && workspace.requestedAt >= (polled?.requestedAt || 0)
    ? { project: workspace.project, syncedAt: workspace.received, error: null }
    : polled;
  return {
    project: current?.project ?? null,
    syncedAt: current?.syncedAt ?? null,
    error: current?.error ?? null,
    retry: () => setAttempt(value => value + 1),
  };
}

export function officeReportAvailable(project: D | null) {
  return project?.status === "completed" && project.sources?.length > 0 &&
    Object.keys(project.sections || {}).length > 0;
}

export function actualActor(project: D | null) {
  if (!project || !["running", "pausing"].includes(project.status)) return "";
  if (project.source_collection?.status === "running") return "资料管理员";
  return Object.values<D>(project.nodes || {}).find(node => node.status === "running")?.actor || "";
}

function positionAt(resident: Resident, time: number) {
  const cycle = time % 23000;
  if (cycle < 7900) return { position: resident.desk, frame: 2, facing: 1 };
  if (cycle < 9900 || cycle >= 21600) return { position: resident.desk, frame: 0, facing: 1 };
  const route = [resident.desk, ...resident.walk, resident.desk];
  const progress = (cycle - 9900) / 11700 * (route.length - 1);
  const index = Math.floor(progress);
  const start = route[index];
  const end = route[index + 1];
  const fraction = progress - index;
  const position: Point = [start[0] + (end[0] - start[0]) * fraction, start[1] + (end[1] - start[1]) * fraction];
  return { position, frame: 1, facing: end[0] < start[0] ? -1 : 1 };
}

export function ResearchOffice({ project, focused, interaction, onSelect, children, onResidentPosition, onFloorClick, showRoster = true }: {
  project: D | null;
  focused: OfficeRole | null;
  interaction: string;
  onSelect: (role: OfficeRole) => void;
  children?: ReactNode;
  onResidentPosition?: (role: OfficeRole, position: Point) => void;
  onFloorClick?: (position: Point) => void;
  showRoster?: boolean;
}) {
  const actor = actualActor(project);
  const pause = useRef({ focused, actor });
  const [times, setTimes] = useState([4350, 500, 2150]);
  useEffect(() => { pause.current = { focused, actor }; }, [focused, actor]);
  useEffect(() => {
    const motion = window.matchMedia("(prefers-reduced-motion: reduce)");
    const timer = window.setInterval(() => {
      if (motion.matches || document.visibilityState === "hidden") return;
      setTimes(previous => previous.map((time, index) =>
        pause.current.focused === roles[index] || pause.current.actor === legacyResidents[roles[index]].actor ?
          time : (time + 180) % 23000));
    }, 180);
    return () => window.clearInterval(timer);
  }, []);
  const residents = roles.map((key, index) => {
    const resident = legacyResidents[key];
    const current = positionAt(resident, times[index]);
    const active = actor === resident.actor;
    const selected = key === focused;
    const position = active && !selected ? resident.desk : current.position;
    const frame = selected ? 0 : active ? 2 : current.frame;
    const label = selected ? interaction : active ? "本轮研究中" : frame === 2 ? resident.activity : "";
    return { key, resident, current, active, selected, position, frame, label };
  });
  useEffect(() => {
    if (onResidentPosition) residents.forEach(({ key, position }) => onResidentPosition(key, position));
  }, [residents, onResidentPosition]);

  return (
    <div className="industry-office-stage">
      <link rel="preload" as="image" href={campusAsset("researchers/office-walk.png")} />
      <div className="industry-office-scroll" aria-label="研究所地图">
        <div className="industry-office-map" data-walkable={!!onFloorClick} onClick={onFloorClick ? (event) => {
          if (event.target !== event.currentTarget || event.detail === 0) return;
          const floor = event.currentTarget.getBoundingClientRect();
          onFloorClick([
            (event.clientX - floor.left) * 100 / floor.width,
            (event.clientY - floor.top) * 100 / floor.height,
          ]);
        } : undefined}>
          {children}
          {residents.map(({ key, resident, current, active, selected, position: [x, y], frame, label }, index) => {
            return (
              <button key={key} type="button" className="industry-office-resident"
                title={resident.focus} aria-label={`向${resident.name}提问`}
                aria-pressed={selected} data-moving={frame === 1} data-working={active}
                style={{ left: `${x}%`, top: `${y}%`, zIndex: 2 + Math.round(y), "--facing": frame === 1 ? current.facing : 1 } as CSSProperties}
                onClick={() => onSelect(key)}>
                <span className="industry-office-sprite" aria-hidden="true"
                  style={{ backgroundPosition: `${frame === 1 ? "0%" : stages[frame]} ${stages[index]}` }} />
                <span className="industry-office-name">{resident.name}</span>
                {label && <span className="industry-office-activity">{label}</span>}
              </button>
            );
          })}
        </div>
      </div>
      {showRoster && <nav className="industry-office-roster" aria-label="研究所成员">
        {roles.map(role => (
          <button key={role} type="button" aria-current={focused === role ? "true" : undefined}
            onClick={() => onSelect(role)}>
            {legacyResidents[role].name}
          </button>
        ))}
      </nav>}
    </div>
  );
}
