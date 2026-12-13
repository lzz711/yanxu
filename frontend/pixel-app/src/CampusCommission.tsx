import { useId, useRef, useState } from "react";
import { ArrowRight, BookOpen, ClipboardList, Feather, Inbox, Library, ScrollText } from "lucide-react";
import { blankBrief, submittedBrief, type D } from "./domain";
import { IndustryPicker } from "./IndustryPicker";
import { matchIndustries } from "./industryCatalog";
import { api, ErrorNote } from "./shared";

function samePeriod(source: string, requested: string) {
  const years = (text: string) => [...text.matchAll(/(?:19|20)\d{2}/g)].map(match => Number(match[0]));
  const a = years(source), b = years(requested);
  return !a.length || !b.length || (Math.min(...a) <= Math.max(...b) && Math.min(...b) <= Math.max(...a));
}

export function CampusCommission({ caps, sources, initial, prefillSample = false, onDetails, onStarted }: {
  caps: D | null;
  sources: D[];
  initial: D | null;
  prefillSample?: boolean;
  onDetails: (brief: D) => void;
  onStarted: (project: D) => void;
}) {
  const [industry, setIndustry] = useState<string>(initial?.industry || "");
  const [focus, setFocus] = useState<string>(initial?.section_questions?.scope || initial?.questions?.[0] || "");
  const [region, setRegion] = useState<string>(initial?.region || "中国");
  const [period, setPeriod] = useState<string>(initial?.period || blankBrief(caps).period);
  const [sample, setSample] = useState(prefillSample);
  const [catalog, setCatalog] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const receipt = useRef<{ payload: string; key: string; id?: string } | null>(null);
  const suggestions = useId();
  const sameScope = initial && initial.industry === industry.trim() && initial.region === region.trim() && initial.period === period.trim();
  const matchedSources = sources.filter(s => s.industry === industry.trim() && s.region === region.trim() &&
    samePeriod(s.period || "", period)).slice(0, 10).map(s => s.id);
  const sourceIds = sameScope && initial.source_ids?.length ? initial.source_ids : matchedSources;
  const offline = sample || !caps?.ai_available || (sameScope && initial.mode === "compiled");
  const ready = !!caps && industry.trim().length >= 2;

  function fillSample() {
    const b = caps?.office_sample;
    if (!b) return;
    setSample(true);
    setIndustry(b.industry);
    setRegion(b.region);
    setPeriod(b.period);
    setFocus(b.questions?.[0] || "");
    setError("");
  }

  function brief() {
    const b = sample ? caps?.office_sample : sameScope ? initial : {
      ...blankBrief(caps, industry.trim(), focus),
      chapters: ["scope", "market", "chain", "risks"],
      report_length: "brief",
    };
    const questions = { ...b.section_questions };
    if (focus.trim() && b.chapters.includes("scope")) questions.scope = focus.trim();
    else delete questions.scope;
    return submittedBrief({
      ...b,
      industry: industry.trim(),
      region: region.trim(),
      period: period.trim(),
      mode: offline ? "compiled" : "ai",
      collect_public: !offline && (!sameScope || b.collect_public !== false),
      source_ids: sample ? b.source_ids : sourceIds,
      section_questions: questions,
    });
  }

  async function submit() {
    if (!ready || busy) return;
    if (offline && !sample && !sourceIds.length) {
      setError("档案馆还没有与本次范围匹配的资料。可载入离线示例，或通过详细设置导入资料。");
      return;
    }
    const b = brief();
    const payload = JSON.stringify(b);
    if (receipt.current?.payload !== payload) receipt.current = { payload, key: crypto.randomUUID() };
    const request = receipt.current;
    setBusy(true);
    setError("");
    try {
      if (!request.id) {
        const saved = await api("/projects?request_id=" + request.key, b);
        request.id = saved.id;
      }
      const started = await api("/projects/" + request.id + "/start", { request_id: request.key });
      onStarted(started);
    } catch (e) {
      const message = (e as Error).message;
      setError(request.id ? `委托已保存。可重试交办或在项目柜继续。\n${message}` : message);
    } finally {
      setBusy(false);
    }
  }

  return <div className="commission-sheet">
    <div className="commission-letterhead">
      <span className="commission-stamp" aria-hidden="true"><Feather size={23} /></span>
      <div><span>河畔研究所 · 接待处</span><h1>研究委托单</h1></div>
      <ScrollText size={32} aria-hidden="true" />
    </div>
    <form onSubmit={event => { event.preventDefault(); void submit(); }}>
      <div className="commission-industry">
        <label>想研究哪个行业？
          <input required minLength={2} maxLength={80} value={industry}
            list={suggestions} placeholder="例如 新能源汽车"
            onChange={event => { setSample(false); setIndustry(event.target.value); }} />
        </label>
        <datalist id={suggestions}>
          {matchIndustries(industry).map(item => <option key={item.code || item.name} value={item.name} />)}
        </datalist>
        <button type="button" className="commission-quiet" onClick={() => setCatalog(true)}>
          <Library size={15} /> 行业目录
        </button>
      </div>
      <label>重点想弄清什么？<span className="commission-optional">选填</span>
        <textarea rows={2} maxLength={500} value={focus} placeholder="例如，销量的增长主要来自哪里？"
          onChange={event => setFocus(event.target.value)} />
      </label>
      <details className="commission-scope">
        <summary>{region} · {period} <span>调整范围</span></summary>
        <div>
          <label>地区<input required maxLength={60} value={region}
            onChange={event => { setSample(false); setRegion(event.target.value); }} /></label>
          <label>观察期<input required maxLength={40} value={period}
            pattern="(?:19|20)[0-9]{2}(?:(?:—|–|至|~|～|-)(?:19|20)[0-9]{2})?"
            title="填写年份或范围，例如 2020—2030"
            onChange={event => { setSample(false); setPeriod(event.target.value); }} /></label>
        </div>
      </details>
      <div className="commission-note"><Inbox size={15} />
        {sample ? "离线示例 · 使用已保存的新能源汽车资料" :
          offline ? `资料编排 · 匹配 ${sourceIds.length} 份档案` : "AI 辅助研究 · 自动检索公开资料并按章分析"}
      </div>
      <ErrorNote error={error} />
      <div className="commission-actions">
        {caps?.office_sample && <button type="button" className="commission-quiet" disabled={busy} onClick={fillSample}>
          <BookOpen size={15} />载入离线示例
        </button>}
        <button type="button" className="commission-quiet" disabled={!ready || busy} onClick={() => onDetails(brief())}>
          <ClipboardList size={15} />详细设置
        </button>
        <button type="submit" className="commission-primary" disabled={!ready || busy}>
          {busy ? "正在交办…" : "交给接待员"} <ArrowRight size={17} />
        </button>
      </div>
    </form>
    {catalog && <IndustryPicker onClose={() => setCatalog(false)} onPick={value => {
      setSample(false); setIndustry(value); setCatalog(false);
    }} />}
  </div>;
}
