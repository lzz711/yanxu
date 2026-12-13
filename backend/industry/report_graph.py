"""LangGraph orchestration for report generation."""

import asyncio
from operator import or_
from typing import Annotated, TypedDict
from uuid import uuid4

from langgraph.checkpoint.sqlite.aio import AsyncSqliteSaver
from langgraph.graph import END, START, StateGraph
from langgraph.types import Send

from .completion import MAX_REPAIR_ROUNDS, unresolved_request
from .planning import chapter_keys


class ReportState(TypedDict, total=False):
    keys: list[str]
    packets: Annotated[dict, or_]
    round: int
    limit: int
    action: str


class EvidenceTask(TypedDict):
    key: str


def build_report_graph(runner, project_id, client, allow_uncertain, saver):
    store = runner.store

    def dispatch(state):
        keys = state['keys']
        if len(keys) < 2:
            return 'write'
        return [Send('evidence', {'key': key}) for key in keys]

    async def evidence(state: EvidenceTask):
        key = state['key']
        # Each worker reads a frozen snapshot and returns only its own result.
        snapshot = store.get(project_id)
        packet = await asyncio.to_thread(runner.evidence_packet, snapshot, key)
        return {'packets': {key: packet}}

    def ordered_packets(state):
        return {key: state['packets'][key] for key in state['keys']} if state.get('packets') else None

    async def write(state):
        packets = ordered_packets(state)
        if packets:
            for key, packet in packets.items():
                store.event(project_id, packet['researcher'], 'sources',
                            f"已整理 {len(packet['passages'])} 段候选原文，交给写作 Agent。", chapter=key)
            await runner.write_compact_manuscript(project_id, client, allow_uncertain, packets)
        return {}

    async def fill(state):
        await runner.fill_unwritten_sections(project_id, client, allow_uncertain,
                                             state['keys'], ordered_packets(state))
        return {}

    async def review(state):
        await runner.checkpoint(project_id)
        await runner.review(project_id, client, allow_uncertain)
        current = store.get(project_id)
        limit = 1 if current.get('manuscript_snapshot') else MAX_REPAIR_ROUNDS
        if current['completion_control']['limit'] != limit:
            current['completion_control']['limit'] = limit
            store.save(current)
        return {'limit': limit}

    async def finalize(state):
        await runner.finalize_attachment(project_id, client, allow_uncertain, ordered_packets(state))
        return {}

    async def merge_review(state):
        await runner.terminal_review(project_id, client, allow_uncertain, state['keys'], ordered_packets(state))
        return {}

    async def repair(state):
        number = state['round'] + 1
        await runner.checkpoint(project_id)
        result, updated = await runner.repair_round(project_id, client, allow_uncertain,
                                                   state['keys'], ordered_packets(state), number, state['limit'])
        action = 'review' if result else ('repair' if result is None else END)
        return {'round': number, 'action': action, 'packets': updated or {}}

    def after_review(state):
        if state['round'] >= state['limit'] or unresolved_request(store.get(project_id)):
            return END
        return 'repair'

    graph = StateGraph(ReportState)
    graph.add_node('evidence', evidence)
    graph.add_node('write', write)
    graph.add_node('fill', fill)
    graph.add_node('finalize', finalize)
    graph.add_node('merge_review', merge_review)
    graph.add_node('review', review)
    graph.add_node('repair', repair)
    graph.add_conditional_edges(START, dispatch, ['evidence', 'write'])
    graph.add_edge('evidence', 'write')
    graph.add_conditional_edges('write', lambda state: 'finalize' if (
        runner.settings.industry_final_editor and state.get('packets') and store.get(project_id).get('manuscript_snapshot'))
        else 'fill', ['finalize', 'fill'])
    graph.add_edge('finalize', END)
    graph.add_conditional_edges('fill', lambda _: 'merge_review' if runner.settings.industry_merged_review
                                else 'review', ['merge_review', 'review'])
    graph.add_edge('merge_review', END)
    graph.add_conditional_edges('review', after_review, ['repair', END])
    graph.add_conditional_edges('repair', lambda state: state['action'], ['review', 'repair', END])
    return graph.compile(checkpointer=saver)


async def run_report_graph(runner, project_id, client, allow_uncertain, last_round):
    project = runner.store.get(project_id)
    checkpoint_dir = runner.store.path.with_suffix('.langgraph')
    checkpoint_dir.mkdir(exist_ok=True)
    cache_path = checkpoint_dir / project_id
    async with AsyncSqliteSaver.from_conn_string(str(cache_path)) as saver:
        graph = build_report_graph(runner, project_id, client, allow_uncertain, saver)
        ticket = project.get('langgraph_workflow', {})
        config = {'configurable': {'thread_id': ticket.get('id', '')}, 'max_concurrency': 4}
        if ticket.get('id') and ticket.get('source_sha256') == project['source_sha256']:
            checkpoint = await graph.aget_state(config)
            if checkpoint.next:
                await graph.ainvoke(None, config, durability='sync')
                return
        config['configurable']['thread_id'] = uuid4().hex
        project['langgraph_workflow'] = {'id': config['configurable']['thread_id'],
                                        'source_sha256': project['source_sha256']}
        runner.store.save(project)
        limit = 1 if project.get('manuscript_snapshot') else MAX_REPAIR_ROUNDS
        await graph.ainvoke({'keys': chapter_keys(project['brief']), 'limit':limit,
                             'round': limit if last_round else 0}, config, durability='sync')
