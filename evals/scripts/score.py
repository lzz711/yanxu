"""Recompute historical model scores from the anonymized evaluation ledger."""
import csv
import json
from pathlib import Path
from statistics import mean, median

root = Path(__file__).resolve().parents[1]
with (root / 'results/runs.csv').open(encoding='utf8', newline='') as f:
    rows = list(csv.DictReader(f))
with (root / 'datasets/tasks.csv').open(encoding='utf8', newline='') as f:
    tasks = {row['task_id'] for row in csv.DictReader(f)}
tools = json.loads((root / 'results/tools.json').read_text(encoding='utf8'))

def passed(r):
    c, f, d = (int(r[k]) for k in ('completion', 'facts', 'delivery'))
    return (r['ready'] == '1' and float(r['seconds']) <= 1800
            and r['serious_error'] == r['conflict'] == '0'
            and min(c, f, d) >= 1 and 15*c + 20*f + 15*d >= 60)

runs = {(r['task_id'], int(r['trial'])): r for r in rows}
assert len(runs) == len(rows) and {k for k, _ in runs} == tasks
assert all(n in (1,2,3) for k,n in runs)
first = [runs[k,1] for k in sorted(tasks)]
repeat = {k for k,n in runs if n > 1}
stable = sum(all(passed(runs[k,n]) for n in (1,2,3)) for k in repeat)
good = sum(map(passed, first))
cost = sum(.30*int(r['input_tokens'])+1.20*int(r['output_tokens']) for r in first)*7.2/1e6
times = [float(r['seconds']) for r in first]
print(f'自动评审 {good}/{len(first)}   三次均通过 {stable}/{len(repeat)}')
print(f'平均 {mean(times):.2f} 秒   中位数 {median(times):.2f} 秒   每份自动通过报告模型成本估算 {cost/good:.4f} 元')
print('工具用例', sum(t['passed'] for t in tools), '/', len(tools))
print('首轮自动退回', [r['task_id'] for r in first if not passed(r)])
