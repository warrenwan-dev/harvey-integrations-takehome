"""Health check handler."""

from __future__ import annotations

from datetime import datetime, timezone

from flask import jsonify
from sqlalchemy import text

from db import database_enabled, db


def _database_status() -> str:
    if not database_enabled():
        return "disabled"
    try:
        db.session.execute(text("SELECT 1"))
        return "ok"
    except Exception:
        db.session.rollback()
        return "error"


def health():
    database = _database_status()
    return jsonify(
        status="ok" if database != "error" else "degraded",
        service="flask-asyncio",
        database=database,
        time=datetime.now(timezone.utc).isoformat(),
    )
