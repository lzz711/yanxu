import { useState } from "react";
import { ArrowLeft, ArrowRight, BookOpen, Download, Feather } from "lucide-react";
import { allChapterKeys, chapterMeta, go, type D } from "./domain";
import { MetricText } from "./Evidence";
import { publishedChapter, reportCompletion, reportReady } from "./writing";
import { Bibliography } from "../../shared/Bibliography";
import { citationText, reportCitationParagraphs, reportLimits, reportReferences } from "../../shared/reportEditorial";

export function CampusPaperReport({ project, caps, onSource, onRewrite, rewriteBusy, rewriteError }: {
  project: D;
  caps: D | null;
  onSource: (source: D) => void;
  onRewrite?: (key: string) => void;
  rewriteBusy: boolean;
  rewriteError: string;
}) {
  const [current, setCurrent] = useState<string | null>(null);
  const [annotations, setAnnotations] = useState(false);
  const brief = project.brief;
  const keys = allChapterKeys(brief);
  const accepted = keys.filter(key => publishedChapter(project, key));
  const references = reportReferences(project);
  const limitations = reportLimits(project, keys, new Set(accepted));
  const conflicts: D[] = project.evidence_quality?.cross_chapter_conflicts || [];
  const hasLimitations = limitations.length > 0 || conflicts.length > 0;
  const pages = [null, ...(accepted.length ? ["contents"] : []), ...accepted,
    ...(references.sources.length || hasLimitations ? ["references"] : [])];
  const selected = current && pages.includes(current) ? current : null;
  const position = pages.indexOf(selected);
  const section = selected ? project.sections[selected] : null;
  const complete = reportReady(project);
  const count = reportCompletion(project);
  const renderText = (text: string) => <MetricText text={text} r={project} onSelect={onSource} annotated={annotations} />;
  const notes = (project.report_summary?.findings || []).filter((item: D) => accepted.includes(item.key));

  return <section className="campus-paper">
    <header className="commission-letterhead">
      <span className="commission-stamp" aria-hidden="true"><Feather size={23} /></span>
      <div><span>{complete ? "完整报告" : "阶段成果"} · {brief.mode === "compiled" ? "资料编排" : "AI 辅助研究"}</span>
        <h2>{brief.industry}研究</h2></div>
      <BookOpen size={30} aria-hidden="true" />
    </header>
    <p className="campus-paper-meta">{brief.region} · {brief.period} · 已采纳 {count.accepted}/{count.total} 章</p>
    <article aria-labelledby="campus-page-title">
      {selected !== "references" && <h3 id="campus-page-title">
        {selected === "contents" ? "目录" : selected ? chapterMeta(brief, caps, selected).title : "报告摘要"}
      </h3>}
      {selected === "contents" ? <ol className="campus-paper-notes">
        {accepted.map(key => <li key={key}>
          <button type="button" onClick={() => setCurrent(key)}>{chapterMeta(brief, caps, key).title}</button>
        </li>)}
        {pages.includes("references") && <li><button type="button" onClick={() => setCurrent("references")}>
          {references.sources.length ? "参考文献" : "研究限制与注意事项"}
        </button></li>}
      </ol> : selected === "references" ? <>
        {hasLimitations && <details className="reader-appendix">
          <summary>研究限制与注意事项</summary>
          {limitations.map(({key, items}) => <div className="report-limit-group" key={key}>
            <strong>{chapterMeta(brief, caps, key).title}</strong>
            <ul>{items.map(item => <li key={item}>{renderText(item)}</li>)}</ul>
            {!accepted.includes(key) && onRewrite && <button type="button" className="chapter-rewrite-action"
              disabled={rewriteBusy} onClick={() => onRewrite(key)}>AI 重写本章</button>}
            {!accepted.includes(key) && project.chapter_rewrites?.[key]?.reason &&
              <small role="status">{project.chapter_rewrites[key].reason}</small>}
          </div>)}
          {conflicts.map(item => <div className="report-limit-group" key={item.metric_ids.join("|")}>
            <strong>{item.name} · {item.period} · {item.region}</strong>
            <ul>{item.claims.map((claim: D) => <li key={claim.chapter}>
              {chapterMeta(brief, caps, claim.chapter).title} · {claim.value}{item.unit}
            </li>)}</ul>
          </div>)}
        </details>}
        <h3 id="campus-page-title">{references.sources.length ? "参考文献" : "报告附录"}</h3>
        <Bibliography sources={references.sources} inspect={annotations ? source => onSource({ source }) : undefined} />
      </> : section && selected ? <>
        {reportCitationParagraphs(project, selected).map((paragraph, i) => <p key={i}>
          {paragraph.map((part, j) => {
            const { text, numbers, punctuation } = citationText(part, references, annotations);
            return <span key={j}>
              {renderText(text)}
              {numbers.length > 0 && <sup className="report-inline-citations">
                {numbers.map(n => <button key={n} type="button" onClick={() => setCurrent("references")}
                  aria-label={"查看参考文献 " + n}>[{n}]</button>)}
              </sup>}
              {punctuation}
            </span>;
          })}
        </p>)}
        {onRewrite && <div className="chapter-rewrite">
          {project.chapter_rewrites?.[selected] && <small role="status">{project.chapter_rewrites[selected].reason || "正在重写和复核…"}</small>}
          <button type="button" className="chapter-rewrite-action" disabled={rewriteBusy}
            onClick={() => onRewrite(selected)}>AI 重写本章</button>
        </div>}
      </> : notes.length || accepted.length ? <ul className="campus-paper-notes">
        {(notes.length ? notes : accepted.map(key => ({ key, text: project.sections[key]?.conclusion }))).map((item: D) =>
          <li key={item.key}>
            <button type="button" onClick={() => setCurrent(item.key)}>{chapterMeta(brief, caps, item.key).title}</button>
            <p>{renderText(item.text)}</p>
          </li>)}
      </ul> : <p>待核查事项见报告末页。</p>}
      {rewriteError && <p role="alert">{rewriteError}</p>}
    </article>
    <footer>
      <div className="campus-paper-pages" aria-label="报告翻页">
        <button type="button" className="commission-quiet" aria-label="上一页" disabled={position <= 0}
          onClick={() => setCurrent(pages[position - 1])}><ArrowLeft size={18} /></button>
        <span>{position + 1} / {pages.length}</span>
        <button type="button" className="commission-quiet" aria-label="下一页" disabled={position >= pages.length - 1}
          onClick={() => setCurrent(pages[position + 1])}><ArrowRight size={18} /></button>
      </div>
      <div className="commission-actions">
        {(project.metrics.length > 0 || references.sources.length > 0) && <button type="button" className="commission-quiet" aria-pressed={annotations}
          onClick={() => setAnnotations(value => !value)}>{annotations ? "隐藏标注" : "显示标注"}</button>}
        <button type="button" className="commission-quiet" onClick={() => go("workspace/" + project.id)}>研究进度</button>
        <a className="commission-quiet" href={"/#/report/" + project.id}>正式版预览</a>
        <button type="button" className="commission-primary" onClick={() => go("report/" + project.id + "/export")}>
          <Download size={16} /> 导出
        </button>
      </div>
    </footer>
  </section>;
}
