import { useEffect, useRef, useState } from "react";
import {
  BookOpen,
  Library,
  MessageSquare,
  Download,
  ExternalLink,
  ChevronRight,
} from "lucide-react";
import { type D, go, allChapterKeys, chapterMeta } from "./domain";
import { api, Btn, ErrorNote, Modal, TrendChart } from "./shared";
import { EvidencePane, SectionEvidence } from "./Evidence";
import { reportTarget, reportReady, publishedChapter } from "./writing";
import { ReportSlides } from "./ReportSlides";
import { Bibliography } from "../../shared/Bibliography";
import { citationText, reportCitationParagraphs, reportLimits, reportReferences } from "../../shared/reportEditorial";
export function Report({ r, caps, numberText, onSelect, reload, openExport = false }: any) {
  const [view, setView] = useState("report"),
    [showSources, setShowSources] = useState(false),
    [annotations, setAnnotations] = useState(false),
    [exportAnnotations, setExportAnnotations] = useState(false),
    [exportPreview, setExportPreview] = useState(openExport),
    [slides, setSlides] = useState(false),
    [mobileSources, setMobileSources] = useState(false),
    [current, setCurrent] = useState("cover"),
    [rewriting, setRewriting] = useState(""),
    [rewriteError, setRewriteError] = useState("");
  const reader = useRef<HTMLDivElement>(null);
  const rewriteReceipt = useRef<{ key: string; id: string } | null>(null);
  const b = r.brief;
  const ready = reportReady(r),
    evidenceReport = r.report_state === "evidence",
    exportQuery = (ready || evidenceReport ? "" : "&partial=true") + "&annotations=" + exportAnnotations;
  const exportUrl = "/api/projects/" + r.id + "/export?format=";
  const renderNumber = (text: string) => numberText(text, annotations);
  const summaryFindings = (r.report_summary?.findings || []).filter((item: D) => publishedChapter(r, item.key));
  const crossChapterConflicts = r.evidence_quality?.cross_chapter_conflicts || [];
  const keys = allChapterKeys(b);
  const accepted = new Set(keys.filter(key => publishedChapter(r, key)));
  const limitations = reportLimits(r, keys, accepted);
  const references = reportReferences(r);
  const canExport = r.sources.length > 0 && (Object.keys(r.sections).length > 0 || evidenceReport);
  useEffect(() => {
    if (openExport && canExport) setExportPreview(true);
  }, [openExport, canExport]);
  const canRewrite = b.mode === "ai" && caps?.ai_available && r.passages.length > 0 &&
    ["completed", "needs_attention", "failed", "interrupted"].includes(r.status);
  const rewriteBusy = !!rewriting || Object.values(r.chapter_rewrites || {})
    .some((value) => (value as D).status === "running");
  async function rewrite(key: string) {
    if (rewriteBusy) return;
    setRewriting(key);
    setRewriteError("");
    if (rewriteReceipt.current?.key !== key)
      rewriteReceipt.current = { key, id: crypto.randomUUID() };
    try {
      await api("/projects/" + r.id + "/chapters/" + key + "/rewrite", {
        request_id: rewriteReceipt.current.id,
      });
      rewriteReceipt.current = null;
      await reload();
    } catch (e) {
      setRewriteError((e as Error).message);
    } finally {
      setRewriting("");
    }
  }
  if (!r.sources.length || (!Object.keys(r.sections).length && !canRewrite && !evidenceReport))
    return (
      <div className="industry-empty">
        <h2>研究报告尚未生成</h2>
        <p>先完成资料准备和调研。当前保存的是研究计划，可以返回工作区继续。</p>
        <Btn onClick={() => go("workspace/" + r.id)}>返回研究过程</Btn>
      </div>
    );
  function jump(key: string) {
    setCurrent(key);
    setView("report");
    requestAnimationFrame(() =>
      document
        .getElementById("chapter-" + key)
        ?.scrollIntoView({ behavior: "smooth", block: "start" }),
    );
  }
  return (
    <div
      className={
        "report-grid industry-report-grid " +
        (!showSources ? "sources-hidden" : "")
      }
    >
      <aside className="report-toc">
        <div className="toc-label">
          <BookOpen size={18} />
          报告目录
        </div>
        <div className="toc-company">
          <h2>{b.industry}</h2>
          <small>
            {b.region} · {b.period}
          </small>
        </div>
        <nav>
          <button
            aria-current={current === "cover" ? "location" : undefined}
            onClick={() => {
              setView("report");
              setCurrent("cover");
              reader.current?.scrollTo({ top: 0, behavior: "smooth" });
            }}
          >
            研究概览
          </button>
          {keys.map((key, i) => accepted.has(key) && (
            <button key={key} aria-current={current === key ? "location" : undefined} onClick={() => jump(key)}>
              <span>{String(i + 1).padStart(2, "0")}</span>
              {chapterMeta(b, caps, key).title}
            </button>
          ))}
          {(limitations.length > 0 || crossChapterConflicts.length > 0) &&
            <button onClick={() => jump("limitations")}>研究限制与注意事项</button>}
          {references.sources.length > 0 && <button onClick={() => jump("references")}>参考文献</button>}
        </nav>
        <div className="toc-bottom">
          <Btn onClick={() => go("workspace/" + r.id)}>
            <MessageSquare size={16} />
            查看研究过程
          </Btn>
        </div>
      </aside>
      <section className="report-middle">
        <div className="report-view-toolbar">
          <div className="segmented">
            {[
              ["report", "研究正文"],
              ["metrics", "关键指标"],
            ].map(([v, t]) => (
              <button
                key={v}
                aria-pressed={view === v}
                onClick={() => {
                  setView(v);
                  reader.current?.scrollTo({ top: 0 });
                }}
              >
                {t}
              </button>
            ))}
          </div>
          <div className="report-document-actions">
          <button type="button" className={"source-display " + (annotations ? "on" : "")}
            aria-pressed={annotations} onClick={() => setAnnotations(value => !value)}>
            {annotations ? "隐藏标注" : "显示标注"}
          </button>
          <button type="button" className="source-display" disabled={!canExport}
            onClick={() => setExportPreview(true)}>
            <Download size={15} /> 导出预览
          </button>
          <button
            className={"source-display " + (showSources ? "on" : "")}
            onClick={() => {
              if (matchMedia("(max-width:1100px)").matches)
                setMobileSources(true);
              else setShowSources(!showSources);
            }}
          >
            <Library size={15} />
            来源与口径
          </button>
          </div>
        </div>
        <div className="report-reader" ref={reader}>
          {view === "metrics" ? (
            <article className="report-paper">
              <header className="report-cover">
                <h1>
                  关键指标<span>{b.industry}</span>
                </h1>
                <p className="report-question">
                  点击数值查看来源、期间与统计口径。
                </p>
              </header>
              <div className="industry-metrics-table">
                <table>
                  <thead>
                    <tr>
                      <th>指标</th>
                      <th>数值</th>
                      <th>期间</th>
                      <th>统计口径</th>
                    </tr>
                  </thead>
                  <tbody>
                    {r.metrics.map((n: D) => (
                      <tr key={n.id}>
                        <td>{n.name}</td>
                        <td>{numberText("[[" + n.id + "]]")}</td>
                        <td>{n.period}</td>
                        <td>{n.scope}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
                {!r.metrics.length && (
                  <p className="muted">
                    本轮没有登记的结构化指标，可在右侧查阅原文。
                  </p>
                )}
              </div>
            </article>
          ) : (
            <article className="report-paper">
              <header className="report-cover">
                <div className="cover-badges">
                  <span className="badge">
                    {b.mode === "compiled"
                      ? "资料编排版"
                      : ready
                        ? "已做模型复核"
                        : "AI 分析草稿"}
                  </span>
                </div>
                <h1>
                  {b.industry}
                  <span>{ready || evidenceReport ? "行业研究报告" : "阶段成果预览"}</span>
                </h1>
                {b.questions.length > 0 && (
                  <p className="report-question">{b.questions.join("；")}</p>
                )}
                <div className="report-metadata">
                  <span>
                    研究范围
                    <strong>
                      {b.region} · {b.period}
                    </strong>
                  </span>
                  <span>
                    研究目标<strong>{b.purpose}</strong>
                  </span>
                  <span>
                    来源 / 指标
                    <strong>
                      {r.sources.length} 份 / {r.metrics.length} 项
                    </strong>
                  </span>
                </div>
              </header>
              {summaryFindings.length > 0 && (
                <section className="report-summary">
                  <h2>报告摘要</h2>
                  <ul>{summaryFindings.map((item: D) => (
                      <li key={item.key}><strong>{chapterMeta(b, caps, item.key).title}</strong>
                        <span>{renderNumber(item.text)}</span></li>
                    ))}</ul>
                </section>
              )}
              {r.writing && (
                <p className="report-writing-meta">
                  已采用正文约{r.writing.actual_words}字
                  {r.writing.applies && ` · 目标约${reportTarget(b)}字`}
                  {"（不含附录）"}
                </p>
              )}
              {!ready && <p className="reader-scope-note">阶段成果 · 已采用 {accepted.size}/{keys.length} 章</p>}
              <ErrorNote error={rewriteError} />
              <TrendChart
                nums={r.metrics}
                onSelect={(n: D) =>
                  onSelect({
                    metric: n,
                    source: r.sources.find((s: D) => s.id === n.source_id),
                  })
                }
              />
              {keys.map((key, i) => {
                if (!accepted.has(key)) return null;
                const section = r.sections[key];
                return <section className="report-chapter" id={"chapter-" + key} key={key}>
                  <h2><span>{String(i + 1).padStart(2, "0")}</span>{chapterMeta(b, caps, key).title}</h2>
                  {annotations && <SectionEvidence state={r.evidence_quality?.sections?.[key]}
                    coverage={r.source_collection?.coverage?.[key]} />}
                  <div className="report-paragraph">
                    {reportCitationParagraphs(r, key).map((paragraph, index) =>
                      <p key={index}>
                        {paragraph.map((part, i) => {
                          const { text, numbers, punctuation } = citationText(part, references, annotations);
                          return <span key={i}>
                            {renderNumber(text)}
                            {numbers.length > 0 && <sup className="report-inline-citations">
                              {numbers.map(n => <button key={n} type="button" onClick={() => jump("references")}
                                aria-label={"查看参考文献 " + n}>[{n}]</button>)}
                            </sup>}
                            {punctuation}
                          </span>;
                        })}
                      </p>
                    )}
                  </div>
                  {canRewrite && <div className="chapter-rewrite">
                    {(rewriting === key || r.chapter_rewrites?.[key]) &&
                      <small role="status">{rewriting === key ? "正在提交…" : r.chapter_rewrites[key].reason || "正在重写和复核…"}</small>}
                    <button type="button" className="chapter-rewrite-action" disabled={rewriteBusy}
                      onClick={() => void rewrite(key)}>AI 重写本章</button>
                  </div>}
                </section>;
              })}
              {(limitations.length > 0 || crossChapterConflicts.length > 0) && (
                <section className="report-chapter" id="chapter-limitations">
                  <details className="reader-appendix">
                    <summary>研究限制与注意事项</summary>
                    {limitations.map(({key, items}) => (
                      <div className="report-limit-group" key={key}>
                        <strong>{chapterMeta(b, caps, key).title}</strong>
                        <ul>{items.map(item => <li key={item}>{renderNumber(item)}</li>)}</ul>
                        {canRewrite && !accepted.has(key) &&
                          <button type="button" className="chapter-rewrite-action" disabled={rewriteBusy}
                            onClick={() => void rewrite(key)}>AI 重写本章</button>}
                        {!accepted.has(key) && (rewriting === key || r.chapter_rewrites?.[key]) &&
                          <small role="status">{rewriting === key ? "正在提交…" : r.chapter_rewrites[key].reason || "正在重写和复核…"}</small>}
                      </div>
                    ))}
                  {crossChapterConflicts.map((item: D) => (
                    <div key={item.metric_ids.join("|")}>
                      <p><strong>{item.name}</strong> · {item.period} · {item.region}</p>
                      <ul>{item.claims.map((claim: D) => (
                        <li key={claim.chapter}>
                          {chapterMeta(b, caps, claim.chapter).title} · {claim.value}{item.unit}
                          {claim.metric_ids.map((id: string) => {
                            const metric = r.metrics.find((n: D) => n.id === id);
                            return metric && <button key={id} type="button" className="text-button" onClick={() =>
                              onSelect({ metric, source: r.sources.find((s: D) => s.id === metric.source_id),
                                assessment: r.evidence_quality?.sources?.[metric.source_id] })
                            }>查看出处</button>;
                          })}
                        </li>
                      ))}</ul>
                    </div>
                  ))}
                  </details>
                </section>
              )}
              {references.sources.length > 0 && <section className="report-chapter report-bibliography" id="chapter-references">
                <h2>参考文献</h2>
                <Bibliography sources={references.sources} inspect={annotations ? source => onSelect({ source, assessment: r.evidence_quality?.sources?.[source.id] }) : undefined} />
              </section>}
            </article>
          )}
        </div>
        <div className="industry-mobile-report-footer">
          <Btn onClick={() => go("workspace/" + r.id)}>
            <MessageSquare size={15} />
            研究过程
          </Btn>
          <Btn onClick={() => setMobileSources(true)}>
            <Library size={15} />
            查看依据
            <ChevronRight size={14} />
          </Btn>
        </div>
      </section>
      {showSources && (
        <aside className="report-right">
          <EvidencePane r={r} onSelect={onSelect} />
        </aside>
      )}
      {mobileSources && (
        <Modal title="本轮来源与口径" onClose={() => setMobileSources(false)}>
          <EvidencePane
            r={r}
            onSelect={(s: D) => {
              setMobileSources(false);
              onSelect(s);
            }}
          />
        </Modal>
      )}
      {exportPreview && (
        <Modal title="导出预览" onClose={() => setExportPreview(false)} className="report-export-modal">
          <div className="report-export-actions">
            <label><input type="checkbox" checked={exportAnnotations}
              onChange={event => setExportAnnotations(event.target.checked)} /> 附引用原文</label>
            <a className="btn button" href={exportUrl + "md" + exportQuery}>
              <Download size={15} /> 导出 Markdown
            </a>
            <a className="btn button" href={exportUrl + "json" + exportQuery}>
              <Download size={15} /> JSON 归档
            </a>
            <a className="btn button primary" href={exportUrl + "html" + exportQuery}
              target="_blank" rel="noopener noreferrer">
              <ExternalLink size={15} /> 打印 / 另存 PDF
            </a>
            <Btn onClick={() => { setExportPreview(false); setSlides(true); }}>生成汇报 PPT</Btn>
          </div>
          <iframe title="报告导出版式" src={exportUrl + "html" + exportQuery + "&preview=true"} sandbox="" />
        </Modal>
      )}
      {slides && <ReportSlides report={r} caps={caps} onClose={() => setSlides(false)} />}
    </div>
  );
}
