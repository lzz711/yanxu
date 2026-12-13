import React from "react";
import { Clock3 } from "lucide-react";
import type { D } from "./domain";

const executing = (r: D) => ["queued", "running", "pausing"].includes(r.status);
const time = (value: unknown) => {
  const v = typeof value === "string" ? Date.parse(value) : NaN;
  return Number.isFinite(v) ? v : null;
};

export function duration(ms: number) {
  const seconds = Math.floor(Math.max(0, ms) / 1000);
  const h = Math.floor(seconds / 3600);
  const m = Math.floor((seconds % 3600) / 60);
  const s = seconds % 60;
  return (
    (h ? `${String(h).padStart(2, "0")}:` : "") +
    `${String(m).padStart(2, "0")}:${String(s).padStart(2, "0")}`
  );
}

export function executionTime(r: D, now: number, receivedAt: number) {
  const live = executing(r);
  const view = r.runtime_view;
  if (view && Number.isFinite(view.elapsed_ms)) {
    return {
      ms:
        Math.max(0, view.elapsed_ms) +
        (live && view.running ? Math.max(0, now - receivedAt) : 0),
      approximate: Boolean(view.estimated),
    };
  }
  // Old saved rounds do not have pause accounting. Never time from created_at:
  // a user may spend hours editing a plan before confirming research.
  const start =
    time(r.events?.find((e: D) => e.kind === "confirmed")?.at) ??
    time(r.source_collection?.started_at) ??
    Object.values(r.nodes || {})
      .map((n: any) => time(n.started_at))
      .filter((v): v is number => v !== null)
      .sort((a, b) => a - b)[0];
  if (start == null || r.status === "ready") return null;
  const end = live ? now : (time(r.finished_at) ?? time(r.updated_at) ?? start);
  return { ms: Math.max(0, end - start), approximate: true };
}

export function stepTime(r: D, now: number, receivedAt: number) {
  if (!executing(r)) return null;
  const node: any = Object.values(r.nodes || {}).find(
    (n: any) => n.status === "running",
  );
  const started =
    r.source_collection?.status === "running"
      ? r.source_collection.started_at
      : node?.started_at;
  // At boundaries, the last event is the start of the hand-off rather than the
  // beginning of the whole run. Each new provider call has its own started_at.
  const start =
    time(started) ??
    time(r.events?.at(-1)?.at) ??
    time(r.runtime?.running_since);
  if (start === null) return null;
  const serverNow = time(r.runtime_view?.sampled_at);
  const end =
    serverNow === null ? now : serverNow + Math.max(0, now - receivedAt);
  return Math.max(0, end - start);
}

export function RuntimeLabel({
  value,
  status,
}: {
  value: ReturnType<typeof executionTime>;
  status: string;
}) {
  if (!value) return null;
  const label = ["completed", "failed", "interrupted"].includes(status)
    ? "累计用时"
    : "已运行";
  return (
    <span
      className="industry-runtime"
      title={
        value.approximate
          ? "历史任务或服务中断按已有记录估算；历史记录可能包含暂停时间，中断期间仅计至最后保存的时点。"
          : "从确认开始累计，扣除已暂停时间；等待当前请求返回的时间计入运行。"
      }
    >
      <Clock3 size={13} aria-hidden="true" />
      <span>
        {label}
        {value.approximate ? "约" : ""}
      </span>
      <time>{duration(value.ms)}</time>
    </span>
  );
}

export function SyncStatus({
  now,
  lastSyncAt,
  failed,
}: {
  now: number;
  lastSyncAt: number;
  failed: boolean;
}) {
  const age = Math.max(0, now - lastSyncAt);
  const pending = failed || age >= 10000;
  return (
    <span className={"industry-sync " + (pending ? "pending" : "")}>
      <i aria-hidden="true" />
      {pending
        ? "状态待同步 · 用时仅供参考"
        : age < 1000 ? "状态刚刚同步" : "状态已同步 · " + Math.floor(age / 1000) + "秒前"}
    </span>
  );
}
