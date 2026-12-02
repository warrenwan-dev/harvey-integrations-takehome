"""HTTP endpoint definitions. Wire URLs to handlers; do not parse or query."""

from __future__ import annotations

from flask import Blueprint

from handlers import auth as auth_handlers
from handlers import documents as document_handlers
from handlers import drive as drive_handlers
from handlers import frontend as frontend_handlers
from handlers import health as health_handlers

bp = Blueprint("api", __name__)


@bp.get("/api/health")
def health():
    return health_handlers.health()


@bp.get("/api/auth/me")
def auth_me():
    return auth_handlers.me()


@bp.get("/api/auth/google")
def google_login():
    return auth_handlers.google_login()


@bp.get("/api/auth/google/callback")
def google_callback():
    return auth_handlers.google_callback()


@bp.post("/api/auth/logout")
def logout():
    return auth_handlers.logout()


@bp.get("/api/documents")
def list_documents():
    return document_handlers.list_documents()


@bp.post("/api/documents/directories")
def create_directory():
    return document_handlers.create_directory()


@bp.post("/api/documents")
def upload_document():
    return document_handlers.upload_document()


@bp.get("/api/documents/<int:document_id>/content")
def document_content(document_id: int):
    return document_handlers.document_content(document_id)


@bp.delete("/api/documents/<int:document_id>")
def delete_document(document_id: int):
    return document_handlers.delete_document(document_id)


@bp.get("/api/drive/picker")
def drive_picker():
    return drive_handlers.picker_config()


@bp.get("/api/drive/imports")
def list_drive_imports():
    return drive_handlers.list_imports()


@bp.post("/api/drive/imports")
def create_drive_imports():
    return drive_handlers.create_imports()


@bp.get("/")
async def index():
    return await frontend_handlers.index()


@bp.get("/<path:asset_path>")
async def frontend_asset(asset_path: str):
    return await frontend_handlers.asset(asset_path)
