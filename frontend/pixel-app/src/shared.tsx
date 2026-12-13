import React, { useEffect, useRef, useState } from "react";
import { X, Paperclip, Plus, ExternalLink } from "lucide-react";
export type D = Record<string, any>;
export async function api(url: string, body?: any, timeoutMs = 20000) {
  const c = new AbortController();
  const t = setTimeout(() => c.abort(), timeoutMs);
  try {
    const r = await fetch("/api" + url, {
      signal: c.signal,
      ...(body
        ? {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify(body),
          }
        : {}),
    });
    const d = await r.json();
    if (!r.ok)
      throw new Error(
        typeof d.detail === "string" ? d.detail : "请检查输入或稍后重试",
      );
    return d;
  } catch (e) {
    if ((e as Error).name === "AbortError")
      throw new Error("读取或提交超时，请重新读取状态确认结果。");
    throw e;
  } finally {
    clearTimeout(t);
  }
}
export function Btn({
  children,
  onClick,
  primary = false,
  disabled = false,
  className = "",
  ...rest
}: any) {
  return (
    <button
      className={"button btn " + (primary ? "primary " : "") + className}
      onClick={onClick}
      disabled={disabled}
      {...rest}
    >
      {children}
    </button>
  );
}
export function Modal({ title, children, onClose, className = "", overlayClassName = "", initialFocus, dismissOnBackdrop = false }: any) {
  const ref = useRef<HTMLDivElement>(null);
  const backdropPress = useRef(false);
  useEffect(() => {
    const before = document.activeElement as HTMLElement;
    const target = initialFocus && ref.current?.querySelector<HTMLElement>(initialFocus);
    (target || ref.current?.querySelector<HTMLButtonElement>("button"))?.focus();
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
      if (e.key === "Tab") {
        const els = Array.from(
          ref.current?.querySelectorAll<HTMLElement>(
            "button:not(:disabled),input:not(:disabled),select:not(:disabled),textarea:not(:disabled),a[href],summary",
          ) || [],
        ).filter((element) => element.getClientRects().length > 0);
        if (e.shiftKey && document.activeElement === els[0]) {
          e.preventDefault();
          els.at(-1)?.focus();
        } else if (!e.shiftKey && document.activeElement === els.at(-1)) {
          e.preventDefault();
          els[0]?.focus();
        }
      }
    };
    addEventListener("keydown", onKey);
    return () => {
      removeEventListener("keydown", onKey);
      before?.focus();
    };
  }, []);
  return (
    <div className={`overlay ${overlayClassName}`}
      onPointerDown={dismissOnBackdrop ? (e) => {
        backdropPress.current = e.target === e.currentTarget && e.button === 0;
      } : undefined}
      onClick={dismissOnBackdrop ? (e) => {
        if (backdropPress.current && e.target === e.currentTarget) onClose();
        backdropPress.current = false;
      } : undefined}>
      <div
        className={"modal " + className}
        ref={ref}
        role="dialog"
        aria-modal="true"
        aria-label={title}
      >
        <header>
          <h2>{title}</h2>
          <button className="icon" aria-label="关闭" onClick={onClose}>
            <X />
          </button>
        </header>
        <div className="modal-body">{children}</div>
      </div>
    </div>
  );
}
export function ErrorNote({ error }: any) {
  return error ? (
    <p className="error" role="alert">
      {error}
    </p>
  ) : null;
}
export function ImportModal({ onClose, onSaved, initialIndustry }: any) {
  const [form, setForm] = useState<D>({
      title: "",
      industry: initialIndustry,
      region: "中国",
      period: "",
      publisher: "",
      published_at: "",
      text: "",
      url: "",
      metrics: [],
    }),
    [tab, setTab] = useState("text"),
    [busy, setBusy] = useState(false),
    [error, setError] = useState(""),
    [useOcr, setUseOcr] = useState(false),
    [file, setFile] = useState<File | null>(null);
  const patch = (k: string, v: string) => setForm({ ...form, [k]: v });
  async function save() {
    setBusy(true);
    setError("");
    try {
      if (tab === "pdf") {
        if (!file) throw new Error("请选择PDF");
        const q = new URLSearchParams({
          industry: form.industry,
          region: form.region,
          title: form.title || file.name,
          period: form.period,
          use_ocr: String(useOcr),
        });
        const r = await fetch("/api/sources/pdf?" + q, {
          method: "POST",
          headers: { "Content-Type": "application/pdf" },
          body: file,
        });
        const d = await r.json();
        if (!r.ok) throw new Error(d.detail);
      } else
        await api("/sources", {
          ...form,
          url: tab === "url" ? form.url : "",
          text: tab === "text" ? form.text : "",
        });
      onSaved();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }
  return (
    <Modal title="导入研究资料" onClose={onClose}>
      <div className="segmented">
        {[
          ["text", "粘贴原文"],
          ["url", "网页链接"],
          ["pdf", "PDF文件"],
        ].map(([v, t]) => (
          <button aria-pressed={tab === v} key={v} onClick={() => setTab(v)}>
            {t}
          </button>
        ))}
      </div>
      <div className="plan-grid">
        {[
          ["industry", "所属行业"],
          ["title", "资料标题"],
          ["period", "资料覆盖期"],
          ["publisher", "发布机构"],
        ].map(([k, t]) => (
          <label key={k}>
            {t}
            <input value={form[k]} onChange={(e) => patch(k, e.target.value)} />
          </label>
        ))}
        <label>
          地域
          <select
            value={form.region}
            onChange={(e) => patch("region", e.target.value)}
          >
            {["中国", "全球", "中国及全球"].map((x) => (
              <option key={x}>{x}</option>
            ))}
          </select>
        </label>
        <label>
          发布日期
          <input
            value={form.published_at}
            placeholder="例如 2025-01-13"
            onChange={(e) => patch("published_at", e.target.value)}
          />
        </label>
      </div>
      {tab === "text" ? (
        <label>
          来源正文
          <textarea
            rows={8}
            value={form.text}
            onChange={(e) => patch("text", e.target.value)}
            placeholder="粘贴可核查的公开资料正文，不要只贴一个标题。"
          />
        </label>
      ) : tab === "url" ? (
        <label>
          公开网页地址
          <input
            value={form.url}
            onChange={(e) => patch("url", e.target.value)}
            placeholder="https://…"
          />
        </label>
      ) : (
        <>
          <label className="file-drop">
            <Paperclip />
            选择 PDF 文件
            <input
              type="file"
              accept="application/pdf"
              onChange={(e) => { setFile(e.target.files?.[0] || null); setUseOcr(false); }}
            />
            <small>不超过 15 MB。优先在本地提取文字。</small>
          </label>
          <label className="optional-ocr">
            <input type="checkbox" checked={useOcr} disabled={!file || busy}
              onChange={(e) => setUseOcr(e.target.checked)} />
            本地读不出时，发送此 PDF 到 DeepSeek OCR 识别（最多 30 页，可能计费）
          </label>
        </>
      )}
      {tab !== "pdf" && (
        <details className="metric-registration">
          <summary>登记关键指标（选填）</summary>
          <p className="muted">
            只有原文中能找到的数值才能登记。名称、单位、期间和口径一起进入报告；未登记的数字仍可查看来源原文。
          </p>
          {form.metrics.map((m: D, i: number) => (
            <div className="metric-entry" key={i}>
              {[
                ["name", "指标名称"],
                ["value", "数值"],
                ["unit", "单位"],
                ["period", "期间"],
                ["scope", "统计口径"],
              ].map(([k, label]) => (
                <label key={k}>
                  {label}
                  <input
                    value={m[k]}
                    type={k === "value" ? "number" : "text"}
                    step="any"
                    onChange={(e) => {
                      const rows = [...form.metrics];
                      rows[i] = {
                        ...m,
                        [k]:
                          k === "value"
                            ? e.target.value === ""
                              ? ""
                              : Number(e.target.value)
                            : e.target.value,
                      };
                      setForm({ ...form, metrics: rows });
                    }}
                  />
                </label>
              ))}
              <button
                className="icon"
                aria-label="移除此指标"
                onClick={() =>
                  setForm({
                    ...form,
                    metrics: form.metrics.filter((_: D, j: number) => i !== j),
                  })
                }
              >
                <X size={16} />
              </button>
            </div>
          ))}
          <Btn
            disabled={form.metrics.length >= 20}
            onClick={() =>
              setForm({
                ...form,
                metrics: [
                  ...form.metrics,
                  {
                    name: "",
                    value: "",
                    unit: "",
                    period: form.period,
                    scope: "",
                  },
                ],
              })
            }
          >
            <Plus size={15} />
            添加指标
          </Btn>
        </details>
      )}
      <p className="muted">
        来源将保存原文和哈希。发布机构、期间等登记信息仍需人工核对。
      </p>
      <ErrorNote error={error} />
      <div className="modal-actions">
        <Btn onClick={onClose}>取消</Btn>
        <Btn primary disabled={busy || !form.industry.trim()} onClick={save}>
          {busy ? "正在导入…" : "保存来源"}
        </Btn>
      </div>
    </Modal>
  );
}

export function TrendChart({ nums, onSelect }: any) {
  const values = nums
    .filter(
      (n: D) =>
        n.name === "新能源汽车销量" &&
        n.unit === "万辆" &&
        n.scope === "全国整车销量",
    )
    .sort((a: D, b: D) => a.period.localeCompare(b.period));
  if (values.length < 2) return null;
  const max = Math.max(...values.map((n: D) => n.value)) * 1.15;
  return (
    <figure className="trend">
      <figcaption>
        <div>
          <span className="eyebrow">MARKET SNAPSHOT</span>
          <h3>需求规模如何变化</h3>
        </div>
        <small>全国新能源汽车整车销量 · 万辆</small>
      </figcaption>
      <div className="bar-chart">
        {values.map((n: D) => (
          <button
            key={n.id}
            onClick={() => onSelect(n)}
            aria-label={`${n.period}年新能源汽车销量 ${n.value}万辆，查看来源`}
          >
            <span className="bar-value">{n.value.toLocaleString("en-US")}</span>
            <i style={{ height: (n.value / max) * 135 + "px" }} />
            <span>{n.period}</span>
          </button>
        ))}
      </div>
      <p>实物销量口径，不能代替按金额统计的市场规模。点击柱形查看来源。</p>
    </figure>
  );
}
