import { useEffect, useState } from "react";
import {
  Check,
  ArrowRight,
  ArrowUp,
  ArrowDown,
  Paperclip,
  Library,
  ShieldCheck,
  Plus,
  X,
  Layers,
} from "lucide-react";
import {
  type D,
  blankBrief,
  chapterKeys,
  saveDraft,
  go,
  allChapterKeys,
  chapterMeta,
  chooseGoal,
  submittedBrief,
} from "./domain";
import { Btn, Modal, ErrorNote, api } from "./shared";
import { TaskHeader } from "./navigation";
import { LengthOptions, reportTarget } from "./writing";
const purposes = [
  ["行业全景", "业务结构、市场与主要风险"],
  ["市场进入", "需求、竞争与进入条件"],
  ["产业链分析", "上下游关系与价值分布"],
  ["竞争研究", "竞争格局与企业差异"],
  ["专题研究", "围绕你的具体问题展开"],
];
export function BriefGuide({ b, planning = false }: any) {
  return (
    <aside className="clarify-guide">
      <h1>{planning ? "确认你的\n研究计划" : "这次研究，\n你最关心什么？"}</h1>
      <p>
        {planning ? "确认章节和资料后开始研究。" : "选择目标和要研究的章节。"}
      </p>
      <div className="brief-company">
        <span className="company-initial">
          {b.industry?.slice(0, 1) || "研"}
        </span>
        <div>
          <strong>{b.industry || "新的行业研究"}</strong>
          <small>{b.region}</small>
        </div>
      </div>
      <div className="brief-facts">
        <div>
          <span>研究目标</span>
          <strong>{b.purpose}</strong>
        </div>
        <div>
          <span>研究板块</span>
          <strong>{allChapterKeys(b).length} 项</strong>
        </div>
        <div>
          <span>原文资料</span>
          <strong>{b.source_ids.length} 份</strong>
        </div>
        <div>
          <span>研究方式</span>
          <strong>{b.mode === "ai" ? "AI 辅助分析" : "资料编排"}</strong>
        </div>
      </div>
      <div className="brief-source">
        <Library size={17} />
        <div>
          <strong>
            {b.mode === "ai" && b.collect_public
              ? "确认执行后自动准备资料"
              : "使用本轮附带资料"}
          </strong>
        </div>
      </div>
      <p className="brief-boundary">
        <ShieldCheck size={14} />
        来源需匹配本轮行业与观察期，历史资料保留原日期。
      </p>
    </aside>
  );
}
function Caption({ n, title, hint }: any) {
  return (
    <div className="section-caption">
      <span>{n}</span>
      <h2>{title}</h2>
      {hint && <small>{hint}</small>}
    </div>
  );
}
export function BriefPage({
  initial,
  caps,
  sources,
  onImport,
  refresh,
  onNew,
  onCreated,
  projectId,
  onBack,
}: any) {
  const [b, setB] = useState<D>(() => {
      const v = initial || blankBrief(caps);
      return {
        ...v,
        period: (v.period.match(/(?:19|20)\d{2}/g) || []).slice(0, 2).join("—"),
        collect_public: v.collect_public ?? !v.source_ids?.length,
        community_links: v.community_links || [],
        report_length: v.report_length || "standard",
        report_words: v.report_words ?? null,
        custom_sections: v.custom_sections || [],
        section_questions: v.section_questions || {
          scope: (v.questions || []).join("；"),
        },
        questions: [],
      };
    }),
    [busy, setBusy] = useState(false),
    [error, setError] = useState(""),
    [picker, setPicker] = useState(false),
    [communityInput, setCommunityInput] = useState((initial?.community_links || []).join("\n")),
    [newTopic, setNewTopic] = useState("");
  useEffect(() => {
    if (projectId) sessionStorage.setItem("industry.studio.edit." + projectId, JSON.stringify(b));
    else saveDraft(b);
  }, [b, projectId]);
  const patch = (v: D) => setB({ ...b, ...v });
  const [startYear = "", endYear = startYear] = b.period.split("—");
  const validYears = /^(19|20)\d{2}$/.test(startYear) && /^(19|20)\d{2}$/.test(endYear);
  const reversed = validYears && startYear > endYear;
  const toggle = (key: string, v: string) =>
    patch({
      [key]: b[key].includes(v)
        ? b[key].filter((x: string) => x !== v)
        : [...b[key], v],
    });
  const eligible = sources.filter(
    (s: D) => s.industry === b.industry && s.region === b.region,
  );
  const selected = eligible.filter((s: D) => b.source_ids.includes(s.id));
  function addTopic() {
    const title = newTopic.trim();
    if (!title) return;
    if (b.custom_sections.includes(title)) {
      setError("这个专题已经添加。");
      return;
    }
    patch({ custom_sections: [...b.custom_sections, title] });
    setNewTopic("");
    setError("");
  }
  function removeTopic(index: number) {
    const values = b.custom_sections.filter(
      (_: string, i: number) => i !== index,
    );
    const notes = { ...b.section_questions };
    const words = { ...b.chapter_words };
    for (let i = index; i < b.custom_sections.length; i++) {
      delete notes["custom_" + (i + 1)];
      delete words["custom_" + (i + 1)];
      if (
        i + 1 < b.custom_sections.length &&
        b.chapter_words?.["custom_" + (i + 2)] !== undefined
      )
        words["custom_" + (i + 1)] = b.chapter_words["custom_" + (i + 2)];
      if (
        i + 1 < b.custom_sections.length &&
        b.section_questions["custom_" + (i + 2)]
      )
        notes["custom_" + (i + 1)] = b.section_questions["custom_" + (i + 2)];
    }
    patch({
      custom_sections: values,
      section_questions: notes,
      chapter_words: words,
    });
  }
  async function create() {
    if (busy) return;
    if (!validYears || reversed) {
      setError(reversed ? "终止年不能早于起始年。" : "请输入四位起始年和终止年。");
      return;
    }
    setBusy(true);
    setError("");
    try {
      const r = await api(projectId ? "/projects/" + projectId + "/requirements" : "/projects", {
        ...submittedBrief(b),
        community_links: communityInput.split(/\s+/).filter(Boolean),
        source_ids: selected.map((s: D) => s.id),
      });
      await refresh();
      onCreated(r);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }
  return (
    <div className="immersive clarify-page">
      <TaskHeader
        title={(b.industry || "新建行业研究") + " · 研究需求"}
        subtitle="明确范围，再开始调研"
        back={projectId ? "clarify/" + projectId : "home/back"}
        backLabel="返回上一步"
        onBack={onBack}
        onNew={onNew}
      >
        <span className="step-hint">需求确认 / 研究计划 / 开始调研</span>
      </TaskHeader>
      <div className="clarify-layout">
        <BriefGuide b={b} />
        <section className="clarify-main">
          <div className="clarify-content">
            <form
              id="industry-brief"
              onSubmit={(e) => {
                e.preventDefault();
                void create();
              }}
            >
              <fieldset disabled={busy}>
                <section className="form-section">
                  <Caption
                    n="01"
                    title="研究范围"
                    hint="行业、地域与观察期间"
                  />
                  <div className="industry-scope-fields">
                    <label>
                      研究行业
                      <input
                        value={b.industry}
                        onChange={(e) =>
                          patch({ industry: e.target.value, source_ids: [] })
                        }
                        required
                        maxLength={80}
                        placeholder="例如：新能源汽车"
                      />
                    </label>
                    <label>
                      地域
                      <select
                        value={b.region}
                        onChange={(e) =>
                          patch({ region: e.target.value, source_ids: [] })
                        }
                      >
                        {["中国", "全球", "中国及全球"].map((v) => (
                          <option key={v}>{v}</option>
                        ))}
                      </select>
                    </label>
                    <div className="observation-years" role="group" aria-label="观察期间">
                      <label>
                        起始年
                        <input inputMode="numeric" value={startYear} required pattern="(19|20)[0-9]{2}" maxLength={4}
                          placeholder="2020" onChange={(e) => patch({ period: e.target.value + "—" + endYear })} />
                      </label>
                      <label>
                        终止年
                        <input inputMode="numeric" value={endYear} required pattern="(19|20)[0-9]{2}" maxLength={4}
                          aria-invalid={reversed} placeholder="2030"
                          onChange={(e) => patch({ period: startYear + "—" + e.target.value })} />
                      </label>
                      {reversed && <small role="alert">终止年不能早于起始年</small>}
                    </div>
                  </div>
                </section>
                <section className="form-section">
                  <Caption n="02" title="研究目标" />
                  <div className="purpose-options">
                    {purposes.map(([v, d]) => (
                      <button
                        type="button"
                        key={v}
                        aria-pressed={b.purpose === v}
                        onClick={() => setB(chooseGoal(b, v, caps?.presets))}
                      >
                        <strong>{v}</strong>
                        <small>{d}</small>
                        {b.purpose === v && <Check size={15} />}
                      </button>
                    ))}
                  </div>
                  <p className="chapter-control-hint">
                    目标会推荐章节，报告以最终勾选为准。
                  </p>
                </section>
                <section className="form-section">
                  <Caption n="03" title="报告章节" hint="可多选" />
                  <div className="industry-chapter-options">
                    {chapterKeys.map((k, i) => (
                      <div
                        className={
                          "chapter-editor " +
                          (b.chapters.includes(k) ? "selected" : "")
                        }
                        key={k}
                      >
                        <button
                          type="button"
                          aria-pressed={b.chapters.includes(k)}
                          onClick={() => toggle("chapters", k)}
                        >
                          <span>{String(i + 1).padStart(2, "0")}</span>
                          <strong>{chapterMeta(b, caps, k).title}</strong>
                          <span className="choice-check">
                            {b.chapters.includes(k) && <Check size={13} />}
                          </span>
                        </button>
                        {b.chapters.includes(k) && (
                          <details className="chapter-question">
                            <summary aria-label={chapterMeta(b, caps, k).title + " · 补充重点问题"}>
                              <span>补充重点问题</span>
                            </summary>
                            <textarea
                              aria-label={
                                chapterMeta(b, caps, k).title + "的重点问题"
                              }
                              value={b.section_questions[k] || ""}
                              maxLength={600}
                              rows={2}
                              placeholder="例如：新进入者的主要壁垒是什么？不填则按常规章节分析。"
                              onChange={(e) =>
                                patch({
                                  section_questions: {
                                    ...b.section_questions,
                                    [k]: e.target.value,
                                  },
                                })
                              }
                            />
                          </details>
                        )}
                      </div>
                    ))}
                  </div>
                  {b.chapters.length > 1 && <section className="campus-chapter-order" aria-label="报告章节顺序">
                    <h3>报告章节顺序</h3>
                    <ol>
                      {b.chapters.map((key: string, index: number) => {
                        const title = chapterMeta(b, caps, key).title;
                        const reorder = (offset: number) => {
                          const chapters = [...b.chapters];
                          [chapters[index], chapters[index + offset]] = [chapters[index + offset], chapters[index]];
                          patch({ chapters });
                        };
                        return <li key={key}>
                          <span>{index + 1}. {title}</span>
                          <button type="button" className="icon" disabled={index === 0} aria-label={title + "上移"}
                            onClick={() => reorder(-1)}><ArrowUp size={15} /></button>
                          <button type="button" className="icon" disabled={index === b.chapters.length - 1}
                            aria-label={title + "下移"} onClick={() => reorder(1)}><ArrowDown size={15} /></button>
                        </li>;
                      })}
                    </ol>
                  </section>}
                  <div className="supplement-topics">
                    <h3>
                      补充专题 <small>选填</small>
                    </h3>
                    {b.custom_sections.map((title: string, i: number) => (
                      <div className="supplement-topic" key={i}>
                        <span>{String(9 + i).padStart(2, "0")}</span>
                        <strong>{title}</strong>
                        <button
                          type="button"
                          className="icon-button"
                          aria-label={"移除专题" + title}
                          onClick={() => removeTopic(i)}
                        >
                          <X size={15} />
                        </button>
                      </div>
                    ))}
                    <div className="add-topic-row">
                      <input
                        aria-label="补充专题名称"
                        value={newTopic}
                        maxLength={80}
                        placeholder="例如：动力电池回收的商业化条件"
                        onChange={(e) => setNewTopic(e.target.value)}
                        onKeyDown={(e) => {
                          if (e.key === "Enter") {
                            e.preventDefault();
                            addTopic();
                          }
                        }}
                      />
                      <Btn
                        type="button"
                        disabled={!newTopic.trim()}
                        onClick={addTopic}
                      >
                        <Plus size={15} />
                        添加专题
                      </Btn>
                    </div>
                  </div>
                </section>
                <section className="form-section">
                  <Caption
                    n="04"
                    title="补充资料"
                    hint="选填，不影响生成计划"
                  />
                  {b.mode === "ai" && (
                    <label className="auto-source-option">
                      <input
                        type="checkbox"
                        checked={b.collect_public}
                        onChange={(e) =>
                          patch({ collect_public: e.target.checked })
                        }
                      />
                      <span>
                        自动检索公开资料
                        <small>按章节查原文。产业链、趋势和风险可同时查知乎线索。</small>
                      </span>
                    </label>
                  )}
                  <button
                    className="industry-attachment"
                    type="button"
                    onClick={() => setPicker(true)}
                  >
                    <Paperclip size={18} />
                    <span>
                      {selected.length
                        ? selected.length + " 份资料已选"
                        : "附带资料或导入文件（选填）"}
                      {selected.length > 0 && (
                        <small>
                          {selected.map((s: D) => s.title).join("；")}
                        </small>
                      )}
                    </span>
                    <ArrowRight size={16} />
                  </button>
                  <details className="industry-community-links">
                    <summary>附带社区线索{b.community_links.length ? ` · ${b.community_links.length} 条` : ""}</summary>
                    <label>
                      知乎、B 站或小红书公开链接，每行一条
                      <textarea rows={3} value={communityInput} maxLength={8000}
                        onChange={e => {
                          setCommunityInput(e.target.value);
                          patch({ community_links: e.target.value.split(/\s+/).filter(Boolean) });
                        }} placeholder="https://…" />
                    </label>
                    <small>链接随研究保存。启用自动检索时，会在取材预算内尝试追溯前两条的原始出处。</small>
                  </details>
                </section>
                <section className="form-section">
                  <Caption n="05" title="研究方式" />
                  <div className="industry-mode-options">
                    <button
                      type="button"
                      aria-pressed={b.mode === "ai"}
                      disabled={!caps?.ai_available}
                      onClick={() => patch({ mode: "ai" })}
                    >
                      <strong>AI 辅助分析</strong>
                      <small>
                        {caps?.ai_available
                          ? "按章节分析，再做证据复核"
                          : "尚未配置可用模型"}
                      </small>
                    </button>
                    <button
                      type="button"
                      aria-pressed={b.mode === "compiled"}
                      onClick={() => patch({ mode: "compiled" })}
                    >
                      <strong>资料编排</strong>
                      <small>整理已存资料，不调用模型</small>
                    </button>
                  </div>
                </section>
                {b.mode === "ai" && (
                  <section className="form-section">
                    <Caption n="06" title="报告篇幅" />
                    <LengthOptions b={b} caps={caps} onChange={patch} />
                  </section>
                )}
                <ErrorNote error={error} />
              </fieldset>
            </form>
          </div>
          <footer className="clarify-footer">
            <span>
              {allChapterKeys(b).length} 个章节 ·{" "}
              {selected.length
                ? selected.length + " 份附带资料"
                : b.mode === "ai" && b.collect_public
                  ? "资料将在执行时自动准备"
                  : "未附带资料"}
            </span>
            <div>
              <Btn onClick={onBack || (() => go("home/back"))}>返回上一步</Btn>
              <Btn
                primary
                form="industry-brief"
                type="submit"
                disabled={
                  busy ||
                  !caps ||
                  !validYears ||
                  reversed ||
                  !b.industry.trim() ||
                  !allChapterKeys(b).length
                }
              >
                {busy ? "正在保存…" : "生成研究计划"}
                <ArrowRight size={16} />
              </Btn>
            </div>
          </footer>
        </section>
      </div>
      {picker && (
        <Modal title="选择研究资料" onClose={() => setPicker(false)}>
          <p className="muted">
            {b.industry || "请先填写行业"} · {b.region}
            。资料的统计期间应覆盖本轮观察范围。
          </p>
          <div className="industry-source-picker">
            {eligible.length ? (
              eligible.map((s: D) => (
                <label key={s.id}>
                  <input
                    type="checkbox"
                    checked={b.source_ids.includes(s.id)}
                    onChange={() => toggle("source_ids", s.id)}
                  />
                  <span>
                    <strong>{s.title}</strong>
                    <small>
                      {s.period} · {s.publisher}
                    </small>
                  </span>
                </label>
              ))
            ) : (
              <div className="industry-empty">
                还没有这个行业与地域的资料，请先导入。
              </div>
            )}
          </div>
          <div className="modal-actions">
            <Btn
              onClick={() => {
                setPicker(false);
                onImport(b.industry);
              }}
            >
              <PlusIcon />
              导入资料
            </Btn>
            <Btn primary onClick={() => setPicker(false)}>
              确认选择 · {selected.length} 份
            </Btn>
          </div>
        </Modal>
      )}
    </div>
  );
}
function PlusIcon() {
  return <Paperclip size={16} />;
}
export function PlanContent({ r, caps, onEdit }: any) {
  const b = r.brief;
  return (
    <>
      <div className="industry-plan-title">
        <h2>研究计划已就绪</h2>
        <p>
          {b.region} · {b.industry} · {b.period}
        </p>
      </div>
      <section className="industry-plan-question">
        <h3>本轮研究范围</h3>
        <p>
          {b.purpose} · {allChapterKeys(b).length} 个章节
        </p>
        {b.questions.length > 0 && (
          <ul>
            {b.questions.map((q: string) => (
              <li key={q}>{q}</li>
            ))}
          </ul>
        )}
      </section>
      <p className="industry-plan-writing">
        {b.mode === "ai"
          ? `正文目标约${reportTarget(b)}字（不含附录）。`
          : "资料编排版保留已有内容，不按目标字数扩写。"}
      </p>
      <div className="industry-plan-tasks">
        {allChapterKeys(b).map((k: string, i: number) => (
          <article key={k}>
            <span>{String(i + 1).padStart(2, "0")}</span>
            <div>
              <h3>{chapterMeta(b, caps, k).title}</h3>
              <p>
                {r.research_plan?.tasks?.find((t: D) => t.key === k)?.task ||
                  chapterMeta(b, caps, k).task}
              </p>
              <small>
                {chapterMeta(b, caps, k).actor}
                {b.mode === "ai" &&
                r.research_plan?.tasks?.find((t: D) => t.key === k)
                  ?.target_words
                  ? ` · 目标约${r.research_plan.tasks.find((t: D) => t.key === k).target_words}字`
                  : ""}
                {b.mode === "ai" &&
                r.research_plan?.tasks?.find((t: D) => t.key === k)
                  ?.writing_parts > 1
                  ? ` · 分${r.research_plan.tasks.find((t: D) => t.key === k).writing_parts}段写作`
                  : ""}
              </small>
            </div>
          </article>
        ))}
      </div>
      <details className="industry-plan-sources">
        <summary>
          <Library size={16} />
          {r.sources.length
            ? `附带资料 · ${r.sources.length} 份 · ${r.metrics.length} 项指标`
            : b.mode === "ai" && b.collect_public
              ? "未附带资料 · 确认执行后自动准备"
              : "未附带资料 · 可先确认研究计划"}
        </summary>
        {r.sources.map((s: D) => (
          <p key={s.id}>
            {s.title}
            <small>
              {" "}
              · {s.period} · {s.publisher}
            </small>
          </p>
        ))}
      </details>
      <p className="industry-plan-method">
        <ShieldCheck size={15} />
        {b.mode === "ai"
          ? "准备资料、逐章分析，再做证据复核。"
          : "仅整理资料，不生成新的分析。"}
      </p>
      {onEdit && (
        <Btn onClick={onEdit}>
          <Layers size={16} />
          基于此计划调整需求
        </Btn>
      )}
    </>
  );
}
