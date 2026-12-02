"""Flask API with asyncio view functions.

`flask[async]` runs these handlers on an asyncio event loop through asgiref.
"""

from __future__ import annotations

import asyncio
from datetime import datetime, timezone

from flask import Flask, jsonify
from flask_cors import CORS

app = Flask(__name__)

# Browser apps on the Next.js and React Router dev servers.
CORS(
    app,
    origins=[
        "http://localhost:3000",
        "http://127.0.0.1:3000",
        "http://localhost:5173",
        "http://127.0.0.1:5173",
    ],
)


@app.get("/")
async def index():
    await asyncio.sleep(0)
    return jsonify(service="flask-asyncio", endpoints=["/api/health"])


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
