import { useEffect, useState } from "react";
import { api, Btn, ErrorNote } from "./shared";
import "./research-quality.css";

type Ratio = { count: number; total: number; rate: number | null };
type BenchmarkArm = {
  ready: number; ready_rate: number; audited: number; serious_errors: number;
  serious_error_rate: number | null; cost_per_ready_cny: number | null; matched_ready_p50_seconds: number | null;
  key_claim_support?: { supported: number; total: number; reports: number; rate: number };
};
type Quality = {
  cohort: { finished: number; first_attempt_finished: number; first_attempt_open: number; industries: number };
  diagnostics: {
    first_attempt_ready: Ratio;
    report_ready: Ratio;
    chapter_accepted: Ratio;
    shortened_chapters_accepted: number;
    cross_chapter_conflict?: Ratio;
    chapter_status: Record<string, number>;
    active_seconds: { sample_size: number; p50: number | null; p90: number | null };
    first_attempt_wall_seconds?: { sample_size: number; p50: number | null; p90: number | null };
  };
  benchmark?: {
    task_count: number; deadline_seconds: number; paired_outcomes: { both: number };
    arms: { manual: BenchmarkArm; assistant: BenchmarkArm; simple_rag?: BenchmarkArm };
    simple_rag_comparison?: { ready_gain_pp: number };
    judge_calibration: { sample_size: number; agreements: number; serious_errors: number; serious_errors_caught: number };
  };
};

function Metric({ name, value, detail }: { name: string; value: string; detail: string }) {
  return <div className="quality-metric">
    <dt>{name}</dt>
    <dd>{value}</dd>
    <p>{detail}</p>
  </div>;
}

function ratioValue(ratio: Ratio) {
  return ratio.rate === null ? "待积累" : percent(ratio.rate);
}

const percent = (rate: number) => (rate * 100).toFixed(1) + "%";

export function ResearchQuality() {
  const [data, setData] = useState<Quality>();
  const [error, setError] = useState("");
  const [version, setVersion] = useState(0);
  useEffect(() => {
    let current = true;
    api("/research-quality").then((result) => current && setData(result))
      .catch(() => current && setError("暂时无法读取研究质量数据。"));
    return () => { current = false; };
  }, [version]);
  const d = data?.diagnostics;
  const benchmark = data?.benchmark;
  const result = benchmark?.arms.assistant;
  const baseline = benchmark?.arms.manual;
  return (
    <div className="research-quality">
      <header className="quality-heading">
        <div><h1>研究质量</h1><p>{data
          ? `最近 80 条研究记录中的 ${data.cohort.finished} 个已结束 AI 任务，覆盖 ${data.cohort.industries} 个行业。`
          : "查看报告交付和质量指标。"}</p></div>
        <Btn onClick={() => { setError(""); setVersion(version + 1); }}>刷新</Btn>
      </header>
      <ErrorNote error={error} />
      {!data && !error && <p role="status">正在读取指标…</p>}
      {d && <>
        <section>
          <h2>北极星指标</h2>
          <dl className="quality-grid">
            <Metric name="限时可用报告率" value={result ? percent(result.ready_rate) : "待盲评"}
              detail={result && benchmark && baseline
                ? `离线盲评 ${result.ready}/${benchmark.task_count} 项，人工初研 ${baseline.ready}/${benchmark.task_count} 项，时限 ${benchmark.deadline_seconds} 秒。`
                : "在约定时限内通过人工评审的报告数 ÷ 所有受测任务数。"} />
            {benchmark?.arms.simple_rag && benchmark.simple_rag_comparison &&
              <Metric name="相对简单 RAG 的通过率差" value={`${benchmark.simple_rag_comparison.ready_gain_pp} 个百分点`}
                detail={`同一批 ${benchmark.task_count} 项任务，简单 RAG 通过 ${benchmark.arms.simple_rag.ready} 项。`} />}
            {benchmark && result?.matched_ready_p50_seconds != null && baseline?.matched_ready_p50_seconds != null &&
              <Metric name="可用稿耗时中位数" value={`${result.matched_ready_p50_seconds} 秒`}
                detail={`双方均限时通过的 ${benchmark.paired_outcomes.both} 项，人工初研 ${baseline.matched_ready_p50_seconds} 秒。`} />}
          </dl>
        </section>
        <section>
          <h2>流程诊断</h2>
          <dl className="quality-grid">
            <Metric name="完整报告就绪率" value={ratioValue(d.report_ready)}
              detail={`${d.report_ready.count}/${d.report_ready.total} 个已结束任务符合系统发布条件，含恢复后完成的任务。`} />
            <Metric name="首次执行就绪率" value={ratioValue(d.first_attempt_ready)}
              detail={d.first_attempt_ready.total ? `${d.first_attempt_ready.count}/${d.first_attempt_ready.total} 次初次执行，含自动返修。` : "从开启记录后的新任务开始统计。"} />
            <Metric name="章节采纳率" value={ratioValue(d.chapter_accepted)}
              detail={`${d.chapter_accepted.count}/${d.chapter_accepted.total} 章。失败 ${d.chapter_status.failed}，未产出 ${d.chapter_status.pending}，缺证 ${d.chapter_status.insufficient}，待复核 ${d.chapter_status.challenged}。` +
                (d.shortened_chapters_accepted ? `其中 ${d.shortened_chapters_accepted} 章通过核心问题复核后精简交付。` : "")} />
            {d.first_attempt_wall_seconds && <Metric name="首轮系统耗时"
              value={d.first_attempt_wall_seconds.p50 == null ? "待积累" : `P50 ${d.first_attempt_wall_seconds.p50} 秒`}
              detail={d.first_attempt_wall_seconds.p90 == null ? "从确认启动到首轮结束。"
                : `P90 ${d.first_attempt_wall_seconds.p90} 秒 · ${d.first_attempt_wall_seconds.sample_size} 项，含搜证和返修。`} />}
            <Metric name="系统活跃运行时间" value={d.active_seconds.p50 === null ? "待积累" : `P50 ${d.active_seconds.p50} 秒`}
              detail={d.active_seconds.p90 === null ? "等待实际计时记录。" : `P90 ${d.active_seconds.p90} 秒 · ${d.active_seconds.sample_size} 个实际计时任务。`} />
          </dl>
        </section>
        <section>
          <h2>质量与成本护栏</h2>
          <dl className="quality-grid">
            {result?.key_claim_support &&
              <Metric name="关键结论引用支持率" value={percent(result.key_claim_support.rate)}
                detail={`${result.key_claim_support.reports} 份报告中，${result.key_claim_support.supported}/${result.key_claim_support.total} 项关键结论通过人工核对。`} />}
            <Metric name="严重事实错误率" value={result?.serious_error_rate == null ? "待抽检" : percent(result.serious_error_rate)}
              detail={result?.audited ? `人工复核发现 ${result.serious_errors}/${result.audited} 份有严重事实错误。` : "按人工抽检发现重大事实错误的报告数计算。"} />
            {d.cross_chapter_conflict && <Metric name="跨章数字冲突" value={`${d.cross_chapter_conflict.count} 份`}
              detail={`${d.cross_chapter_conflict.total} 份已结束研究有至少两章获采纳，可进入跨章扫描。`} />}
            <Metric name="单份可用报告成本" value={result?.cost_per_ready_cny == null ? "待实测" : `¥${result.cost_per_ready_cny}`}
              detail={baseline?.cost_per_ready_cny == null ? "将模型、搜索与人工核查成本按通过评审的报告数分摊。" : `含失败任务支出，人工初研 ¥${baseline.cost_per_ready_cny}。`} />
            {!!benchmark?.judge_calibration.sample_size &&
              <Metric name="模型评审与人工一致率" value={percent(benchmark.judge_calibration.agreements / benchmark.judge_calibration.sample_size)}
                detail={`通过判定一致 ${benchmark.judge_calibration.agreements}/${benchmark.judge_calibration.sample_size} 项。`} />}
          </dl>
        </section>
      </>}
    </div>
  );
}
