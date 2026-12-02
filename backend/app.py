"""Flask API with asyncio view functions.

`flask[async]` runs these handlers on an asyncio event loop through asgiref.
"""

from __future__ import annotations

import asyncio
import os
from datetime import datetime, timezone
from pathlib import Path
from urllib.parse import urlparse

from authlib.integrations.flask_client import OAuth
from dotenv import load_dotenv
from flask import Flask, abort, jsonify, redirect, request, send_from_directory, session
from flask_cors import CORS
from sqlalchemy import text
from werkzeug.middleware.proxy_fix import ProxyFix
from werkzeug.security import safe_join

from db import DATABASE_URL, database_enabled, db
from models import User

load_dotenv(Path(__file__).resolve().parent.parent / ".env")
load_dotenv(Path(__file__).resolve().parent / ".env")

LOCAL_ORIGINS = (
    "http://localhost:3000",
    "http://127.0.0.1:3000",
    "http://localhost:8000",
    "http://127.0.0.1:8000",
)

GOOGLE_CLIENT_ID = os.environ.get("GOOGLE_CLIENT_ID", "").strip()
GOOGLE_CLIENT_SECRET = os.environ.get("GOOGLE_CLIENT_SECRET", "").strip()
FLY_APP_NAME = os.environ.get("FLY_APP_NAME", "").strip()
APP_ORIGIN = os.environ.get("APP_ORIGIN", "").strip().rstrip("/")


def google_configured() -> bool:
    return bool(GOOGLE_CLIENT_ID and GOOGLE_CLIENT_SECRET)


def session_cookie_secure() -> bool:
    flag = os.environ.get("SESSION_COOKIE_SECURE", "").lower()
    if flag in ("1", "true", "yes"):
        return True
    if flag in ("0", "false", "no"):
        return False
    if FLY_APP_NAME:
        return True
    return APP_ORIGIN.startswith("https://")


def allowed_origins() -> set[str]:
    origins = set(LOCAL_ORIGINS)
    if FLY_APP_NAME:
        origins.add(f"https://{FLY_APP_NAME}.fly.dev")
    if APP_ORIGIN:
        origins.add(APP_ORIGIN)
    for item in os.environ.get("OAUTH_ALLOWED_ORIGINS", "").split(","):
        origin = item.strip().rstrip("/")
        if origin:
            origins.add(origin)
    return origins


app = Flask(__name__)
app.secret_key = os.environ.get("SECRET_KEY", "dev-insecure-secret-key")
app.wsgi_app = ProxyFix(app.wsgi_app, x_for=1, x_proto=1, x_host=1)
app.config.update(
    SESSION_COOKIE_HTTPONLY=True,
    SESSION_COOKIE_SAMESITE="Lax",
    SESSION_COOKIE_SECURE=session_cookie_secure(),
    PREFERRED_URL_SCHEME="https" if session_cookie_secure() else "http",
    PERMANENT_SESSION_LIFETIME=60 * 60 * 24 * 7,
)
if database_enabled():
    app.config["SQLALCHEMY_DATABASE_URI"] = DATABASE_URL
    app.config["SQLALCHEMY_TRACK_MODIFICATIONS"] = False
    db.init_app(app)

_frontend_root = os.environ.get("FRONTEND_DIR")
FRONTEND_DIR = Path(_frontend_root).resolve() if _frontend_root else None

CORS(
    app,
    origins=sorted(allowed_origins()),
    supports_credentials=True,
)

oauth = OAuth(app)
if google_configured():
    oauth.register(
        name="google",
        client_id=GOOGLE_CLIENT_ID,
        client_secret=GOOGLE_CLIENT_SECRET,
        server_metadata_url="https://accounts.google.com/.well-known/openid-configuration",
        client_kwargs={"scope": "openid email profile"},
    )


def _fallback_origin() -> str:
    if APP_ORIGIN:
        return APP_ORIGIN
    if FLY_APP_NAME:
        return f"https://{FLY_APP_NAME}.fly.dev"
    return request.host_url.rstrip("/")


def public_origin() -> str:
    requested = (request.args.get("origin") or "").rstrip("/")
    if requested in allowed_origins():
        return requested
    return _fallback_origin()


def frontend_home(origin: str, error: str | None = None) -> str:
    url = f"{origin}/"
    if error:
        return f"{url}?auth_error={error}"
    return url


def _frontend_file(relative_path: str) -> Path | None:
    if FRONTEND_DIR is None:
        return None
    joined = safe_join(str(FRONTEND_DIR), relative_path)
    if joined is None:
        return None
    path = Path(joined)
    return path if path.is_file() else None


def _database_status() -> str:
    if not database_enabled():
        return "disabled"
    try:
        db.session.execute(text("SELECT 1"))
        return "ok"
    except Exception:
        db.session.rollback()
        return "error"


@app.get("/api/health")
def health():
    database = _database_status()
    return jsonify(
        status="ok" if database != "error" else "degraded",
        service="flask-asyncio",
        database=database,
        time=datetime.now(timezone.utc).isoformat(),
    )


@app.get("/api/auth/me")
def auth_me():
    return jsonify(user=session.get("user"), googleConfigured=google_configured())


@app.get("/api/auth/google")
def google_login():
    if not google_configured():
        return (
            "<h1>Google OAuth is not configured</h1>"
            "<p>Set <code>GOOGLE_CLIENT_ID</code> and "
            "<code>GOOGLE_CLIENT_SECRET</code>. See the README.</p>",
            503,
            {"Content-Type": "text/html; charset=utf-8"},
        )

    origin = public_origin()
    session["oauth_origin"] = origin
    return oauth.google.authorize_redirect(f"{origin}/api/auth/google/callback")


def _clear_oauth_session() -> None:
    session.pop("oauth_origin", None)


@app.get("/api/auth/google/callback")
def google_callback():
    origin = session.get("oauth_origin") or _fallback_origin()
    if request.args.get("error"):
        _clear_oauth_session()
        return redirect(frontend_home(origin, "access_denied"))
    if not google_configured():
        return redirect(frontend_home(origin, "not_configured"))
    try:
        token = oauth.google.authorize_access_token()
    except Exception:
        app.logger.exception("Google OAuth token exchange failed origin=%s", origin)
        _clear_oauth_session()
        return redirect(frontend_home(origin, "auth_failed"))

    _clear_oauth_session()

    userinfo = token.get("userinfo") or {}
    picture = userinfo.get("picture")
    if picture:
        parsed = urlparse(picture)
        if parsed.scheme not in ("http", "https"):
            picture = None

    user_payload = {
        "sub": userinfo.get("sub"),
        "email": userinfo.get("email"),
        "name": userinfo.get("name"),
        "picture": picture,
    }
    google_sub = userinfo.get("sub")
    if database_enabled() and google_sub:
        try:
            user = User.upsert_from_google(
                google_sub=google_sub,
                email=userinfo.get("email"),
                name=userinfo.get("name"),
                picture=picture,
            )
            user_payload = user.to_public_dict()
        except Exception:
            app.logger.exception("Failed to persist Google user origin=%s", origin)
            db.session.rollback()
            return redirect(frontend_home(origin, "auth_failed"))

    session["user"] = user_payload
    session.permanent = True
    return redirect(frontend_home(origin))


@app.post("/api/auth/logout")
def logout():
    session.clear()
    return jsonify(ok=True)


@app.get("/")
async def index():
    index_html = _frontend_file("index.html")
    if index_html is not None:
        return send_from_directory(index_html.parent, index_html.name)
    await asyncio.sleep(0)
    return jsonify(service="flask-asyncio", endpoints=["/api/health", "/api/auth/me"])


@app.get("/<path:asset_path>")
async def frontend_asset(asset_path: str):
    # Never serve the Next.js 404 page for API routes; that looks like the
    # frontend is missing a page when Flask simply does not have the endpoint.
    if asset_path == "api" or asset_path.startswith("api/"):
        return jsonify(error="not_found"), 404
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


if __name__ == "__main__":
    app.run(host="127.0.0.1", port=8000, debug=True)
