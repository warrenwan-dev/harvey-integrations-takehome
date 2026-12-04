"""Document folders, uploads, downloads, and delete."""

from __future__ import annotations

from typing import Optional
from uuid import uuid4

from flask import current_app, jsonify, request, send_file, session
from werkzeug.datastructures import FileStorage

from db import database_enabled, db
from models.documents import (
    KIND_DIRECTORY,
    KIND_FILE,
    MAX_FOLDER_NAME_LENGTH,
    MAX_NAME_LENGTH,
    Document,
    DuplicateDocumentName,
    validate_document_name,
)
from storage import UnsafeStoragePath, remove_file, stored_file_path, write_file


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
        return None, (jsonify(error="Sign in required."), 401)
    if not database_enabled():
        return None, (jsonify(error="Database is not configured."), 503)
    return user_id, None


def _parse_parent_id(value):
    if value is None or value == "":
        return None, None
    if isinstance(value, bool):
        return None, (jsonify(error="parent_id must be an integer."), 400)
    if isinstance(value, int):
        parent_id = value
    elif isinstance(value, str) and value.isdigit():
        parent_id = int(value)
    else:
        return None, (jsonify(error="parent_id must be an integer."), 400)
    if parent_id < 1:
        return None, (jsonify(error="parent_id must be an integer."), 400)
    return parent_id, None


def _live_directory(created_by: int, parent_id: Optional[int]):
    if parent_id is None:
        return None, None
    parent = Document.get_live(document_id=parent_id, created_by=created_by)
    if parent is None or parent.kind != KIND_DIRECTORY:
        return None, (jsonify(error="Document not found."), 404)
    return parent, None


def _parse_document_name(raw_name, *, max_length: int = MAX_NAME_LENGTH):
    if not isinstance(raw_name, str):
        return None, (jsonify(error="Enter a name without slashes."), 400)
    cleaned = raw_name.strip()
    if not cleaned:
        return None, (jsonify(error="Enter a name without slashes."), 400)
    if len(cleaned) > max_length:
        return None, (
            jsonify(
                error=f"Name must be at most {max_length} characters."
            ),
            400,
        )
    try:
        return validate_document_name(cleaned), None
    except ValueError:
        return None, (jsonify(error="Enter a name without slashes."), 400)


DEFAULT_PAGE_SIZE = 10
MAX_PAGE_SIZE = 100
MAX_PAGE_OFFSET = 100_000
MAX_SEARCH_LENGTH = 80


def _parse_page_arg(value, *, name: str, default: int, minimum: int, maximum: int):
    if value is None or value == "":
        parsed = default
    elif isinstance(value, str) and value.isdigit():
        parsed = int(value)
    else:
        return None, (jsonify(error=f"{name} must be an integer."), 400)
    if parsed < minimum or parsed > maximum:
        return None, (
            jsonify(error=f"{name} must be between {minimum} and {maximum}."),
            400,
        )
    return parsed, None


def _parse_search(value):
    if value is None or value == "":
        return "", None
    if not isinstance(value, str):
        return None, (jsonify(error="q must be text."), 400)
    query = value.strip()
    if len(query) > MAX_SEARCH_LENGTH:
        return None, (
            jsonify(error=f"q must be at most {MAX_SEARCH_LENGTH} characters."),
            400,
        )
    return query, None


def list_documents():
    user_id, error = _require_user()
    if error:
        return error
    parent_id, error = _parse_parent_id(request.args.get("parent_id"))
    if error:
        return error
    limit, error = _parse_page_arg(
        request.args.get("limit"),
        name="limit",
        default=DEFAULT_PAGE_SIZE,
        minimum=1,
        maximum=MAX_PAGE_SIZE,
    )
    if error:
        return error
    offset, error = _parse_page_arg(
        request.args.get("offset"),
        name="offset",
        default=0,
        minimum=0,
        maximum=MAX_PAGE_OFFSET,
    )
    if error:
        return error
    name_query, error = _parse_search(request.args.get("q"))
    if error:
        return error
    parent, error = _live_directory(user_id, parent_id)
    if error:
        return error
    # One extra row tells the client whether another page exists.
    rows = Document.list_children(
        created_by=user_id,
        parent_id=parent_id,
        limit=limit + 1,
        offset=offset,
        name_query=name_query,
    )
    has_more = len(rows) > limit
    children = rows[:limit]
    return jsonify(
        parent=parent.to_public_dict() if parent is not None else None,
        documents=[child.to_public_dict() for child in children],
        has_more=has_more,
    )


def create_directory():
    user_id, error = _require_user()
    if error:
        return error
    payload = request.get_json(silent=True)
    if not isinstance(payload, dict):
        return jsonify(error="Expected a JSON object."), 400
    name, error = _parse_document_name(
        payload.get("name"), max_length=MAX_FOLDER_NAME_LENGTH
    )
    if error:
        return error
    parent_id, error = _parse_parent_id(payload.get("parent_id"))
    if error:
        return error
    _, error = _live_directory(user_id, parent_id)
    if error:
        return error
    try:
        document = Document.create_directory(
            created_by=user_id,
            parent_id=parent_id,
            name=name,
        )
    except DuplicateDocumentName:
        return jsonify(error="A folder or file with that name already exists."), 409
    return jsonify(document=document.to_public_dict()), 201


def upload_document():
    user_id, error = _require_user()
    if error:
        return error
    upload = request.files.get("file")
    if not isinstance(upload, FileStorage) or not upload.filename:
        return jsonify(error="Choose a file to upload."), 400
    name, error = _parse_document_name(upload.filename)
    if error:
        return error
    parent_id, error = _parse_parent_id(request.form.get("parent_id"))
    if error:
        return error
    _, error = _live_directory(user_id, parent_id)
    if error:
        return error

    storage_key = uuid4().hex
    try:
        size_bytes = write_file(user_id, storage_key, upload.stream)
    except (OSError, UnsafeStoragePath):
        current_app.logger.exception("Failed to write uploaded document")
        return jsonify(error="Could not store the file."), 500

    content_type = (upload.mimetype or "").strip()[:255] or None
    try:
        document = Document.create_file(
            created_by=user_id,
            parent_id=parent_id,
            name=name,
            storage_key=storage_key,
            content_type=content_type,
            size_bytes=size_bytes,
        )
    except DuplicateDocumentName:
        _discard_upload(user_id, storage_key)
        return jsonify(error="A folder or file with that name already exists."), 409
    except Exception:
        db.session.rollback()
        _discard_upload(user_id, storage_key)
        current_app.logger.exception("Failed to save uploaded document")
        return jsonify(error="Could not store the file."), 500
    return jsonify(document=document.to_public_dict()), 201


def document_content(document_id: int):
    user_id, error = _require_user()
    if error:
        return error
    document = Document.get_live(document_id=document_id, created_by=user_id)
    if (
        document is None
        or document.kind != KIND_FILE
        or not document.storage_key
    ):
        return jsonify(error="Document not found."), 404
    try:
        path = stored_file_path(document.created_by, document.storage_key)
    except UnsafeStoragePath:
        return jsonify(error="Document not found."), 404
    if not path.is_file():
        current_app.logger.error("Missing upload for document id=%s", document.id)
        return jsonify(error="Document not found."), 404
    return send_file(
        path,
        mimetype=document.content_type or "application/octet-stream",
        as_attachment=True,
        download_name=document.name,
    )


def delete_document(document_id: int):
    user_id, error = _require_user()
    if error:
        return error
    storage_keys = Document.delete(document_id=document_id, created_by=user_id)
    if storage_keys is None:
        return jsonify(error="Document not found."), 404
    for storage_key in storage_keys:
        _discard_upload(user_id, storage_key)
    return jsonify(ok=True)


def _discard_upload(created_by: int, storage_key: str) -> None:
    try:
        remove_file(created_by, storage_key)
    except (OSError, UnsafeStoragePath):
        current_app.logger.exception(
            "Failed to remove unused upload key=%s", storage_key
        )
