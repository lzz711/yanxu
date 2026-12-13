import type { D } from "./domain";
import { allChapterKeys, chapterMeta } from "./domain";

export const lengthOptions = [
  { key: "brief", title: "精简", words: 1500, hint: "抓住结论与关键依据" },
  { key: "standard", title: "标准", words: 3000, hint: "兼顾结论与机制分析" },
  { key: "detailed", title: "详细", words: 6000, hint: "展开比较与条件讨论" },
  { key: "custom", title: "自定义", words: 0, hint: "设置正文目标字数" },
];
export function baseTarget(b: D) {
  return b.report_length === "custom"
    ? Number(b.report_words) || 3000
    : lengthOptions.find((o) => o.key === (b.report_length || "standard"))
        ?.words || 3000;
}
export function chapterBudgets(b: D): D {
  const keys = allChapterKeys(b),
    total = baseTarget(b);
  return Object.fromEntries(
    keys.map((key, i) => [
      key,
      b.chapter_words?.[key] ??
        Math.floor(total / keys.length) + (i < total % keys.length ? 1 : 0),
    ]),
  );
}
export function reportTarget(b: D) {
  return (
    Object.values(chapterBudgets(b)).reduce(
      (sum: number, n: any) => sum + Number(n),
      0,
    ) || baseTarget(b)
  );
}
export function LengthOptions({
  b,
  onChange,
  caps,
}: {
  b: D;
  onChange: (v: D) => void;
  caps?: D | null;
}) {
  return (
    <>
      <div className="report-length-options">
        {lengthOptions.map((option) => (
          <button
            type="button"
            key={option.key}
            aria-pressed={(b.report_length || "standard") === option.key}
            onClick={() =>
              onChange({
                report_length: option.key,
                report_words: option.key === "custom" ? reportTarget(b) : null,
                chapter_words: {},
              })
            }
          >
            <strong>
              {option.title}
              {option.words ? ` · 约${option.words}字` : ""}
            </strong>
            <small>{option.hint}</small>
          </button>
        ))}
      </div>
      {b.report_length === "custom" && (
        <label className="report-word-input">
          目标字数
          <input
            type="number"
            min={1000}
            max={30000}
            step={1}
            required
            value={b.report_words ?? 3000}
            onChange={(e) =>
              onChange({
                report_words:
                  e.target.value === "" ? "" : Number(e.target.value),
                chapter_words: {},
              })
            }
          />
          <span>字（1000—30000）</span>
        </label>
      )}
      <details className="chapter-word-options">
        <summary>按研究员调整字数 · 合计约{reportTarget(b)}字</summary>
        <p>
          每章可设置100—30000字，合计不超过30000字。未调整的章节按基础篇幅分配；切换上方篇幅会重新分配。
        </p>
        {allChapterKeys(b).map((key, i) => {
          const meta = chapterMeta(b, caps || null, key);
          return (
            <label className="chapter-word-row" key={key}>
              <span>
                <strong>
                  {String(i + 1).padStart(2, "0")} {meta.title}
                </strong>
                <small>{meta.actor}</small>
              </span>
              <input
                type="number"
                aria-label={meta.title + "目标字数"}
                min={100}
                max={30000}
                step={1}
                required
                value={chapterBudgets(b)[key]}
                onChange={(e) =>
                  onChange({
                    chapter_words: {
                      ...b.chapter_words,
                      [key]:
                        e.target.value === "" ? "" : Number(e.target.value),
                    },
                  })
                }
              />
              <span>字</span>
            </label>
          );
        })}
        {Object.keys(b.chapter_words || {}).length > 0 && (
          <button
            type="button"
            className="text-button"
            onClick={() => onChange({ chapter_words: {} })}
          >
            恢复自动分配
          </button>
        )}
        {reportTarget(b) > 30000 && (
          <p role="alert">目标合计超过30000字，请减少部分章节的字数。</p>
        )}
      </details>
      <p className="report-length-hint">
        正文合计目标约{reportTarget(b)}
        字，不含来源附录。长章节分段写作，会增加等待时间和调用用量。目标不保证精确达成，资料不足时不凑字。
      </p>
    </>
  );
}
export function publishedChapter(r: D, key: string) {
  if (Array.isArray(r.published_chapter_keys)) return r.published_chapter_keys.includes(key);
  const section = r.sections?.[key];
  return section?.status === "analyzed" && !section.editorial?.method_dominant &&
    (r.brief.mode !== "ai" || section.review?.supported === true);
}

export function reportReady(r: D) {
  if (typeof r.report_ready === "boolean") return r.report_ready;
  const c = reportCompletion(r);
  return (
    r.status === "completed" &&
    c.total > 0 &&
    allChapterKeys(r.brief).every((key) => publishedChapter(r, key)) &&
    (r.brief.mode !== "ai" || r.review_status === "model_reviewed")
  );
}
export function reportCompletion(r: D) {
  if (r.report_completion) return r.report_completion;
  const keys = allChapterKeys(r.brief);
  return {
    total: keys.length,
    ...Object.fromEntries(
      ["analyzed", "failed", "insufficient", "challenged"].map((status) => [
        status,
        keys.filter((k) => r.sections[k]?.status === status).length,
      ]),
    ),
    pending: keys.filter((k) => !r.sections[k]).length,
    accepted: keys.filter((k) => publishedChapter(r, k)).length,
  };
}
