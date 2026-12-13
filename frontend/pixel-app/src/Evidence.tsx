import React, { useState } from "react";
import { Library, Search, ArrowUpRight, ExternalLink } from "lucide-react";
import { type D } from "./domain";
import { Modal } from "./shared";
const metricText = (n: D) =>
  n.display || `${n.value.toLocaleString("en-US")}${n.unit}`;
const basisText = (n: D) =>
  (
    ({ reported: "实际披露", forecast: "预测", target: "目标" }) as Record<
      string,
      string
    >
  )[n.basis] || "用户登记";

export function SourceTags({ assessment }: any) {
  return (
    <span className="evidence-tags">
      <span
        className="evidence-tag"
        title={assessment?.note || "发布机构及原始出处尚待确认"}
      >
        {assessment?.label || "出处待核验"}
      </span>
      <span className="evidence-tag evidence-tag-period">
        {assessment?.period_label || "数据期间待核对"}
      </span>
    </span>
  );
}

export function SectionEvidence({ state, coverage }: any) {
  if (!state && !coverage) return null;
  const gaps = coverage?.gaps || [];
  return (
    <details
      className={`section-evidence ${state?.code === "numbers_pending" ? "evidence-needs-check" : ""}`}
    >
      <summary>
        <span className="evidence-tag">{state?.label || "取材覆盖"}</span>
        <span>{gaps.length ? "查看证据缺口" : "查看检查依据"}</span>
      </summary>
      {state && <p>
        {state.source_count} 份引用资料 · 保守归并为 {state.source_chains}{" "}
        条来源链{state.traceable_sources !== undefined && ` · ${state.traceable_sources} 份可追溯发布页 · ${state.dated_sources} 份有登记期间`}
      </p>}
      {state && <p>{state.review_note}</p>}
      {gaps.length > 0 && <ul>{gaps.map((gap: string) => <li key={gap}>{gap}</li>)}</ul>}
      {state?.matching_numbers > 0 && (
        <p>
          {state.matching_numbers}{" "}
          项引用数字在不同来源链中同值；仅适用于这些数字。
        </p>
      )}
      {state?.checks?.map((f: D, i: number) => (
        <p key={i}>
          {f.name} · {f.period} · {f.region}：{f.values.join(" / ")}
          {f.unit}
          <br />
          {f.reason}
        </p>
      ))}
    </details>
  );
}

function SourceInspection({ assessment, source }: any) {
  if (!assessment)
    return <p className="pane-note">来源标注尚待核验，可打开原始地址核对。</p>;
  return (
    <details className="source-inspection">
      <summary>
        核验详情
        {assessment.issues?.length > 0
          ? ` · ${assessment.issues.length} 项待核对`
          : ""}
      </summary>
      <dl className="industry-source-meta">
        <dt>资料形态</dt>
        <dd>{assessment.material} · 已保存文本不保证包含全部原文</dd>
        <dt>发布日</dt>
        <dd>{assessment.published_at || "待核对"}</dd>
        <dt>数据期间</dt>
        <dd>{assessment.period_label}</dd>
        <dt>资料标注期间</dt>
        <dd>{source.period || "待核对"}（可能包含政策或预测年份）</dd>
        <dt>上游线索</dt>
        <dd>{assessment.upstream?.join("、") || "尚未确认原始发布机构"}</dd>
        <dt>来源链</dt>
        <dd>
          {assessment.chain_size > 1
            ? `与另外 ${assessment.chain_size - 1} 份资料归入同一来源链`
            : "当前未发现共同出处线索"}
        </dd>
      </dl>
      {assessment.issues?.length > 0 && (
        <ul>
          {assessment.issues.map((s: string) => (
            <li key={s}>{s}</li>
          ))}
        </ul>
      )}
      <p>{assessment.note}</p>
    </details>
  );
}
export function MetricText({ text, r, onSelect, annotated = true }: any) {
  return (
    <>
      {String(text || "")
        .replace(/&#(x[\da-f]+|\d+);/gi, (all, code: string) => {
          const value =
            code[0].toLowerCase() === "x"
              ? parseInt(code.slice(1), 16)
              : Number(code);
          return value >= 32 &&
            value <= 0x10ffff &&
            !(value >= 0xd800 && value <= 0xdfff)
            ? String.fromCodePoint(value)
            : all;
        })
        .split(/(\[\[N-[a-f0-9]{12}\]\])/)
        .map((part, i) => {
          const id = part.match(/^\[\[(N-[a-f0-9]{12})\]\]$/)?.[1];
          if (!id) return <React.Fragment key={i}>{part}</React.Fragment>;
          const n = r.metrics.find((n: D) => n.id === id);
          const assessment = n && r.evidence_quality?.sources?.[n.source_id];
          const conflict = r.evidence_quality?.numeric_checks?.some((f: D) => f.code === "different_values" && f.metric_ids.includes(id));
          if (n && !annotated) return <React.Fragment key={i}>{metricText(n)}</React.Fragment>;
          return n ? (
            <button
              className="field-number"
              title={conflict ? "同口径披露值有差异，点击核对" :
                assessment ? [assessment.label, n.period || assessment.period_label].filter(Boolean).join(" · ") : "查看来源与统计口径"}
              key={i}
              onClick={() =>
                onSelect({
                  metric: n,
                  source: r.sources.find((s: D) => s.id === n.source_id),
                  assessment: r.evidence_quality?.sources?.[n.source_id],
                })
              }
            >
              {metricText(n)}
            </button>
          ) : (
            <span className="muted" key={i}>
              [该指标依据暂缺]
            </span>
          );
        })}
    </>
  );
}
export function EvidencePane({ r, onSelect }: any) {
  const [q, setQ] = useState("");
  const shares = r.market_share_evidence;
  const shareReasons: Record<string, string> = {
    company_conflict: "企业销量披露有冲突",
    market_conflict: "行业总销量披露有冲突",
    scope_mismatch: "分母的地域、期间、渠道或计量口径不一致",
    missing_comparable_total: "缺少行业总销量",
    invalid_total: "总销量为零或小于企业销量",
  };
  return (
    <div className="evidence-pane">
      <header>
        <Library size={18} />
        <span>本轮证据</span>
        <small>{r.sources.length} 份</small>
      </header>
      <div className="evidence-scroll">
        <div className="small-search">
          <Search size={16} />
          <input
            aria-label="查找本轮依据"
            placeholder="查指标、资料或期间"
            value={q}
            onChange={(e) => setQ(e.target.value)}
          />
        </div>
        {Object.keys(r.source_collection?.coverage || {}).length > 0 && (
          <details
            className="industry-coverage"
            open={r.source_collection.status === "running"}
          >
            <summary>
              {r.source_collection.count || 0} 份来源 ·{" "}
              {r.source_collection.metric_count || 0} 项数字
            </summary>
            <p>
              已搜索 {r.source_collection.budget?.search_requests || 0} /{" "}
              {r.source_collection.budget?.search_limit || 12} 次
            </p>
            {Object.entries(r.source_collection.coverage || {}).map(
              ([key, value]) => {
                const c = value as D;
                return (
                  <p key={key}>
                    <strong>{c.title}</strong>
                    <br />
                    {c.sources} 份相关来源 · {c.source_chains ?? 0} 条来源链 · {c.metrics} 项数字
                    <br />
                    <small>
                      {c.gaps?.join("；") || "已取得不同出处的相关资料"}
                    </small>
                  </p>
                );
              },
            )}
            <small>
              按关键词统计取材覆盖，用于发现缺口，不代表事实已被验证。
            </small>
          </details>
        )}
        {shares && (
          <details className="industry-coverage">
            <summary>市场份额口径检查</summary>
            {shares.outcomes.length === 0 && <p>暂无可配对的企业与行业销量。核算需要相同的产品、地域、期间和渠道。</p>}
            {!!shares.reported_share_metrics && <p>本轮同地域直接披露的份额指标 {shares.reported_share_metrics} 项。</p>}
            {shares.outcomes.map((item: D) => (
              <div key={item.inputs[0]}>
                <p><strong>{item.company}</strong> · {item.period} · {item.region} · {item.channel}
                  <br />
                  {item.status === "calculated"
                    ? `销量份额 ${item.value}%（企业销量 ÷ 行业总销量）`
                    : "待核对 · " + (shareReasons[item.status] || "口径未确认")}
                </p>
                {item.inputs.map((id: string, index: number) => {
                  const metric = r.metrics.find((n: D) => n.id === id);
                  return metric && <p key={id}><button type="button" className="text-button"
                    onClick={() => onSelect({ metric, source: r.sources.find((s: D) => s.id === metric.source_id),
                      assessment: r.evidence_quality?.sources?.[metric.source_id] })}>
                    {index === 0 ? "企业销量" : "行业总销量"} {metricText(metric)}
                  </button></p>;
                })}
              </div>
            ))}
          </details>
        )}
        {!!(r.source_collection?.community?.items?.length || r.source_collection?.community_search_leads?.length || r.brief.community_links?.length) && (
          <details className="industry-coverage">
            <summary>社区线索</summary>
            {Array.from(new Map<string, D>([
              ...(r.source_collection?.community?.items || []).map((item: D) => ({ ...item, platform: "知乎" })),
              ...(r.source_collection?.community_search_leads || []),
              ...(r.brief.community_links || []).filter((url: string) => /^https?:\/\//i.test(url)).map((url: string) => ({
                url, title: r.source_collection?.attached_leads?.[url]?.title || url, platform: "手动附带",
                ...r.source_collection?.attached_leads?.[url],
              })),
            ].map((item: D) => [item.url, item])).values()).map((item: D) => (
              <p key={item.url}><small>{item.platform} · </small><a href={item.url} target="_blank" rel="noreferrer">{item.title}</a>
                {item.original_adopted && <> · <a href={item.original_adopted} target="_blank" rel="noreferrer">已采用原始出处</a></>}
                {item.status === "unavailable" && <small> · 页面暂不可读</small>}
              </p>
            ))}
            <small>可用于发现问题，正文引用仍需核对原始出处。</small>
          </details>
        )}
        {q &&
          r.metrics
            .filter((n: D) => (n.name + n.period).includes(q))
            .map((n: D) => (
              <button
                className="evidence-card"
                key={n.id}
                onClick={() =>
                  onSelect({
                    metric: n,
                    source: r.sources.find((s: D) => s.id === n.source_id),
                    assessment: r.evidence_quality?.sources?.[n.source_id],
                  })
                }
              >
                <strong>
                  {n.name}：{metricText(n)}
                </strong>
                <small>
                  {n.period} · {n.scope}
                </small>
              </button>
            ))}
        {r.sources
          .filter(
            (s: D) => !q || (s.title + s.publisher + s.period).includes(q),
          )
          .map((s: D) => (
            <button
              className="evidence-card"
              key={s.id}
              onClick={() =>
                onSelect({
                  source: s,
                  assessment: r.evidence_quality?.sources?.[s.id],
                })
              }
            >
              <span className="evidence-card-type">
                <Library size={13} />
                {s.publisher || "导入资料"}
              </span>
              <strong>{s.title}</strong>
              <SourceTags assessment={r.evidence_quality?.sources?.[s.id]} />
              <small>
                发布：{s.published_at || "日期待核对"} · 研究地域：{s.region}
              </small>
              <span>
                查看原文
                <ArrowUpRight size={13} />
              </span>
            </button>
          ))}
      </div>
    </div>
  );
}
export function SourceModal({ selected, onClose, r }: any) {
  const s = selected.source,
    n = selected.metric,
    p = selected.passage;
  if (!s) return null;
  const assessment =
    selected.assessment || r?.evidence_quality?.sources?.[s.id] || s.assessment;
  return (
    <Modal title="来源与统计口径" onClose={onClose}>
      {n && (
        <>
          <div className="metric-big">
            <small>{n.name}</small>
            <strong>{metricText(n)}</strong>
          </div>
          <dl className="industry-source-meta">
            <dt>期间</dt>
            <dd>{n.period}</dd>
            {n.basis && (
              <>
                <dt>数字性质</dt>
                <dd>
                  {basisText(n)} ·{" "}
                  {n.qualifier === "exact"
                    ? "按原文值登记"
                    : "保留原文约数或上下界"}
                </dd>
              </>
            )}
            <dt>统计范围</dt>
            <dd>
              {n.region} · {n.scope}
            </dd>
          </dl>
        </>
      )}
      <h3>{s.title}</h3>
      <SourceTags assessment={assessment} />
      <p className="muted">
        {s.publisher} · {s.published_at || "发布日期待核对"}
      </p>
      {p?.page && <p>PDF 物理页：{p.page}</p>}
      <SourceInspection assessment={assessment} source={s} />
      <blockquote className="source-text">
        {n?.quote || p?.text || s.text}
      </blockquote>
      {n?.quote && (
        <details className="industry-source-details">
          <summary>展开更多原文</summary>
          <blockquote className="source-text">{s.text}</blockquote>
        </details>
      )}
      <details className="industry-source-details">
        <summary>来源核对记录</summary>
        <p>{s.verification}</p>
        <small>
          {s.industry} · {s.region} · {s.period}
        </small>
      </details>
      <div className="modal-actions">
        {s.kind === "pdf" && (
          <a
            className="button"
            href={"/api/sources/" + s.id + "/file#page=" + (p?.page || 1)}
            target="_blank"
            rel="noopener noreferrer"
          >
            打开 PDF 原文
            <ExternalLink size={15} />
          </a>
        )}
        {s.url && (
          <a
            className="button"
            href={s.url}
            target="_blank"
            rel="noopener noreferrer"
          >
            打开原始来源
            <ExternalLink size={15} />
          </a>
        )}
      </div>
    </Modal>
  );
}
