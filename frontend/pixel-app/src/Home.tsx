import { useId, useState } from "react";
import {
  Search,
  ArrowRight,
  Clock,
  Paperclip,
  ArrowUpRight,
  FileText,
  ChevronRight,
  Plus,
  Library,
  ChartNoAxesCombined,
} from "lucide-react";
import { type D, destination, go, statuses, blankBrief } from "./domain";
import { Btn } from "./shared";
import { matchIndustries, sectors } from "./industryCatalog";
import { IndustryPicker } from "./IndustryPicker";
export function ProjectList({ items }: any) {
  return (
    <div className="industry-project-list">
      {items.map((r: D) => (
        <a key={r.id} href={"#/" + destination(r)}>
          <span className="list-icon">
            <FileText size={20} />
          </span>
          <div>
            <strong>{r.brief.industry}</strong>
            <small>
              {r.brief.region} · {r.brief.period} · {r.brief.purpose}
            </small>
          </div>
          <span className="badge">
            {r.status === "completed" && r.outcome === "partial"
              ? "部分结果已保存"
              : statuses[r.status]}
          </span>
          <ChevronRight size={16} />
        </a>
      ))}
    </div>
  );
}
export function Home({ caps, projects, onDraft, fresh, initial, embedded = false }: any) {
  const [industry, setIndustry] = useState(initial?.industry || ""),
    [question, setQuestion] = useState(initial?.section_questions?.scope || ""),
    [askingQuestion, setAskingQuestion] = useState(false),
    [suggestionsOpen, setSuggestionsOpen] = useState(false),
    [activeOption, setActiveOption] = useState(-1),
    [catalogOpen, setCatalogOpen] = useState(false);
  const listId = useId();
  const suggestions = matchIndustries(industry);
  const showSuggestions = suggestionsOpen && suggestions.length > 0;
  const starters = [...new Set<string>([
    ...Array.from(new Set<string>(projects.map((project: D) => project.brief.industry).filter(Boolean))).slice(0, 2),
    ...sectors.map(item => item.name),
  ])].slice(0, 5);
  function pick(value: string) {
    setIndustry(value);
    setSuggestionsOpen(false);
    setActiveOption(-1);
    setCatalogOpen(false);
  }
  return (
    <div className={`home-page${embedded ? " campus-intake" : ""}`}>
      {!embedded && <header className="home-top">
        <span>行业研究工作台</span>
      </header>}
      <section className="home-hero">
        <h1>{embedded && askingQuestion ? "有什么想重点弄清楚的？" : "今天，研究哪个行业？"}</h1>
        <form
          className="research-input-card"
          onSubmit={(e) => {
            e.preventDefault();
            if (embedded && !askingQuestion && industry.trim()) {
              setSuggestionsOpen(false);
              setAskingQuestion(true);
              return;
            }
            if (caps && industry.trim())
              onDraft(initial?.industry === industry.trim()
                ? { ...initial, section_questions: { ...initial.section_questions, ...(
                    initial.chapters.includes("scope") ? { scope: question.trim() } : {}
                  ) } }
                : blankBrief(caps, industry.trim(), question));
          }}
        >
          {embedded && askingQuestion ? <p className="campus-intake-subject">{industry}</p> :
          <div className="company-input-row industry-search-row">
            <Search size={23} />
            <input
              autoFocus={fresh}
              aria-label="研究行业"
              role="combobox"
              aria-autocomplete="list"
              aria-expanded={showSuggestions}
              aria-controls={showSuggestions ? listId : undefined}
              aria-activedescendant={showSuggestions && activeOption >= 0 ? listId + "-" + activeOption : undefined}
              value={industry}
              onChange={(e) => {
                setIndustry(e.target.value);
                setActiveOption(-1);
                setSuggestionsOpen(true);
              }}
              onFocus={() => setSuggestionsOpen(true)}
              onBlur={event => {
                if (embedded && event.currentTarget.form?.contains(event.relatedTarget)) return;
                setSuggestionsOpen(false);
                setActiveOption(-1);
              }}
              onKeyDown={(event) => {
                if (event.nativeEvent.isComposing || event.keyCode === 229) return;
                const { key } = event;
                if ((key === "ArrowDown" || key === "ArrowUp") && suggestions.length) {
                  event.preventDefault();
                  setSuggestionsOpen(true);
                  setActiveOption(index => key === "ArrowDown"
                    ? (index + 1) % suggestions.length
                    : index <= 0 ? suggestions.length - 1 : index - 1);
                } else if (key === "Enter" && showSuggestions && activeOption >= 0) {
                  event.preventDefault();
                  pick(suggestions[activeOption].name);
                } else if (key === "Escape" && showSuggestions) {
                  event.preventDefault();
                  setSuggestionsOpen(false);
                  setActiveOption(-1);
                }
              }}
              placeholder="在此输入行业、细分赛道或行业代码"
              required
              maxLength={80}
            />
            <button className="industry-catalog-trigger" type="button" onClick={() => setCatalogOpen(true)}>
              <Library size={17} aria-hidden="true" /> 浏览行业
            </button>
            {showSuggestions && (
              <div className="industry-suggestions" id={listId} role="listbox" aria-label="行业建议">
                {suggestions.map((item, index) => (
                  <div key={item.code || item.name} id={listId + "-" + index}
                    role="option" aria-selected={activeOption === index}
                    onMouseDown={event => event.preventDefault()} onClick={() => pick(item.name)}>
                    <span>{item.name}</span>
                    <small>{item.code ? [item.code, item.category].filter(Boolean).join(" · ") : "研究赛道"}</small>
                  </div>
                ))}
              </div>
            )}
          </div>}
          {(!embedded || askingQuestion) && <textarea
            autoFocus={embedded}
            aria-label="补充研究问题"
            rows={2}
            value={question}
            onChange={(e) => setQuestion(e.target.value)}
            maxLength={1000}
            placeholder="补充研究问题（选填）"
          />}
          <div className="input-bottom home-input-actions">
            <div className="input-actions">
              <button
                className="icon-button"
                type="button"
                aria-label="查看行业资料库"
                title="查看行业资料库"
                onClick={() => go("documents")}
              >
                <Paperclip size={19} />
              </button>
              {embedded && askingQuestion && <Btn type="button" onClick={() => setAskingQuestion(false)}>更改行业</Btn>}
              <Btn primary type="submit" disabled={!caps || !industry.trim()}>
                <ArrowRight size={17} />
                {embedded && askingQuestion ? "去拟定计划" : "下一步"}
              </Btn>
            </div>
          </div>
        </form>
        {!askingQuestion && <div className="industry-starters" aria-label="可选研究行业">
          <span>研究灵感</span>
          {starters.map(value => (
            <button type="button" key={value} onClick={() => pick(value)}>{value}</button>
          ))}
        </div>}
        <div className="industry-sample">
          <ChartNoAxesCombined size={19} />
          <div>
            <strong>从公开资料样例开始</strong>
            <small>中国新能源汽车 · 2023—2024</small>
          </div>
          <button
            disabled={!caps}
            onClick={() => caps && onDraft({ ...caps.sample })}
          >
            使用样例
            <ArrowUpRight size={15} />
          </button>
        </div>
      </section>
      {!embedded && <section className="home-recent">
        <header>
          <h2>
            <Clock size={17} />
            最近研究
          </h2>
          <a href="#/library">
            查看全部
            <ArrowRight size={14} />
          </a>
        </header>
        {projects.length ? (
          <ProjectList items={projects.slice(0, 3)} />
        ) : (
          <div className="industry-empty">
            研究完成后，会在这里保留报告与研究过程。
          </div>
        )}
      </section>}
      {catalogOpen && <IndustryPicker onClose={() => setCatalogOpen(false)} onPick={pick} />}
    </div>
  );
}
export function LibraryPage({ projects, onNew }: any) {
  const [query, setQuery] = useState("");
  const items = projects.filter((p: D) =>
    (p.brief.industry + p.brief.questions.join(" ")).includes(query),
  );
  return (
    <div className="industry-page">
      <header className="industry-page-heading">
        <div>
          <h1>我的研究</h1>
        </div>
        <Btn primary onClick={onNew}>
          <Plus size={16} />
          新建研究
        </Btn>
      </header>
      <div className="small-search">
        <Search size={17} />
        <input
          aria-label="搜索研究"
          placeholder="搜索行业或研究问题"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
        />
      </div>
      {items.length ? (
        <ProjectList items={items} />
      ) : (
        <div className="industry-empty">没有找到相关研究</div>
      )}
    </div>
  );
}
export function DocumentsPage({ sources, onImport, onSource }: any) {
  const [query, setQuery] = useState("");
  return (
    <div className="industry-page">
      <header className="industry-page-heading">
        <div>
          <h1>资料库</h1>
        </div>
        <Btn primary onClick={onImport}>
          <Plus size={16} />
          导入资料
        </Btn>
      </header>
      <div className="small-search">
        <Search size={17} />
        <input
          aria-label="搜索资料"
          placeholder="搜索行业、标题或发布机构"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
        />
      </div>
      <div className="industry-document-grid">
        {sources
          .filter((s: D) =>
            (s.industry + s.title + s.publisher).includes(query),
          )
          .map((s: D) => (
            <button
              className="industry-document"
              key={s.id}
              onClick={() => onSource({ source: s })}
            >
              <span className="badge">
                <Library size={13} />
                {s.kind === "pdf"
                  ? "PDF 原文"
                  : s.sample
                    ? "历史资料样例"
                    : "导入资料"}
              </span>
              <h2>{s.title}</h2>
              <p>{s.publisher || "发布机构待核对"}</p>
              <small>
                {s.industry} · {s.region} · {s.period || "期间待核对"}
              </small>
              <footer>
                查看原文与统计口径
                <ArrowUpRight size={15} />
              </footer>
            </button>
          ))}
      </div>
    </div>
  );
}
