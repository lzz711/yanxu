"""Research delivery metrics with explicit cohorts and unavailable measurements."""
from collections import Counter
from math import ceil
from statistics import median
from .timing import milliseconds


def model_receipts(record):
    """Include returned model usage from every attempt, including rejected drafts."""
    return [attempt['usage'] for node in record.get('nodes', {}).values()
            for attempt in [*node.get('history', []), node] if attempt.get('usage')]


def observe_start(record, request_id, at):
    if record['brief']['mode'] == 'ai' and record['status'] == 'ready':
        record.setdefault('first_delivery', {'request_id': request_id, 'started_at': at})


def observe_finish(record, view, at):
    first = record.get('first_delivery')
    if first is not None and 'finished_at' not in first:
        first.update(finished_at=at, report_ready=view['report_ready'], outcome=record['status'],
                     wall_seconds=milliseconds(first['started_at'],at) / 1000,
                     model_usage=model_receipts(record),
                     public_search=bool(record['brief'].get('collect_public')))


def fraction(count, total):
    return {'count': count, 'total': total, 'rate': count / total if total else None}


def dashboard(records, publish):
    ai = [r for r in records if r['brief']['mode'] == 'ai']
    terminal = {'completed', 'needs_attention', 'failed', 'interrupted'}
    finished = [(r, publish(r)) for r in ai if r['status'] in terminal]
    first = [r['first_delivery'] for r in ai if 'finished_at' in r.get('first_delivery', {})]
    states, chapters = Counter(), Counter()
    timed = []
    cross_chapter_compared, cross_chapter_flagged = 0, 0
    for r, view in finished:
        states[view['report_state']] += 1
        chapters.update(view['report_completion'])
        if view['report_completion']['accepted'] >= 2:
            cross_chapter_compared += 1
            cross_chapter_flagged += bool(view.get('evidence_quality', {}).get('cross_chapter_conflicts'))
        elapsed = r.get('runtime') or {}
        if elapsed.get('estimated') is False and elapsed.get('stopped_at') and elapsed.get('elapsed_ms', 0) > 0:
            timed.append(elapsed['elapsed_ms'])
    timed.sort()
    wall = sorted(r['wall_seconds'] for r in first if 'wall_seconds' in r)
    return {
        'cohort': {'finished': len(finished), 'first_attempt_finished': len(first),
                   'first_attempt_open': sum('first_delivery' in r and 'finished_at' not in r['first_delivery'] for r in ai),
                   'industries': len({r['brief']['industry'] for r, _ in finished})},
        'north_star': {'key': 'usable_report_within_deadline', 'measured': False},
        'diagnostics': {
            'first_attempt_ready': fraction(sum(r['report_ready'] for r in first), len(first)),
            'report_ready': fraction(states['ready'], len(finished)),
            'chapter_accepted': fraction(chapters['accepted'], chapters['total']),
            'shortened_chapters_accepted': chapters['shortened_accepted'],
            'cross_chapter_conflict': fraction(cross_chapter_flagged, cross_chapter_compared),
            'report_states': dict(states),
            'chapter_status': {key: chapters[key] for key in ('failed', 'pending', 'insufficient', 'challenged')},
            'active_seconds': {'sample_size': len(timed), 'p50': round(median(timed) / 1000, 2) if timed else None,
                               'p90': round(timed[ceil(len(timed) * .9) - 1] / 1000, 2) if timed else None},
            'first_attempt_wall_seconds': {'sample_size': len(wall), 'p50': round(median(wall), 2) if wall else None,
                                           'p90': round(wall[ceil(len(wall) * .9) - 1], 2) if wall else None},
        },
        'guardrails': {'serious_fact_errors_measured': False, 'cost_per_usable_report_measured': False},
    }
