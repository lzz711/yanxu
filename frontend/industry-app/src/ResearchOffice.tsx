import { useEffect, useRef, useState } from "react";
import type { CSSProperties } from "react";
import type { D } from "./domain";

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

export const officeRoles = {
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
export type OfficeRole = keyof typeof officeRoles;
const roles: OfficeRole[] = ["guide", "market", "archive"];
const stages = ["0%", "50%", "100%"];

export function officeRoleName(role: unknown) {
  return roles.includes(role as OfficeRole) ? officeRoles[role as OfficeRole].name : "";
}

export function useOfficeProject(projectId?: string) {
  const [project, setProject] = useState<D | null>(null);
  useEffect(() => {
    if (!projectId) return;
    const controller = new AbortController();
    let timer = 0;
    const refresh = async () => {
      try {
        const response = await fetch("/api/projects/" + encodeURIComponent(projectId), {
          signal: AbortSignal.any([controller.signal, AbortSignal.timeout(6000)]),
        });
        if (!response.ok) throw new Error("Project unavailable");
        const payload = await response.json();
        if (controller.signal.aborted) return;
        setProject(payload);
        if (["completed", "failed", "needs_attention", "interrupted"].includes(payload.status) &&
            !Object.values<D>(payload.chapter_rewrites || {}).some(item => item.status === "running")) return;
      } catch {
        if (controller.signal.aborted) return;
        setProject(null);
      }
      timer = window.setTimeout(refresh, 4000);
    };
    void refresh();
    return () => {
      controller.abort();
      window.clearTimeout(timer);
    };
  }, [projectId]);
  return project?.id === projectId ? project : null;
}

function actualActor(project: D | null) {
  if (!project || !["running", "queued", "pausing"].includes(project.status)) return "";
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

export function ResearchOffice({ project, focused, interaction, onSelect }: {
  project: D | null;
  focused: OfficeRole | null;
  interaction: string;
  onSelect: (role: OfficeRole) => void;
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
        pause.current.focused === roles[index] || pause.current.actor === officeRoles[roles[index]].actor ?
          time : (time + 180) % 23000));
    }, 180);
    return () => window.clearInterval(timer);
  }, []);

  return (
    <div className="industry-office-stage">
      <link rel="preload" as="image" href="/assets/researchers/office-walk.png" />
      <div className="industry-office-scroll" aria-label="可横向滚动的研究所地图">
        <div className="industry-office-map">
          {roles.map((key, index) => {
            const resident = officeRoles[key];
            const current = positionAt(resident, times[index]);
            const active = actor === resident.actor;
            const selected = key === focused;
            const [x, y] = active && !selected ? resident.desk : current.position;
            const frame = selected ? 0 : active ? 2 : current.frame;
            const label = selected ? interaction : active ? "本轮研究中" : frame === 1 ? "走动中" : frame === 2 ? resident.activity : "";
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
      <nav className="industry-office-roster" aria-label="研究所成员">
        {roles.map(role => (
          <button key={role} type="button" aria-current={focused === role ? "true" : undefined}
            onClick={() => onSelect(role)}>
            {officeRoles[role].name}
          </button>
        ))}
      </nav>
    </div>
  );
}
