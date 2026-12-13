"""Score frozen, paired report evaluations without calling a model."""
from math import isfinite
from statistics import median


DIMENSIONS = ('task', 'numeric', 'citations', 'reasoning', 'usability')
ARMS = ('manual', 'assistant')
RAG_ARM = 'simple_rag'


def passed(scores, serious_error):
    if set(scores) != set(DIMENSIONS) or any(type(x) is not int or x not in (0, 1, 2) for x in scores.values()):
        raise ValueError('每个评分维度须为 0、1 或 2')
    if type(serious_error) is not bool:
        raise ValueError('必须登记严重事实错误判定')
    return not serious_error and sum(scores.values()) >= 8 and all(
        scores[key] >= 1 for key in ('numeric', 'citations', 'reasoning')
    )


def nonnegative(value, name):
    if type(value) not in (int, float) or not isfinite(value) or value < 0:
        raise ValueError(f'{name}必须为非负有限数值')
    return value


def summarize_benchmark(tasks, deadline_seconds):
    """Require both arms for each frozen task. Failed and timed-out runs count."""
    if not tasks or not nonnegative(deadline_seconds, '时限'):
        raise ValueError('需要评测任务和正数时限')
    has_rag = [RAG_ARM in task for task in tasks]
    if any(has_rag) and not all(has_rag):
        raise ValueError('简单 RAG 对照必须覆盖本批全部任务')
    arms = (*ARMS, RAG_ARM) if all(has_rag) else ARMS
    baselines = ('manual', RAG_ARM) if all(has_rag) else ('manual',)
    seen = set()
    matched = {baseline: {arm: [] for arm in (baseline, 'assistant')} for baseline in baselines}
    totals = {arm: {'ready': 0, 'audited': 0, 'serious_errors': 0, 'cost': 0.0}
              for arm in arms}
    claim_totals = {arm: {'supported': 0, 'total': 0, 'reports': 0} for arm in arms}
    agreements, judge_errors, judge_caught = [], 0, 0
    paired = {baseline: {'assistant_only': 0, baseline+'_only': 0, 'both': 0, 'neither': 0}
              for baseline in baselines}
    for task in tasks:
        task_id = task['id']
        if not task_id or task_id in seen:
            raise ValueError('评测任务编号须非空且不重复')
        seen.add(task_id)
        ready, times = {}, {}
        for arm in arms:
            run = task[arm]
            totals[arm]['cost'] += nonnegative(run['cost_cny'], '成本')
            times[arm] = nonnegative(run['elapsed_seconds'], '耗时')
            if run['status'] not in ('produced', 'partial', 'failed', 'timeout'):
                raise ValueError('待执行任务不能计入已测数据')
            ready[arm] = False
            if run['status'] in ('failed', 'timeout'):
                continue
            # The adjudicated human rubric remains the reference for publication metrics.
            human = passed(run['human_scores'], run['serious_error'])
            totals[arm]['audited'] += 1
            totals[arm]['serious_errors'] += run['serious_error']
            claims = run.get('claim_checks', [])
            claim_ids = set()
            for claim in claims:
                claim_id = claim.get('id')
                if not isinstance(claim_id, str) or not claim_id.strip() or claim_id in claim_ids:
                    raise ValueError('同一报告内的关键结论编号须非空且不重复')
                if type(claim.get('supported')) is not bool:
                    raise ValueError('每项关键结论需要人工裁定是否获得引用支持')
                claim_ids.add(claim_id)
                claim_totals[arm]['supported'] += claim['supported']
            if claims:
                claim_totals[arm]['total'] += len(claims)
                claim_totals[arm]['reports'] += 1
            ready[arm] = run['status'] == 'produced' and human and times[arm] <= deadline_seconds
            totals[arm]['ready'] += ready[arm]
            if 'judge' in run:
                judge = run['judge']
                prediction = passed(judge['scores'], judge['serious_error'])
                agreements.append(prediction == human)
                judge_errors += run['serious_error']
                judge_caught += run['serious_error'] and judge['serious_error']
        for baseline in baselines:
            if ready['assistant'] and ready[baseline]:
                paired[baseline]['both'] += 1
                for arm in (baseline, 'assistant'):
                    matched[baseline][arm].append(times[arm])
            elif ready['assistant']:
                paired[baseline]['assistant_only'] += 1
            elif ready[baseline]:
                paired[baseline][baseline+'_only'] += 1
            else:
                paired[baseline]['neither'] += 1

    for arm, result in totals.items():
        result['ready_rate'] = result['ready'] / len(tasks)
        result['serious_error_rate'] = result['serious_errors'] / result['audited'] if result['audited'] else None
        result['cost_per_ready_cny'] = round(result['cost'] / result['ready'], 2) if result['ready'] else None
        cohort = matched['manual'][arm] if arm in ARMS else matched[RAG_ARM][arm]
        result['matched_ready_p50_seconds'] = median(cohort) if cohort else None
        claims = claim_totals[arm]
        if claims['total']:
            result['key_claim_support'] = {**claims, 'rate': claims['supported'] / claims['total']}
    manual, assistant = (totals[arm] for arm in ARMS)
    comparison = {'ready_gain_pp': round(100 * (assistant['ready_rate'] - manual['ready_rate']), 2)}
    for field, metric in (('matched_ready_p50_seconds', 'matched_time_saved_pct'),
                          ('cost_per_ready_cny', 'cost_per_ready_saved_pct')):
        baseline, observed = manual[field], assistant[field]
        comparison[metric] = round(100 * (baseline - observed) / baseline, 2) if baseline and observed is not None else None
    payload = {'schema_version': 1, 'task_count': len(tasks), 'deadline_seconds': deadline_seconds,
            'paired_outcomes': paired['manual'],
            'arms': totals, 'comparison': comparison,
            'judge_calibration': {'sample_size': len(agreements), 'agreements': sum(agreements),
                                                   'serious_errors': judge_errors, 'serious_errors_caught': judge_caught}}
    if RAG_ARM in totals:
        payload['simple_rag_comparison'] = {
            'paired_outcomes': paired[RAG_ARM],
            'ready_gain_pp': round(100 * (assistant['ready_rate'] - totals[RAG_ARM]['ready_rate']), 2),
            'matched_ready_p50_seconds': {
                arm: median(values) if values else None for arm, values in matched[RAG_ARM].items()
            },
        }
    return payload
