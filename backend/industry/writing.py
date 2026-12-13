"""Writing budgets are soft targets for AI prose, not quotas for evidence."""
import re

PRESETS = {'brief': 1500, 'standard': 3000, 'detailed': 6000}
LABELS = {'brief': '精简', 'standard': '标准', 'detailed': '详细', 'custom': '自定义'}
MIN_WORDS, MAX_WORDS = 1000, 30000
MIN_CHAPTER_WORDS, MAX_CHAPTER_WORDS = 100, 30000


def base_target(brief):
    return brief.get('report_words', 3000) if brief.get('report_length') == 'custom' else PRESETS.get(brief.get('report_length'), 3000)


def budgets(brief, keys):
    target = base_target(brief)
    overrides = brief.get('chapter_words', {})
    return {key: overrides.get(key, target // len(keys) + (i < target % len(keys))) for i, key in enumerate(keys)} if keys else {}


def target_words(brief):
    keys = list(brief.get('chapters', [])) + ['custom_' + str(i + 1) for i in range(len(brief.get('custom_sections', [])))]
    return sum(budgets(brief, keys).values()) if keys else base_target(brief)


def chunks(words):
    # Keep ordinary chapters as a single call. Longer chapters use bounded,
    # separately saved responses, rather than one oversized model request.
    count = (words + 2399) // 2400 if words > 3000 else 1
    return [words // count + (i < words % count) for i in range(count)]


def merge(parts):
    result = {field: '\n\n'.join(dict.fromkeys(p[field].strip() for p in parts))
              for field in ('conclusion', 'analysis', 'implication')}
    result.update(status='insufficient' if any(p['status'] == 'insufficient' for p in parts) else 'analyzed',
                  gaps=list(dict.fromkeys(g for p in parts for g in p.get('gaps', []))),
                  evidence_ids=list(dict.fromkeys(e for p in parts for e in p['evidence_ids'])))
    return result


def instruction(words):
    return f'''本章正文目标约{words}字，只统计conclusion、analysis、implication，不含引用与gaps。
将篇幅用在analysis，按本章问题安排叙述、数据比较和解释。conclusion只提炼发现，implication留空。
这是软目标，资料有限时可少写；不得增加无来源事实、重复段落、堆砌边界声明来凑字，也不保证恰好达到目标字数。'''


def max_tokens(words):
    return min(8192, max(1800, int(words * 2.3) + 900))


def word_count(text):
    # Chinese UI convention: non-whitespace visible characters, including
    # punctuation. Citation IDs and the source appendix are not report prose.
    return len(re.sub(r'\s+', '', text))
