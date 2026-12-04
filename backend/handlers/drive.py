"""Google Picker access and Drive import jobs."""

from __future__ import annotations

from datetime import datetime, timezone
from typing import Optional

from flask import current_app, jsonify, request, session

from config import GOOGLE_API_KEY, GOOGLE_APP_ID, drive_picker_configured
from db import database_enabled, db
from drive import DriveApiError, access_token_for_user, is_drive_file_id
from jobs.drive_imports import safe_document_name
from models.documents import KIND_DIRECTORY, Document
from models.drive_imports import (
    RECENT_LIMIT,
    STATUS_FAILED,
    STATUS_QUEUED,
    DriveImport,
)
from models.oauth_connections import PROVIDER_GOOGLE, OAuthConnection
from queueing import get_queue

_JOB_PATH = "jobs.drive_imports.import_drive_item"
_JOB_TIMEOUT_SECONDS = 30 * 60
_MAX_SELECTIONS = 50


def _utcnow() -> datetime:
    return datetime.now(timezone.utc)


def _session_user_id() -> Optional[int]:
    user = session.get("user")
    if not isinstance(user, dict):
        return None
    user_id = user.get("id")
    if isinstance(user_id, bool) or not isinstance(user_id, int) or user_id < 1:
        return None
    return user_id


def _require_user():
    user_id = _session_user_id()
    if user_id is None:
        return None, _respond({"error": "Sign in required."}, 401)
    if not database_enabled():
        return None, _respond({"error": "Database is not configured."}, 503)
    return user_id, None


def _parse_parent_id(value):
    if value is None or value == "":
        return None, None
    if isinstance(value, bool) or isinstance(value, float):
        return None, _respond({"error": "parent_id must be an integer."}, 400)
    if isinstance(value, int):
        parent_id = value
    elif isinstance(value, str) and value.isdigit():
        parent_id = int(value)
    else:
        return None, _respond({"error": "parent_id must be an integer."}, 400)
    if parent_id < 1:
        return None, _respond({"error": "parent_id must be an integer."}, 400)
    return parent_id, None


def _respond(payload: dict, status: int = 200):
    response = jsonify(payload)
    response.status_code = status
    response.headers["Cache-Control"] = "no-store"
    return response


def picker_config():
    user_id, error = _require_user()
    if error:
        return error
    if not drive_picker_configured():
        return _respond({"error": "Google Picker is not configured."}, 503)
    connection = OAuthConnection.for_user(user_id=user_id, provider=PROVIDER_GOOGLE)
    if connection is None or not connection.grants_drive():
        return _respond({"error": "Connect Google Drive and try again."}, 409)
    try:
        access_token = access_token_for_user(user_id)
    except DriveApiError as exc:
        return _respond({"error": exc.message}, exc.http_status)
    return _respond(
        {
            "accessToken": access_token,
            "apiKey": GOOGLE_API_KEY,
            "appId": GOOGLE_APP_ID,
        }
    )


def list_imports():
    user_id, error = _require_user()
    if error:
        return error
    rows = DriveImport.list_recent(user_id=user_id, limit=RECENT_LIMIT)
    return _respond({"imports": [row.to_public_dict() for row in rows]})


def create_imports():
    user_id, error = _require_user()
    if error:
        return error
    connection = OAuthConnection.for_user(user_id=user_id, provider=PROVIDER_GOOGLE)
    if connection is None or not connection.grants_drive():
        return _respond({"error": "Connect Google Drive and try again."}, 409)
    payload = request.get_json(silent=True)
    if not isinstance(payload, dict):
        return _respond({"error": "Expected a JSON object."}, 400)
    parent_id, error = _parse_parent_id(payload.get("parent_id"))
    if error:
        return error
    if parent_id is not None:
        parent = Document.get_live(document_id=parent_id, created_by=user_id)
        if parent is None or parent.kind != KIND_DIRECTORY:
            return _respond({"error": "Document not found."}, 404)
    files = payload.get("files")
    if not isinstance(files, list) or not files:
        return _respond({"error": "Choose a file or folder."}, 400)
    if len(files) > _MAX_SELECTIONS:
        return _respond(
            {"error": "Choose 50 files or folders at a time."},
            400,
        )

    seen: set[str] = set()
    selected: list[dict] = []
    for item in files:
        if not isinstance(item, dict) or not is_drive_file_id(item.get("id")):
            return _respond({"error": "Choose a file from Google Drive."}, 400)
        file_id = item["id"]
        if file_id in seen:
            continue
        seen.add(file_id)
        folder = item.get("mimeType") == "application/vnd.google-apps.folder"
        selected.append(
            {
                "id": file_id,
                "name": safe_document_name(item.get("name"), folder=folder),
                "mime_type": _mime_type(item.get("mimeType")),
            }
        )
    if not selected:
        return _respond({"error": "Choose a file or folder."}, 400)

    now = _utcnow()
    rows = []
    for item in selected:
        row = DriveImport(
            user_id=user_id,
            parent_id=parent_id,
            google_file_id=item["id"],
            name=item["name"],
            mime_type=item["mime_type"],
            status=STATUS_QUEUED,
            created_at=now,
            updated_at=now,
        )
        db.session.add(row)
        rows.append(row)
    db.session.commit()

    enqueued = _enqueue(rows)
    if enqueued == 0:
        return _respond({"error": "Could not queue the import. Try again."}, 503)
    return _respond(
        {"imports": [row.to_public_dict() for row in rows]},
        201,
    )


def _enqueue(rows: list[DriveImport]) -> int:
    try:
        queue = get_queue()
    except Exception:
        current_app.logger.exception("Drive import queue is unavailable")
        _mark_unqueued(rows)
        return 0
    enqueued = 0
    for row in rows:
        try:
            queue.enqueue(
                _JOB_PATH,
                row.id,
                job_timeout=_JOB_TIMEOUT_SECONDS,
            )
            enqueued += 1
        except Exception:
            current_app.logger.exception(
                "Failed to enqueue drive import id=%s", row.id
            )
            row.status = STATUS_FAILED
            row.error = "Could not queue the import. Try again."
            row.updated_at = _utcnow()
    if enqueued != len(rows):
        db.session.commit()
    return enqueued


def _mark_unqueued(rows: list[DriveImport]) -> None:
    now = _utcnow()
    for row in rows:
        row.status = STATUS_FAILED
        row.error = "Could not queue the import. Try again."
        row.updated_at = now
    db.session.commit()


def _mime_type(value: object) -> Optional[str]:
    if not isinstance(value, str):
        return None
    cleaned = value.strip()
    if not cleaned or len(cleaned) > 255 or any(char in cleaned for char in "\r\n"):
        return None
    return cleaned
