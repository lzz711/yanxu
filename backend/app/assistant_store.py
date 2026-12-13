"""持久化助手会话；每条消息冻结当时的资料范围及引用。"""
from __future__ import annotations

import json
import sqlite3
import uuid
from contextlib import contextmanager
from datetime import datetime
from pathlib import Path
from typing import Any


class AssistantStore:
    def __init__(self, path: Path):
        self.path = path
        with self.connect() as conn:
            conn.executescript("""
            CREATE TABLE IF NOT EXISTS assistant_sessions (
                id TEXT PRIMARY KEY, title TEXT NOT NULL,
                run_ids TEXT NOT NULL DEFAULT '[]',
                created_at TEXT NOT NULL, updated_at TEXT NOT NULL
            );
            CREATE TABLE IF NOT EXISTS assistant_messages (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                session_id TEXT NOT NULL REFERENCES assistant_sessions(id) ON DELETE CASCADE,
                role TEXT NOT NULL, content TEXT NOT NULL,
                metadata TEXT NOT NULL, created_at TEXT NOT NULL
            );
            CREATE INDEX IF NOT EXISTS idx_assistant_messages ON assistant_messages(session_id,id);
            """)

    @contextmanager
    def connect(self):
        conn = sqlite3.connect(self.path, timeout=30)
        conn.row_factory = sqlite3.Row
        conn.execute("PRAGMA foreign_keys=ON")
        conn.execute("PRAGMA journal_mode=WAL")
        try:
            with conn:
                yield conn
        finally:
            conn.close()

    def create(self) -> dict[str, Any]:
        sid, now = uuid.uuid4().hex, datetime.now().isoformat(timespec="microseconds")
        with self.connect() as conn:
            conn.execute("INSERT INTO assistant_sessions VALUES (?,?,?, ?,?)",
                         (sid, "新对话", "[]", now, now))
        return self.get(sid)

    def list(self) -> list[dict[str, Any]]:
        with self.connect() as conn:
            rows = conn.execute("SELECT s.*, (SELECT COUNT(*) FROM assistant_messages m WHERE m.session_id=s.id) AS message_count FROM assistant_sessions s ORDER BY updated_at DESC").fetchall()
        return [self.session(row) for row in rows]

    @staticmethod
    def session(row) -> dict[str, Any]:
        result = dict(row)
        result["run_ids"] = json.loads(result["run_ids"])
        return result

    def get(self, sid: str) -> dict[str, Any] | None:
        with self.connect() as conn:
            row = conn.execute("SELECT * FROM assistant_sessions WHERE id=?", (sid,)).fetchone()
            if row is None:
                return None
            messages = conn.execute("SELECT * FROM assistant_messages WHERE session_id=? ORDER BY id", (sid,)).fetchall()
        result = self.session(row)
        result["messages"] = [{**dict(item), "metadata": json.loads(item["metadata"])} for item in messages]
        return result

    def set_reports(self, sid: str, ids: list[str]) -> None:
        with self.connect() as conn:
            conn.execute("UPDATE assistant_sessions SET run_ids=?, updated_at=? WHERE id=?",
                         (json.dumps(ids), datetime.now().isoformat(timespec="microseconds"), sid))

    def append_turn(self, sid: str, question: str, response: dict, reports: list[dict], web: bool) -> None:
        now = datetime.now().isoformat(timespec="microseconds")
        # 成对提交，失败不会留下缺半截的会话。引用原文保存在消息中，不随选材变化。
        metadata = {**response, "reports": reports, "web_requested": web}
        metadata.pop("answer", None)
        with self.connect() as conn:
            conn.execute("INSERT INTO assistant_messages(session_id,role,content,metadata,created_at) VALUES (?,?,?,?,?)",
                         (sid, "user", question, json.dumps({"reports": reports, "web_requested": web}, ensure_ascii=False), now))
            conn.execute("INSERT INTO assistant_messages(session_id,role,content,metadata,created_at) VALUES (?,?,?,?,?)",
                         (sid, "assistant", response["answer"], json.dumps(metadata, ensure_ascii=False), now))
            conn.execute("UPDATE assistant_sessions SET title=CASE WHEN title='新对话' THEN ? ELSE title END,updated_at=? WHERE id=?",
                         (question.replace("\n", " ")[:32], now, sid))

    def delete(self, sid: str) -> None:
        with self.connect() as conn:
            conn.execute("DELETE FROM assistant_sessions WHERE id=?", (sid,))
