"""Import a Google Drive file or folder into the user's documents.

The web process enqueues `import_drive_item`. This module runs inside the worker.
"""

from __future__ import annotations

import logging
from dataclasses import dataclass
from typing import Optional
from uuid import uuid4

import requests

from db import db
from drive import MAX_DOWNLOAD_BYTES, DriveApiError, DriveClient, access_token_for_user
from models.documents import (
    MAX_NAME_LENGTH,
    Document,
    DuplicateDocumentName,
    validate_document_name,
)
from models.drive_imports import (
    STATUS_COMPLETED,
    STATUS_FAILED,
    DriveImport,
)
from storage import FileTooLarge, remove_file, write_file

logger = logging.getLogger(__name__)

FOLDER_MIME = "application/vnd.google-apps.folder"
SHORTCUT_MIME = "application/vnd.google-apps.shortcut"
MAX_NODES = 500
MAX_DEPTH = 20
_EXPORTS = {
    "application/vnd.google-apps.document": (
        "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
        ".docx",
    ),
    "application/vnd.google-apps.spreadsheet": (
        "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
        ".xlsx",
    ),
    "application/vnd.google-apps.presentation": (
        "application/vnd.openxmlformats-officedocument.presentationml.presentation",
        ".pptx",
    ),
    "application/vnd.google-apps.drawing": ("image/png", ".png"),
}


class ImportFailure(Exception):
    def __init__(
        self,
        message: str,
        *,
        document_id: Optional[int] = None,
        name: Optional[str] = None,
        mime_type: Optional[str] = None,
    ):
        super().__init__(message)
        self.message = message
        self.document_id = document_id
        self.name = name
        self.mime_type = mime_type


@dataclass
class _Walk:
    user_id: int
    client: DriveClient
    seen: set[str]
    stack: set[str]
    nodes: int = 0


class _ResponseBody:
    def __init__(self, response: requests.Response) -> None:
        self._chunks = response.iter_content(1024 * 1024)
        self._pending = b""

    def read(self, size: int = -1) -> bytes:
        if size is None or size < 0:
            parts = [self._pending] if self._pending else []
            self._pending = b""
            for chunk in self._chunks:
                if chunk:
                    parts.append(chunk)
            return b"".join(parts)
        while len(self._pending) < size:
            try:
                chunk = next(self._chunks)
            except StopIteration:
                break
            if chunk:
                self._pending += chunk
        taken = self._pending[:size]
        self._pending = self._pending[size:]
        return taken


def safe_document_name(raw: object, *, folder: bool, extension: str = "") -> str:
    text = raw if isinstance(raw, str) else ""
    cleaned = "".join(char if char.isprintable() else " " for char in text)
    cleaned = cleaned.replace("/", "-").replace("\\", "-")
    cleaned = " ".join(cleaned.split()).strip()
    suffix = ""
    if extension and not cleaned.lower().endswith(extension.lower()):
        suffix = extension
    if not cleaned or cleaned in {".", ".."}:
        cleaned = "Untitled"
    cleaned = f"{cleaned}{suffix}"
    if len(cleaned) > MAX_NAME_LENGTH:
        if suffix and cleaned.lower().endswith(suffix.lower()):
            keep = max(1, MAX_NAME_LENGTH - len(suffix))
            cleaned = f"{cleaned[:keep].rstrip()}{suffix}"
        else:
            cleaned = cleaned[:MAX_NAME_LENGTH].rstrip()
    try:
        return validate_document_name(cleaned)
    except ValueError:
        fallback = f"Untitled{suffix}" if suffix else "Untitled"
        return validate_document_name(fallback[:MAX_NAME_LENGTH])


def import_drive_item(import_id: int) -> None:
    """Download one picked Drive file or folder into the user's documents."""
    from app import app

    with app.app_context():
        try:
            _import_drive_item(import_id)
        except Exception:
            logger.exception("Drive import failed id=%s", import_id)
            db.session.rollback()
            try:
                DriveImport.settle(
                    import_id,
                    status=STATUS_FAILED,
                    error="Could not import from Google Drive.",
                )
            except Exception:
                logger.exception(
                    "Could not record drive import failure id=%s", import_id
                )
                db.session.rollback()
        finally:
            db.session.remove()


def _import_drive_item(import_id: int) -> None:
    if not DriveImport.claim(import_id):
        return
    row = db.session.get(DriveImport, import_id)
    if row is None:
        return
    user_id = row.user_id
    parent_id = row.parent_id
    google_file_id = row.google_file_id
    try:
        _require_destination(user_id, parent_id)
        client = DriveClient(
            access_token_for_user(user_id),
            lambda: access_token_for_user(user_id),
        )
        try:
            meta = _resolve(client, client.get_file(google_file_id))
            source_mime = _mime(meta)
            display_name = safe_document_name(
                meta.get("name"),
                folder=source_mime == FOLDER_MIME,
            )
            DriveImport.note_progress(
                import_id,
                name=display_name,
                mime_type=source_mime[:255],
            )
            walk = _Walk(user_id=user_id, client=client, seen=set(), stack=set())
            document = _import_meta(
                walk,
                meta,
                parent_id=parent_id,
                depth=0,
            )
            if document is None:
                raise ImportFailure("That Drive item could not be imported.")
            DriveImport.settle(
                import_id,
                status=STATUS_COMPLETED,
                document_id=document.id,
                name=document.name,
                mime_type=source_mime[:255],
            )
        finally:
            client.close()
    except ImportFailure as exc:
        db.session.rollback()
        DriveImport.settle(
            import_id,
            status=STATUS_FAILED,
            error=exc.message,
            document_id=exc.document_id,
            name=exc.name,
            mime_type=exc.mime_type,
        )
    except DriveApiError as exc:
        db.session.rollback()
        DriveImport.settle(import_id, status=STATUS_FAILED, error=exc.message)


def _require_destination(user_id: int, parent_id: Optional[int]) -> None:
    if parent_id is None:
        return
    parent = Document.get_live(document_id=parent_id, created_by=user_id)
    if parent is None or parent.kind != "directory":
        raise ImportFailure("The destination folder is no longer available.")


def _import_meta(
    walk: _Walk,
    meta: dict,
    *,
    parent_id: Optional[int],
    depth: int,
) -> Optional[Document]:
    file_id = meta.get("id")
    if not isinstance(file_id, str):
        raise ImportFailure("That Drive file is no longer available.")
    if file_id in walk.seen or file_id in walk.stack:
        return None
    if depth > MAX_DEPTH:
        raise ImportFailure("That Drive folder is nested too deeply.")
    if walk.nodes >= MAX_NODES:
        raise ImportFailure("That selection has more than 500 items.")
    walk.nodes += 1
    stacked = [file_id]
    walk.stack.add(file_id)
    try:
        meta = _resolve(walk.client, meta)
        resolved_id = meta.get("id")
        if isinstance(resolved_id, str) and resolved_id != file_id:
            if resolved_id in walk.seen or resolved_id in walk.stack:
                return None
            walk.stack.add(resolved_id)
            stacked.append(resolved_id)
        mime = _mime(meta)
        if mime == FOLDER_MIME:
            document = _import_folder(walk, meta, parent_id=parent_id, depth=depth)
        else:
            document = _import_file(walk, meta, parent_id=parent_id)
        if isinstance(resolved_id, str):
            walk.seen.add(resolved_id)
        return document
    finally:
        walk.seen.add(file_id)
        for item_id in stacked:
            walk.stack.discard(item_id)


def _import_folder(
    walk: _Walk,
    meta: dict,
    *,
    parent_id: Optional[int],
    depth: int,
) -> Document:
    folder_id = meta.get("id")
    if not isinstance(folder_id, str):
        raise ImportFailure("That Drive folder is no longer available.")
    name = safe_document_name(meta.get("name"), folder=True)
    document = _create_directory(walk.user_id, parent_id, name)
    remaining = MAX_NODES - walk.nodes
    try:
        children = walk.client.list_children(folder_id, limit=max(remaining, 0))
    except DriveApiError as exc:
        raise ImportFailure(
            exc.message,
            document_id=document.id,
            name=document.name,
        ) from exc
    errors: list[str] = []
    for child in children:
        label = safe_document_name(child.get("name"), folder=False)
        try:
            _import_meta(walk, child, parent_id=document.id, depth=depth + 1)
        except ImportFailure as exc:
            errors.append(f"{label}: {exc.message[:180]}")
        except DriveApiError as exc:
            errors.append(f"{label}: {exc.message[:180]}")
    if errors:
        detail = "; ".join(errors[:5])
        extra = len(errors) - 5
        if extra > 0:
            detail = f"{detail}; and {extra} more"
        raise ImportFailure(
            detail,
            document_id=document.id,
            name=document.name,
            mime_type=FOLDER_MIME,
        )
    return document


def _import_file(walk: _Walk, meta: dict, *, parent_id: Optional[int]) -> Document:
    mime = _mime(meta)
    export = _EXPORTS.get(mime)
    if export is None and mime.startswith("application/vnd.google-apps."):
        raise ImportFailure("That Google Drive file type cannot be imported.")
    declared = _declared_size(meta)
    if declared is not None and declared > MAX_DOWNLOAD_BYTES:
        raise ImportFailure("That file is larger than 50 MB.")
    extension = export[1] if export else ""
    export_mime = export[0] if export else None
    name = safe_document_name(meta.get("name"), folder=False, extension=extension)
    content_type = _content_type(export_mime or mime)
    file_id = meta.get("id")
    if not isinstance(file_id, str):
        raise ImportFailure("That Drive file is no longer available.")
    try:
        response = walk.client.open_download(file_id, export_mime=export_mime)
    except DriveApiError as exc:
        raise ImportFailure(exc.message) from exc
    storage_key = uuid4().hex
    saved = False
    try:
        try:
            size = write_file(
                walk.user_id,
                storage_key,
                _ResponseBody(response),
                max_bytes=MAX_DOWNLOAD_BYTES,
            )
        except FileTooLarge as exc:
            raise ImportFailure("That file is larger than 50 MB.") from exc
        except requests.RequestException as exc:
            raise ImportFailure("Could not reach Google Drive. Try again.") from exc
        document = _create_file(
            user_id=walk.user_id,
            parent_id=parent_id,
            name=name,
            storage_key=storage_key,
            content_type=content_type,
            size_bytes=size,
        )
        saved = True
        return document
    finally:
        response.close()
        if not saved:
            try:
                remove_file(walk.user_id, storage_key)
            except Exception:
                logger.exception("Failed to remove unused Drive download")


def _create_directory(user_id: int, parent_id: Optional[int], name: str) -> Document:
    for number in range(1, 51):
        candidate = name if number == 1 else _with_suffix(name, number, folder=True)
        try:
            return Document.create_directory(
                created_by=user_id,
                parent_id=parent_id,
                name=candidate,
            )
        except DuplicateDocumentName:
            continue
    raise ImportFailure("A folder or file with that name already exists.")


def _create_file(
    *,
    user_id: int,
    parent_id: Optional[int],
    name: str,
    storage_key: str,
    content_type: Optional[str],
    size_bytes: int,
) -> Document:
    for number in range(1, 51):
        candidate = name if number == 1 else _with_suffix(name, number, folder=False)
        try:
            return Document.create_file(
                created_by=user_id,
                parent_id=parent_id,
                name=candidate,
                storage_key=storage_key,
                content_type=content_type,
                size_bytes=size_bytes,
            )
        except DuplicateDocumentName:
            continue
    raise ImportFailure("A folder or file with that name already exists.")


def _with_suffix(name: str, number: int, *, folder: bool) -> str:
    suffix = f" ({number})"
    if folder or name.startswith("."):
        stem, ext = name, ""
    else:
        stem, dot, ext = name.rpartition(".")
        if not stem or not ext:
            stem, ext = name, ""
        else:
            ext = f".{ext}"
    room = MAX_NAME_LENGTH - len(suffix) - len(ext)
    if room < 1:
        room = 1
    return f"{stem[:room].rstrip()}{suffix}{ext}"


def _resolve(client: DriveClient, meta: dict) -> dict:
    seen: set[str] = set()
    for _ in range(5):
        if _mime(meta) != SHORTCUT_MIME:
            return meta
        current_id = meta.get("id")
        if isinstance(current_id, str):
            if current_id in seen:
                raise ImportFailure("That Drive shortcut could not be opened.")
            seen.add(current_id)
        details = meta.get("shortcutDetails")
        target_id = details.get("targetId") if isinstance(details, dict) else None
        if not isinstance(target_id, str):
            raise ImportFailure("That Drive shortcut could not be opened.")
        try:
            meta = client.get_file(target_id)
        except DriveApiError as exc:
            raise ImportFailure(exc.message) from exc
    raise ImportFailure("That Drive shortcut could not be opened.")


def _mime(meta: dict) -> str:
    mime = meta.get("mimeType")
    if not isinstance(mime, str) or not mime or len(mime) > 255:
        raise ImportFailure("That Drive file is no longer available.")
    return mime


def _content_type(value: Optional[str]) -> Optional[str]:
    if not value:
        return None
    cleaned = value.split(";", 1)[0].strip()
    if not cleaned:
        return None
    return cleaned[:255]


def _declared_size(meta: dict) -> Optional[int]:
    raw = meta.get("size")
    if raw is None:
        return None
    try:
        size = int(raw)
    except (TypeError, ValueError):
        return None
    if size < 0:
        return None
    return size
