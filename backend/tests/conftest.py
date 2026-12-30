"""Pytest fixtures providing an isolated FastAPI TestClient in deterministic stub/template mode."""

from __future__ import annotations

import importlib
import os
import sys
from pathlib import Path
from typing import Any, Iterator

import httpx
import pytest
from fastapi.testclient import TestClient

_BACKEND_ROOT = Path(__file__).resolve().parents[1]
if str(_BACKEND_ROOT) not in sys.path:
    sys.path.insert(0, str(_BACKEND_ROOT))

from tests.helpers import BACKEND_DIR, resolve_sample_xlsx_path, upload_sample_workbook

APP_IMPORT_CANDIDATES = (
    ("main", "app"),
    ("app.main", "app"),
    ("backend.main", "app"),
    ("server", "app"),
)

AI_KEY_ENV_VARS = (
    "AI_API_KEY",
    "OPENAI_API_KEY",
    "ANTHROPIC_API_KEY",
    "GEMINI_API_KEY",
    "GOOGLE_API_KEY",
)


def _load_backend_app() -> Any:
    backend_str = str(BACKEND_DIR)
    if backend_str not in sys.path:
        sys.path.insert(0, backend_str)

    errors: list[str] = []
    for mod_name, attr_name in APP_IMPORT_CANDIDATES:
        try:
            module = importlib.import_module(mod_name)
        except ModuleNotFoundError as exc:
            if exc.name in {mod_name, mod_name.split(".")[0]}:
                errors.append(f"{mod_name}: not found")
                continue
            raise
        app = getattr(module, attr_name, None)
        if app is not None:
            return app
        errors.append(f"{mod_name}: attribute '{attr_name}' not found")

    pytest.fail(
        "Missing backend FastAPI app (expected backend/main.py exposing `app`). "
        f"Tried: {', '.join(errors)}"
    )


@pytest.fixture
def sample_xlsx_path() -> Path:
    return resolve_sample_xlsx_path()


@pytest.fixture
def deterministic_env(monkeypatch: pytest.MonkeyPatch, tmp_path: Path) -> Path:
    """Force deterministic stub/template AI mode and isolate SQLite storage per test."""
    for var in AI_KEY_ENV_VARS:
        monkeypatch.delenv(var, raising=False)
    monkeypatch.setenv("AI_MODE", "stub")
    monkeypatch.setenv("USE_STUB_AI", "1")
    monkeypatch.setenv("DISABLE_REAL_AI", "1")

    db_file = tmp_path / "test_chaser.db"
    monkeypatch.setenv("DB_PATH", str(db_file))
    monkeypatch.setenv("SQLITE_PATH", str(db_file))
    monkeypatch.setenv("DATABASE_URL", f"sqlite:///{db_file}")
    return db_file


@pytest.fixture
def client(deterministic_env: Path, monkeypatch: pytest.MonkeyPatch) -> Iterator[Any]:
    """Return an HTTP client against TEST_BASE_URL or an in-process FastAPI TestClient."""
    base_url = os.environ.get("TEST_BASE_URL")
    if base_url:
        with httpx.Client(base_url=base_url, timeout=15.0) as http_client:
            yield http_client
        return

    app = _load_backend_app()
    try:
        from app import ai, store
        from app.models import AppState

        monkeypatch.setattr(ai, "MIN_INTERVAL_SECONDS", 0.0)
        monkeypatch.setattr(ai, "RETRY_DELAYS", (0.0, 0.0))
        monkeypatch.setattr(ai, "_last_call_ts", 0.0)
        monkeypatch.setattr(store, "DB_PATH", deterministic_env)
        monkeypatch.setattr(store, "_state", AppState())
    except Exception:
        pass
    with TestClient(app) as test_client:
        yield test_client


@pytest.fixture
def imported_sample(client: Any) -> tuple[Any, dict[str, Any]]:
    """Upload the Project 1 sample workbook and return (client, import_response_json)."""
    payload = upload_sample_workbook(client)
    return client, payload
