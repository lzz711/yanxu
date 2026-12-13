import { useState, useRef } from "react";
import { MessageSquare, Send, Check, RefreshCw } from "lucide-react";
import { type D } from "./domain";
import { Btn, ErrorNote, api } from "./shared";
export function PlanDiscussion({ r, caps, onReload, onBusy }: any) {
  const [text, setText] = useState(""),
    [busy, setBusy] = useState(false),
    [error, setError] = useState("");
  const request = useRef(crypto.randomUUID());
  const history = r.plan_proposals || [];
  async function send() {
    if (busy || !text.trim()) return;
    setBusy(true);
    onBusy(true);
    setError("");
    try {
      await api(
        "/projects/" + r.id + "/plan-proposals",
        { request_id: request.current, message: text.trim() },
        70000,
      );
      setText("");
      request.current = crypto.randomUUID();
    } catch (e) {
      setError((e as Error).message);
      request.current = crypto.randomUUID();
    } finally {
      await onReload();
      setBusy(false);
      onBusy(false);
    }
  }
  async function apply(p: D) {
    if (busy) return;
    setBusy(true);
    onBusy(true);
    setError("");
    try {
      await api("/projects/" + r.id + "/plan-proposals/" + p.id + "/apply", {
        base_sha256: p.base_sha256,
      });
      await onReload();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
      onBusy(false);
    }
  }
  return (
    <section className="plan-discussion">
      <header>
        <MessageSquare size={18} />
        <div>
          <h3>与 AI 商量计划</h3>
          <p>
            可直接执行上面的计划；想调整时再讨论。建议需你采用，才会修改当前计划。
          </p>
        </div>
      </header>
      {history.map((p: D) => (
        <article className="plan-exchange" key={p.id}>
          <div className="plan-user-request">
            <strong>你的调整要求</strong>
            <p>{p.message}</p>
          </div>
          {p.status === "pending" ? (
            <p className="shimmer" role="status">
              正在考虑如何调整章节与问题…
            </p>
          ) : ["suggested", "applied"].includes(p.status) ? (
            <div className="plan-ai-proposal">
              <strong>
                {p.status === "applied" ? "已采用的修改" : "AI 建议 · 尚未采用"}
              </strong>
              <p>{p.explanation}</p>
              <ul>
                {p.changes.map((c: string, i: number) => (
                  <li key={i}>{c}</li>
                ))}
              </ul>
              <details>
                <summary>查看建议的完整任务安排</summary>
                {p.plan.tasks.map((t: D) => (
                  <div className="proposal-task" key={t.key}>
                    <strong>{t.title}</strong>
                    <p>{t.task}</p>
                  </div>
                ))}
              </details>
              {p.status === "suggested" && (
                <Btn
                  disabled={busy || r.brief_sha256 !== p.base_sha256}
                  onClick={() => void apply(p)}
                >
                  <Check size={15} />
                  {r.brief_sha256 !== p.base_sha256
                    ? "计划已改变，此建议已过期"
                    : "采用此修改"}
                </Btn>
              )}
            </div>
          ) : (
            <p className="muted">
              {p.error || "这次请求没有确认完成，原计划保持不变。"}
            </p>
          )}
        </article>
      ))}
      <div className="plan-compose">
        <textarea
          aria-label="计划调整要求"
          value={text}
          maxLength={1500}
          rows={2}
          disabled={busy || !caps?.ai_available}
          placeholder="例如：删掉区域布局，产业链一章重点研究电池回收的进入壁垒。"
          onChange={(e) => setText(e.target.value)}
        />
        <div>
          <small>
            {caps?.ai_available
              ? "每次发送会调用模型；不会启动正式研究。"
              : "AI 暂不可用，可手动调整需求或直接执行当前计划。"}
          </small>
          <Btn
            disabled={busy || !text.trim() || !caps?.ai_available}
            onClick={() => void send()}
          >
            {busy ? (
              <RefreshCw size={15} className="spin" />
            ) : (
              <Send size={15} />
            )}
            {busy ? "正在讨论…" : "发送调整要求"}
          </Btn>
        </div>
      </div>
      <ErrorNote error={error} />
    </section>
  );
}
