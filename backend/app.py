"""Flask API with asyncio view functions.

`flask[async]` runs these handlers on an asyncio event loop through asgiref.
"""

from __future__ import annotations

import asyncio
import os
from datetime import datetime, timezone
from pathlib import Path

from flask import Flask, abort, jsonify, send_from_directory
from flask_cors import CORS
from werkzeug.security import safe_join

app = Flask(__name__)

_frontend_root = os.environ.get("FRONTEND_DIR")
FRONTEND_DIR = Path(_frontend_root).resolve() if _frontend_root else None

# Browser app on the Next.js dev server.
CORS(
    app,
    origins=[
        "http://localhost:3000",
        "http://127.0.0.1:3000",
    ],
)


def _frontend_file(relative_path: str) -> Path | None:
    if FRONTEND_DIR is None:
        return None
    joined = safe_join(str(FRONTEND_DIR), relative_path)
    if joined is None:
        return None
    path = Path(joined)
    return path if path.is_file() else None


@app.get("/")
async def index():
    index_html = _frontend_file("index.html")
    if index_html is not None:
        return send_from_directory(index_html.parent, index_html.name)
    await asyncio.sleep(0)
    return jsonify(service="flask-asyncio", endpoints=["/api/health"])


@app.get("/<path:asset_path>")
async def frontend_asset(asset_path: str):
    asset = _frontend_file(asset_path)
    if asset is not None:
        return send_from_directory(asset.parent, asset.name)
    nested_index = _frontend_file(f"{asset_path}/index.html")
    if nested_index is not None:
        return send_from_directory(nested_index.parent, nested_index.name)
    not_found = _frontend_file("404.html")
    if not_found is not None:
        return send_from_directory(not_found.parent, not_found.name), 404
    abort(404)


@app.get("/api/health")
async def health():
    await asyncio.sleep(0)
    return jsonify(
        status="ok",
        service="flask-asyncio",
        time=datetime.now(timezone.utc).isoformat(),
    )


if __name__ == "__main__":
    app.run(host="127.0.0.1", port=8000, debug=True)
