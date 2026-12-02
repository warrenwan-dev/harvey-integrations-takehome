"""Static frontend serving."""

from __future__ import annotations

import asyncio
from pathlib import Path

from flask import abort, jsonify, send_from_directory
from werkzeug.security import safe_join

from config import FRONTEND_DIR


def _frontend_file(relative_path: str) -> Path | None:
    if FRONTEND_DIR is None:
        return None
    joined = safe_join(str(FRONTEND_DIR), relative_path)
    if joined is None:
        return None
    path = Path(joined)
    return path if path.is_file() else None


async def index():
    index_html = _frontend_file("index.html")
    if index_html is not None:
        return send_from_directory(index_html.parent, index_html.name)
    await asyncio.sleep(0)
    return jsonify(service="flask-asyncio", endpoints=["/api/health", "/api/auth/me"])


async def asset(asset_path: str):
    # Never serve the Next.js 404 page for API routes; that looks like the
    # frontend is missing a page when Flask simply does not have the endpoint.
    if asset_path == "api" or asset_path.startswith("api/"):
        return jsonify(error="not_found"), 404

    # Next static export without trailingSlash emits /dataroom.html (not
    # /dataroom/index.html). Strip a trailing slash so /dataroom/ still maps.
    normalized = asset_path.rstrip("/")
    candidates = (
        normalized,
        f"{normalized}.html",
        f"{normalized}/index.html",
    )
    for relative in candidates:
        if not relative:
            continue
        file = _frontend_file(relative)
        if file is not None:
            return send_from_directory(file.parent, file.name)

    not_found = _frontend_file("404.html")
    if not_found is not None:
        return send_from_directory(not_found.parent, not_found.name), 404
    abort(404)
