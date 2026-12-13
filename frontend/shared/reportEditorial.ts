type ReportRecord = Record<string, any>;
type CitationPart = { text: string; source_ids: string[] };

export function reportParagraphs(section: ReportRecord) {
  const fields = section.body_in_analysis ? [section.analysis] : [section.conclusion, section.analysis, section.implication];
  return Array.from(new Set<string>(fields
    .flatMap(text => typeof text === "string" ? text.trim().split(/\n\s*\n/) : [])
    .map(text => text.trim()).filter(Boolean)));
}

export function reportReferences(report: ReportRecord) {
  const passages = new Map<string, ReportRecord>(report.passages.map((p: ReportRecord) => [p.id, p]));
  const cited = new Set<string>();
  const keys: string[] = report.published_chapter_keys || [];
  const metrics = new Map<string, string>(report.metrics.map((n: ReportRecord) => [n.id, n.source_id]));
  for (const key of keys) {
    for (const id of report.sections[key]?.evidence_ids || []) {
      const sourceId = passages.get(id)?.source_id;
      if (sourceId) cited.add(sourceId);
    }
  }
  if (keys.includes("competition")) {
    for (const share of report.market_share_evidence?.outcomes || []) {
      if (share.status !== "calculated") continue;
      for (const id of share.inputs) {
        const sourceId = metrics.get(id);
        if (sourceId) cited.add(sourceId);
      }
    }
  }
  for (const item of report.evidence_quality?.cross_chapter_conflicts || []) {
    for (const id of item.metric_ids) {
      const sourceId = metrics.get(id);
      if (sourceId) cited.add(sourceId);
    }
  }
  const byId = new Map<string, ReportRecord>(report.sources.map((source: ReportRecord) => [source.id, source]));
  const sources: ReportRecord[] = report.bibliography
    ? report.bibliography.map((item: ReportRecord) => ({ ...byId.get(item.id), ...item }))
    : report.reference_order
    ? report.reference_order.map((id: string) => byId.get(id)).filter(Boolean)
    : report.sources.filter((source: ReportRecord) => cited.has(source.id));
  const index = new Map<string, number>(sources.map((source, i) => [source.id, i + 1]));
  sources.forEach((source, i) => {
    for (const id of source.aliases || []) index.set(id, i + 1);
  });
  const sourceNumbers = (ids: string[]) => [...new Set(ids
    .map(id => index.get(id)).filter((value): value is number => value !== undefined))].sort((a, b) => a - b);
  return {
    sources,
    sourceNumbers,
    numbers: (section: ReportRecord) => sourceNumbers((section.evidence_ids || [])
      .map((id: string) => passages.get(id)?.source_id)),
  };
}

export function reportCitationParagraphs(report: ReportRecord, key: string): CitationPart[][] {
  return report.body_citations?.[key] ??
    reportParagraphs(report.sections[key]).map(text => [{ text, source_ids: [] }]);
}

export function citationText(part: CitationPart, references: ReturnType<typeof reportReferences>, annotations: boolean) {
  const numbers = annotations ? references.sourceNumbers(part.source_ids) : [];
  const punctuation = numbers.length ? part.text.match(/[。！？]$/)?.[0] || "" : "";
  return { numbers, punctuation, text: punctuation ? part.text.slice(0, -1) : part.text };
}

export function referenceLabel(source: ReportRecord): string {
  if (source.reference_label) return source.reference_label;
  const date = String(source.published_at || "").split("T")[0];
  return [...new Set([referenceTitle(source), source.publisher, date].filter(Boolean))].join("，");
}

export function referenceTitle(source: ReportRecord): string {
  const title = String(source.title || "").trim();
  return title && !/^\s*(?:<|&lt;)/i.test(title) ? title : (source.publisher || source.domain || "公开资料");
}

export function reportLimits(report: ReportRecord, keys: string[], accepted: Set<string>) {
  return keys.flatMap(key => {
    const section = report.sections[key];
    const question = report.evidence_report_sections?.[key]?.question;
    const items = [...new Set<string>([
      ...(section?.status === "failed" ? [] : section?.gaps || []),
      ...(!accepted.has(key) && question ? [question] : []),
      ...(section?.scope_narrowed && section.focus ? [section.focus] : []),
    ].filter(Boolean))];
    if (!accepted.has(key) && !items.length) items.push("补充能直接支持本章主题的原始资料。");
    return items.length ? [{ key, items }] : [];
  });
}
