"""Single-user state, kept in memory and snapshotted to SQLite so a restart keeps your work."""
from __future__ import annotations

import os
import sqlite3
import threading
from pathlib import Path

from pydantic import ValidationError

from .models import AppState

DB_PATH = Path(os.getenv("DB_PATH", Path(__file__).resolve().parent.parent / "chaser.sqlite3"))
lock = threading.RLock()
_state = AppState()


def get() -> AppState:
    return _state


def _conn() -> sqlite3.Connection:
    c = sqlite3.connect(DB_PATH)
    c.execute("CREATE TABLE IF NOT EXISTS snapshot (id INTEGER PRIMARY KEY CHECK (id = 1), json TEXT NOT NULL)")
    return c


def save() -> None:
    with _conn() as c:
        c.execute("INSERT OR REPLACE INTO snapshot (id, json) VALUES (1, ?)", (_state.model_dump_json(),))


def load() -> None:
    global _state
    if not DB_PATH.exists():
        return
    with _conn() as c:
        row = c.execute("SELECT json FROM snapshot WHERE id = 1").fetchone()
    if row:
        try:
            _state = AppState.model_validate_json(row[0])
        except ValidationError:
            _state = AppState()


def replace(state: AppState) -> None:
    global _state
    _state = state
    save()
