import { campusRoles, roleKeys, type OfficeRole } from "./campusRegistry";
import type { D } from "./domain";
import { publishedChapter, reportCompletion, reportReady } from "./writing";

export type CourierStep = {
  id: string;
  kind: "dispatch" | "collect" | "assemble" | "deliver";
  role?: OfficeRole;
  label: string;
};

export function campusReportAvailable(r: D | null) {
  return !!r && (reportReady(r) || r.report_state === "evidence" || reportCompletion(r).accepted > 0);
}

export function commissionSteps(r: D | null): CourierStep[] {
  if (!r || !r.events?.some((event: D) => event.kind === "confirmed")) return [];
  const steps: CourierStep[] = [];
  const assigned = new Map<string, OfficeRole>();
  const received = new Set<string>();
  const researching = ["queued", "running", "pausing"].includes(r.status);
  for (const event of r.events) {
    if (!event.chapter) continue;
    if (event.kind === "assignment" && !assigned.has(event.chapter)) {
      const role = roleKeys.find(key => campusRoles[key].actor === event.recipient);
      if (!role) continue;
      assigned.set(event.chapter, role);
      steps.push({ id: event.id, kind: "dispatch", role, label: "给" + campusRoles[role].name + "送委托" });
    } else if (event.kind === "result" && !received.has(event.chapter)) {
      const role = assigned.get(event.chapter);
      const available = researching ? r.sections?.[event.chapter]?.status === "analyzed" : publishedChapter(r, event.chapter);
      if (!role || !available) continue;
      received.add(event.chapter);
      steps.push({ id: event.id, kind: "collect", role, label: "收取" + campusRoles[role].name + "的笔记" });
    }
  }
  if (!["completed", "needs_attention", "failed", "interrupted"].includes(r.status) || !campusReportAvailable(r)) {
    return steps;
  }
  steps.push({ id: "assemble", kind: "assemble", role: "editor", label: "把笔记汇总成册" });
  steps.push({ id: "deliver", kind: "deliver", label: reportReady(r) ? "送回完整报告" : "送回阶段成果" });
  return steps;
}

export function liveWork(r: D | null) {
  const actors = new Map<string, string>();
  if (!r || !["running", "pausing"].includes(r.status)) return actors;
  if (r.source_collection?.status === "running") actors.set("资料管理员", "正在整理资料");
  if (r.completion_control?.phase === "reviewing") actors.set("证据复核员", "正在核对引用");
  for (const node of Object.values<D>(r.nodes || {})) {
    if (node.status !== "running") continue;
    if (node.actor === "终审编辑") actors.set("证据复核员", "正在核对并修订");
    else actors.set(node.actor, r.completion_control?.phase === "revising" ? "正在返修" : "正在调研");
  }
  return actors;
}
