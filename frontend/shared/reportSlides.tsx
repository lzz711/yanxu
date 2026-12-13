import { useState } from "react";
import { ChevronLeft, ChevronRight, Download } from "lucide-react";
import {
  referenceLabel,
  reportReferences,
  reportParagraphs,
} from "./reportEditorial";
type D = Record<string, any>;
type Series = {
  name: string;
  unit: string;
  years: string[];
  values: number[];
  refs: number[];
};
type Slide = {
  kind: "cover" | "rows" | "chapter" | "chart" | "refs";
  label: string;
  title: string;
  body: string;
  notes: string;
  source: string;
  series?: Series;
  status?: string;
};
const uniq = <T,>(a: T[]) => [...new Set(a)];
const tidy = (s: string) => s.replace(/\s+/g, " ").trim();
const lines = (s: string) => s.split("\n").map(tidy).filter(Boolean);
const num = (n: number) => String(n).padStart(2, "0");
const clean = (s: string) => s.replace(/[。；]$/, "");
const fmt = (n: number) => Number(n.toPrecision(12));
const toSentences = (text: string) =>
  (text.match(/[^。！？\n]+[。！？]?/g) || []).map(tidy).filter(Boolean);

// Only compare registered observations explicitly cited by this published chapter.
export function comparisons(metrics: D[], raw: string, sources: D[]): Series[] {
  const groups = new Map<string, D[]>();
  for (const m of metrics) {
    if (
      !raw.includes("[[" + m.id + "]]") ||
      !/^(19|20)\d{2}年?$/.test(m.period) ||
      !m.name ||
      !m.unit ||
      !m.scope ||
      !m.region ||
      !Number.isFinite(m.value) ||
      m.value < 0 ||
      /预测|目标|估计|预计/.test(
        [m.name, m.scope, m.display, m.kind, m.value_type].join(""),
      ) ||
      !sources.some((s) => s.id === m.source_id)
    )
      continue;
    const key = JSON.stringify([
      m.name,
      m.unit,
      m.region,
      m.scope,
      m.kind,
      m.value_type,
      m.basis,
    ]);
    groups.set(key, [...(groups.get(key) || []), m]);
  }
  return [...groups.values()].flatMap((g) => {
    const byYear = new Map<string, number>();
    for (const m of g) {
      const y = String(m.period).slice(0, 4);
      if (byYear.has(y) && byYear.get(y) !== m.value) return [];
      byYear.set(y, m.value);
    }
    const years = [...byYear.keys()].sort().slice(-6),
      values = years.map((y) => byYear.get(y)!);
    if (years.length < 2 || !Math.max(...values)) return [];
    return [
      {
        name: g[0].name,
        unit: g[0].unit,
        years,
        values,
        refs: uniq(
          g.map((m) => sources.findIndex((s) => s.id === m.source_id) + 1),
        ).sort((a, b) => a - b),
      },
    ];
  });
}
function change(s: Series) {
  const v = s.values,
    a = v[0],
    b = v[v.length - 1],
    diff = fmt(b - a);
  const delta =
    s.unit === "%"
      ? Math.abs(diff) + " 个百分点"
      : Math.abs(diff) + " " + s.unit;
  return (
    s.name + (diff === 0 ? "保持稳定" : (diff > 0 ? "增加 " : "减少 ") + delta)
  );
}

export function buildSlides(
  r: D,
  chapters: { key: string; title: string }[],
): Slide[] {
  const b = r.brief,
    sources = reportReferences(r),
    refs = sources.sources,
    pages: Slide[] = [];
  const numbers = new Map<string, D>(r.metrics.map((m: D) => [m.id, m]));
  const render = (s: string) =>
    s.replace(/\[\[(N-[a-f0-9]{12})\]\]/g, (_, id) => {
      const m = numbers.get(id);
      return m ? m.display || String(m.value) + m.unit : "数值待核对";
    });
  const status = r.report_ready
    ? ""
    : "阶段成果 · 已采用 " + chapters.length + " 章";
  const add = (
    kind: Slide["kind"],
    label: string,
    title: string,
    body: string,
    notes = "",
    source = "",
    series?: Series,
  ) => pages.push({ kind, label, title, body, notes, source, series, status });
  const context = [b.region, b.period, b.purpose]
    .filter(Boolean)
    .join("   /   ");
  add(
    "cover",
    context,
    b.industry + "行业研究",
    b.questions?.[0] ||
      chapters
        .map((c) => c.title)
        .slice(0, 3)
        .join(" · "),
  );
  const parts = chapters.map(({ key, title }) => {
    const section = r.sections[key],
      raw = reportParagraphs(section).join("\n");
    const sentences = uniq(toSentences(render(raw)));
    const lead = sentences[0] || title;
    const series = comparisons(r.metrics, raw, refs);
    const ids = uniq([
      ...sources.numbers(section),
      ...series.flatMap((s) => s.refs),
    ]).sort((a, b) => a - b);
    const source = ids.length
      ? "资料来源  " + ids.map((i) => "[" + i + "]").join("  ")
      : "";
    const notes =
      render(raw) +
      "\n\n" +
      ids
        .map((i) => referenceLabel(refs[i - 1]) + " " + (refs[i - 1].url || ""))
        .join("\n");
    return { key, title, lead, series, source, notes, sentences };
  });
  const findings = (r.report_summary?.findings || []).filter((f: D) =>
    parts.some((p) => p.key === f.key),
  );
  const summary = parts
    .flatMap((p) => {
      if (p.series.length) return p.series.map((s) => change(s));
      const f = findings.find((f: D) => f.key === p.key);
      return f ? [toSentences(render(f.text))[0]] : [];
    })
    .filter((s: string) => s && s.length <= 80);
  if (summary.length >= 2)
    add(
      "rows",
      "研究摘要",
      "核心发现",
      uniq<string>(summary).slice(0, 3).join("\n"),
    );
  parts.forEach((p, i) => {
    const label = num(i + 1) + "   /   " + p.title;
    if (p.series.length) {
      for (const s of p.series) {
        const last = s.years.length - 1;
        const a = s.values[0],
          b = s.values[last];
        const fact = s.years[last] + " 年" + s.name;
        const detail =
          s.unit === "%" || a <= 0
            ? s.years[0] + " 年为 " + a + s.unit + "，" + change(s) + "。"
            : "相比 " +
              s.years[0] +
              " 年，" +
              s.name +
              (b >= a ? "增长 " : "下降 ") +
              Number(((Math.abs(b - a) / a) * 100).toFixed(1)) +
              "%。";
        add(
          "chart",
          label,
          change(s),
          fact + "\n" + detail,
          p.notes,
          "资料来源  " + s.refs.map((n) => "[" + n + "]").join("  "),
          s,
        );
      }
      return;
    }
    const headline =
      p.sentences.length > 1 && p.lead.length <= 32 ? clean(p.lead) : p.title;
    const candidates = p.sentences.slice(headline === p.title ? 0 : 1);
    const pick = candidates.find((s) => quantity.test(s) && s.length <= 95);
    const items = uniq([...(pick ? [pick] : []), ...candidates])
      .filter((s) => s.length <= 108)
      .slice(0, 3);
    if (
      headline === p.title &&
      candidates[0] &&
      !items.includes(candidates[0]) &&
      candidates[0].length <= 135
    )
      items.unshift(candidates[0]);
    if (!items.length) items.push(...candidates.slice(0, 1));
    const selected = items.slice(0, 3);
    if (selected.length === 1 && selected[0].length > 215) {
      const text = selected[0],
        end = Math.max(
          text.lastIndexOf("，", 160),
          text.lastIndexOf("；", 160),
        );
      selected[0] = text.slice(0, end > 80 ? end : 160) + "…";
    }
    const paired = selected.map((s) =>
      s.replace(/^([^，。；：]{2,10})：(.+)$/, "$1｜$2"),
    );
    const body = (
      paired.every((s) => s.includes("｜")) ? paired : selected
    ).join("\n");
    add("chapter", label, headline, body, p.notes, p.source);
  });
  for (let i = 0; i < refs.length; i += 4) {
    const group = refs.slice(i, i + 4);
    add(
      "refs",
      "文献索引",
      "参考文献",
      group
        .map((s, j) => "[" + (i + j + 1) + "]  " + tidy(referenceLabel(s)))
        .join("\n"),
      group
        .map(
          (s, j) =>
            "[" + (i + j + 1) + "] " + referenceLabel(s) + "\n" + (s.url || ""),
        )
        .join("\n"),
    );
  }
  return pages;
}

type Box = {
  text: string;
  x: number;
  y: number;
  w: number;
  h: number;
  size: number;
  color: string;
  bold: boolean;
  align: "left" | "right" | "center";
};
const navy = "112B46",
  blue = "185D83",
  gray = "47637A",
  accent = "9F591E",
  white = "FFFFFF";
const width = (s: string) =>
  Array.from(s).reduce((n, c) => n + (/[ -~]/.test(c) ? 0.59 : 1), 0);
const quantity = /(?:约|超过|接近|近|不足|低于|高于|同比增长|同比下降|增长|下降|回落|减少|增加)?[+-]?\d+(?:,\d{3})*(?:\.\d+)?(?:万亿元|亿元|万元|万美元|万辆|亿吨|万吨|亿千瓦时|亿千瓦|万千瓦|个百分点|%|％|万台|亿件|万件|万家|万人|公里|平方公里|万平方米)/;
function boxes(p: Slide, i: number, count: number) {
  const result: Box[] = [],
    cover = p.kind === "cover",
    dark = cover || p.kind === "rows",
    ink = dark ? white : navy;
  function text(
    s: string,
    x: number,
    y: number,
    w: number,
    h: number,
    size: number,
    color = ink,
    bold = false,
    align: Box["align"] = "left",
  ) {
    if (!s) return;
    while (
      size > 7 &&
      s
        .split("\n")
        .reduce(
          (n, line) =>
            n + Math.max(1, Math.ceil((width(line) * size) / (w * 69))),
          0,
        ) *
        size *
        1.43 >
        h * 72
    )
      size--;
    result.push({ text: s, x, y, w, h, size, color, bold, align });
  }
  text(
    cover ? "研 序    /    行 业 研 究" : p.label,
    0.78,
    0.38,
    10.8,
    0.39,
    14,
    dark ? "DDB984" : blue,
    true,
  );
  text(
    num(i + 1) + "   /   " + num(count),
    11.3,
    0.38,
    1.24,
    0.39,
    12,
    dark ? "D1DFEB" : gray,
    false,
    "right",
  );
  const raw = lines(p.body);
  const body =
    raw.length > 4 ? [...raw.slice(0, 3), raw.slice(3).join(" ")] : raw;
  if (cover) {
    text(p.title, 0.75, 1.77, 11.9, 1.65, 49, white, true);
    text(p.body, 0.8, 3.65, 11.4, 1.6, 24, "D7E7F5");
    text(p.label, 0.8, 6.15, 11.6, 0.58, 17, "E1C18A");
  } else {
    text(p.title, 0.75, 0.96, 11.84, 1.28, 31, ink, true);
    if (p.series) {
      const s = p.series;
      text(
        s.name + "（" + s.unit + "）",
        0.8,
        2.43,
        6.45,
        0.43,
        15,
        gray,
        true,
      );
      text(
        String(s.values[s.values.length - 1]) + s.unit,
        8.05,
        2.65,
        4.52,
        0.89,
        35,
        blue,
        true,
      );
      text(body[0] || "", 8.05, 3.68, 4.5, 1.05, 17, gray);
      text(body.slice(1).join(" "), 8.05, 4.9, 4.5, 1.65, 18, navy, true);
    } else if (
      p.kind === "chapter" &&
      body.length > 0 &&
      body.every((v) => v.includes("｜"))
    ) {
      const dy = 4.32 / body.length;
      body.forEach((line, j) => {
        const [key, ...rest] = line.split("｜");
        text(key, 0.8, 2.28 + j * dy, 3.15, dy - 0.08, 21, blue, true);
        text(rest.join("｜"), 4.15, 2.28 + j * dy, 8.38, dy - 0.08, 18, navy);
      });
    } else if (p.kind === "chapter" && body.length >= 2 && body[0].length <= 95 && quantity.test(body[0])) {
      const value=body[0].match(quantity)![0];
      text(value,.8,2.62,5.28,.94,35,blue,true);
      text(body[0],.8,3.74,5.28,2.74,17,navy);
      const dy=4/(body.length-1);
      body.slice(1).forEach((v,j)=>text(v,6.65,2.44+dy*j,5.88,dy-.12,18,gray));
    } else if (p.kind === "chapter" && body.length === 3) {
      text(body[0], 0.8, 2.49, 5.27, 3.76, 23, blue, true);
      text(body[1], 6.64, 2.37, 5.84, 1.88, 17, navy);
      text(body[2], 6.64, 4.53, 5.84, 1.88, 17, gray);
    } else if (p.kind === "chapter" && body.length === 1) {
      text(body[0], 0.8, 2.56, 11.46, 3.72, 24, blue);
    } else if (p.kind === "chapter" && body.length === 2) {
      text(body[0] || "", 0.8, 2.7, 5.48, 3.35, 23, blue, true);
      text(body[1] || "", 6.88, 2.7, 5.55, 3.35, 19, navy);
    } else {
      const rows = body;
      const dy = 4.3 / Math.max(3, rows.length);
      rows.forEach((s, j) => {
        const ref = p.kind === "refs",
          n = ref ? s.match(/^\[\d+\]/)?.[0] : num(j + 1);
        text(
          n || "",
          0.8,
          2.35 + dy * j,
          0.84,
          dy - 0.07,
          ref ? 16 : 23,
          dark ? "E1BD85" : accent,
          true,
        );
        text(
          ref ? s.replace(/^\[\d+\]\s*/, "") : s,
          1.78,
          2.35 + dy * j,
          10.72,
          dy - 0.07,
          ref ? 16 : 21,
          ink,
          false,
        );
      });
    }
  }
  text(
    [p.status, p.source].filter(Boolean).join("    ·    "),
    0.8,
    6.86,
    10.6,
    0.34,
    11,
    dark ? "D1DFEB" : gray,
  );
  if (!cover)
    text(
      "研 序",
      11.2,
      6.86,
      1.3,
      0.34,
      12,
      dark ? "D1DFEB" : gray,
      true,
      "right",
    );
  return result;
}
const bg = (p: Slide) =>
  p.kind === "cover" || p.kind === "rows" ? navy : "F9FBFD";
export async function makeDeck(slides: Slide[]) {
  const { default: PptxGenJS } = await import("pptxgenjs");
  const deck = new PptxGenJS();
  deck.layout = "LAYOUT_WIDE";
  deck.title = slides[0].title;
  deck.author = "研序";
  for (const [i, item] of slides.entries()) {
    const slide = deck.addSlide();
    slide.background = { color: bg(item) };
    for (const { text, size, ...options } of boxes(item, i, slides.length)) {
      slide.addText(text, {
        ...options,
        fontFace: "Microsoft YaHei",
        fontSize: size,
        margin: 0,
        paraSpaceAfter: 0,
        paraSpaceBefore: 0,
        valign: "middle",
        fit: "shrink",
      });
    }
    const s = item.series;
    if (s)
      slide.addChart(
        deck.ChartType.bar,
        [{ name: s.name, labels: s.years, values: s.values }],
        {
          x: 0.76,
          y: 2.97,
          w: 6.6,
          h: 3.48,
          barDir: "col",
          barGrouping: "clustered",
          chartColors: s.years.map((_, j) =>
            j === s.years.length - 1 ? blue : "ABC6D8",
          ),
          showLegend: false,
          showValue: true,
          dataLabelPosition: "outEnd",
          dataLabelColor: navy,
          dataLabelFormatCode: "General",
          dataLabelFontBold: true,
          dataLabelFontSize: 15,
          catAxisLabelFontSize: 13,
          catAxisLabelColor: gray,
          catAxisLineShow: false,
          valAxisHidden: true,
          valAxisMinVal: 0,
          valAxisMaxVal: Math.max(...s.values) * 1.28,
          valGridLine: { style: "none" },
          catAxisMajorTickMark: "none",
          catAxisMinorTickMark: "none",
        },
      );
    if (item.notes) slide.addNotes(item.notes);
  }
  return deck;
}
function Preview({ p, i, count }: { p: Slide; i: number; count: number }) {
  const s = p.series;
  return (
    <div
      style={{
        containerType: "inline-size",
        width: "100%",
        maxWidth: "min(100%, 82vh)",
        margin: "0 auto",
        position: "relative",
        aspectRatio: "16 / 9",
        background: "#" + bg(p),
        overflow: "hidden",
        fontFamily: "Microsoft YaHei, sans-serif",
      }}
    >
      {boxes(p, i, count).map((o, k) => (
        <div
          key={k}
          style={{
            position: "absolute",
            left: o.x * 7.5 + "%",
            top: (o.y / 7.5) * 100 + "%",
            width: o.w * 7.5 + "%",
            height: (o.h / 7.5) * 100 + "%",
            fontSize: o.size / 9.6 + "cqw",
            fontWeight: o.bold ? 700 : 400,
            color: "#" + o.color,
            display: "flex",
            alignItems: "center",
            justifyContent: o.align === "right" ? "end" : "start",
            lineHeight: 1.32,
            whiteSpace: "pre-line",
            overflowWrap: "anywhere",
          }}
        >
          {o.text}
        </div>
      ))}
      {s && (
        <div
          style={{
            position: "absolute",
            left: "6%",
            top: "40%",
            width: "49%",
            height: "45%",
            display: "flex",
            alignItems: "end",
            justifyContent: "space-around",
            fontSize: "1.45cqw",
            color: "#" + navy,
          }}
        >
          {s.values.map((v, k) => (
            <div
              key={k}
              style={{
                textAlign: "center",
                width: 56 / s.values.length + "%",
                display: "flex",
                flexDirection: "column",
                justifyContent: "end",
                height: "100%",
                lineHeight: 1.6,
              }}
            >
              {v}
              <div
                style={{
                  height: (72 * v) / Math.max(...s.values) + "%",
                  background:
                    "#" + (k === s.values.length - 1 ? blue : "ABC6D8"),
                }}
              />
              {s.years[k]}
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
export function SlideEditor({
  initial,
  onClose,
  Btn,
  Modal,
  ErrorNote,
}: {
  initial: () => Slide[];
  onClose: () => void;
  Btn: any;
  Modal: any;
  ErrorNote: any;
}) {
  const [slides, setSlides] = useState(initial),
    [page, setPage] = useState(0),
    [busy, setBusy] = useState(false),
    [error, setError] = useState("");
  const current = slides[page];
  const edit = (v: Partial<Slide>) =>
    setSlides((a) => a.map((s, i) => (i === page ? { ...s, ...v } : s)));
  async function download() {
    setBusy(true);
    setError("");
    try {
      const deck = await makeDeck(slides);
      const name =
        slides[0].title.replace(/[<>:"/\\|?*\u0000-\u001f]/g, "-").trim() ||
        "行业研究";
      await deck.writeFile({ fileName: name + ".pptx", compression: true });
    } catch {
      setError("PPT 下载失败，请重试。");
    } finally {
      setBusy(false);
    }
  }
  return (
    <Modal title="汇报 PPT" onClose={onClose} className="report-export-modal">
      <Preview p={current} i={page} count={slides.length} />
      <div className="report-slide-edit">
        <label>
          页标题
          <input
            value={current.title}
            maxLength={Math.max(72, current.title.length)}
            onChange={(e) => edit({ title: e.target.value })}
          />
        </label>
        <label>
          正文（每行一项，可用「｜」分隔小标题与说明）
          <textarea
            value={current.body}
            rows={3}
            maxLength={Math.max(300, current.body.length)}
            onChange={(e) => edit({ body: e.target.value })}
          />
        </label>
      </div>
      <div className="report-export-actions">
        <Btn
          disabled={!page}
          aria-label="上一页"
          onClick={() => setPage(page - 1)}
        >
          <ChevronLeft size={17} />
        </Btn>
        <select
          aria-label="选择幻灯片"
          style={{
            maxWidth: "35%",
            minWidth: 0,
            padding: 6,
            color: navy,
            background: "white",
          }}
          value={page}
          onChange={(e) => setPage(Number(e.target.value))}
        >
          {slides.map((s, i) => (
            <option key={i} value={i}>
              {num(i + 1)}　{s.title}
            </option>
          ))}
        </select>
        <span>
          {page + 1} / {slides.length}
        </span>
        <Btn
          disabled={page === slides.length - 1}
          aria-label="下一页"
          onClick={() => setPage(page + 1)}
        >
          <ChevronRight size={17} />
        </Btn>
        <Btn primary disabled={busy} onClick={() => void download()}>
          <Download size={16} />
          {busy ? "正在导出" : "下载 PPTX"}
        </Btn>
      </div>
      <ErrorNote error={error} />
    </Modal>
  );
}
