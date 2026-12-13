"""Persist active execution time independently of planning and paused time."""
from datetime import datetime, timezone


def timestamp():
    return datetime.now(timezone.utc).isoformat(timespec='milliseconds')


def milliseconds(start, end):
    try:
        return max(0, int((datetime.fromisoformat(end.replace('Z', '+00:00')) -
                           datetime.fromisoformat(start.replace('Z', '+00:00'))).total_seconds() * 1000))
    except (ValueError, TypeError, AttributeError):
        return 0


def begin(record, at=None):
    at = at or timestamp()
    if 'runtime' not in record:
        prior = next((e['at'] for e in record.get('events', []) if e.get('kind') == 'confirmed'), None)
        record['runtime'] = {'started_at': prior or at, 'elapsed_ms':
                             milliseconds(prior, record.get('finished_at') or record.get('updated_at')) if prior else 0,
                             'estimated': bool(prior)}
    clock = record['runtime']
    # Repeated starts/reads must never reset an existing running segment.
    if not clock.get('running_since'):
        clock.update(running_since=at, stopped_at=None)


def stop(record, at=None):
    clock = record.get('runtime')
    if not clock or not clock.get('running_since'):
        return
    at = at or timestamp()
    clock['elapsed_ms'] += milliseconds(clock['running_since'], at)
    clock.update(running_since=None, stopped_at=at)


def snapshot(record, at=None):
    clock = record.get('runtime')
    if not clock:
        return None
    at = at or timestamp()
    running = bool(clock.get('running_since')) and record['status'] in ('queued', 'running', 'pausing')
    elapsed = clock['elapsed_ms']
    if running:
        elapsed += milliseconds(clock['running_since'], at)
    return {'elapsed_ms': elapsed, 'sampled_at': at, 'running': running,
            'estimated': clock.get('estimated', False)}
