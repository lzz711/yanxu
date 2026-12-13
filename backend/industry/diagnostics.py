"""Safe, actionable failure reasons; never publish rejected model prose."""

MESSAGES = {
    '简报段落均未通过原文核验': ('number_binding', '简报未留下通过数字与引用核验的正文。'),
    '章节没有引用本次检索到的原文': ('citation', '本章引用未对应本轮检索原文，草稿未采用。'),
    '数值没有登记来源': ('number_binding', '本章使用了未登记的数值引用，草稿未采用。'),
    '数字与本段引用来源不一致': ('number_binding', '本章数字与所引原文来源不一致，草稿未采用。'),
    '出现未绑定指标的数字或非法标记': ('number_binding', '本章含未绑定来源的数字或无效引用标记，草稿未采用。'),
    '分析段落缺失或过长': ('format', '本章分析段落缺失或过长，未通过正文结构检查。'),
    '正文含转折、自我否定或兜底句式': ('editorial', '正文含转折、自我否定或兜底句式。改写为可核查的判断和论证，待核查事项移入清单。'),
    '章节结构不正确': ('format', '本章返回格式不符合要求，未通过正文结构检查。'),
    '章节状态不正确': ('format', '本章返回状态不符合要求，草稿未采用。'),
    '待补事项格式不正确': ('format', '本章资料补充清单格式不符合要求，草稿未采用。'),
    '本次模型输出被截断，未作为成稿采用': ('truncated', '本章回复被截断，未形成完整草稿。'),
}


def failure(exc=None, node=None):
    node = node or {}
    if str(exc) in MESSAGES:
        code, reason = MESSAGES[str(exc)]
    elif node.get('status') == 'uncertain':
        code, reason = 'request_unconfirmed', '本章请求结果尚未确认，可能与连接或服务异常有关；恢复前需确认请求状态。'
    else:
        code, reason = 'unconfirmed', '本章未完成或未通过检查，已保存来源与执行记录。'
    result = {'code': code, 'reason': reason}
    if getattr(exc, 'details', None): result['details'] = exc.details
    return result
