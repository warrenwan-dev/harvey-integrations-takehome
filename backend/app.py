"""Flask application setup.

Env, app construction, config, CORS, OAuth, DB init, and blueprint registration.
API routes live in `routes.py`; handlers live under `handlers/`.
"""

from __future__ import annotations

from pathlib import Path

from dotenv import load_dotenv
from flask import Flask
from flask_cors import CORS
from werkzeug.middleware.proxy_fix import ProxyFix

from config import (
    GOOGLE_CLIENT_ID,
    GOOGLE_CLIENT_SECRET,
    GOOGLE_OAUTH_SCOPES,
    SECRET_KEY,
    allowed_origins,
    google_configured,
    session_cookie_secure,
)
from db import DATABASE_URL, database_enabled, db
from extensions import oauth
from routes import bp

load_dotenv(Path(__file__).resolve().parent.parent / ".env")
load_dotenv(Path(__file__).resolve().parent / ".env")


def create_app() -> Flask:
    app = Flask(__name__)
    app.secret_key = SECRET_KEY
    app.wsgi_app = ProxyFix(app.wsgi_app, x_for=1, x_proto=1, x_host=1)
    app.config.update(
        SESSION_COOKIE_HTTPONLY=True,
        SESSION_COOKIE_SAMESITE="Lax",
        SESSION_COOKIE_SECURE=session_cookie_secure(),
        PREFERRED_URL_SCHEME="https" if session_cookie_secure() else "http",
        PERMANENT_SESSION_LIFETIME=60 * 60 * 24 * 7,
        MAX_CONTENT_LENGTH=50 * 1024 * 1024,
    )
    if database_enabled():
        app.config["SQLALCHEMY_DATABASE_URI"] = DATABASE_URL
        app.config["SQLALCHEMY_TRACK_MODIFICATIONS"] = False
        # psycopg3 auto-prepares after a few executes. That breaks across RQ
        # forks (shared sockets) and transaction-mode poolers (Fly MPG).
        app.config["SQLALCHEMY_ENGINE_OPTIONS"] = {
            "connect_args": {"prepare_threshold": None},
        }
        db.init_app(app)
        import models  # noqa: F401 — register table metadata

    CORS(
        app,
        origins=sorted(allowed_origins()),
        supports_credentials=True,
    )

    oauth.init_app(app)
    if google_configured():
        oauth.register(
            name="google",
            client_id=GOOGLE_CLIENT_ID,
            client_secret=GOOGLE_CLIENT_SECRET,
            server_metadata_url="https://accounts.google.com/.well-known/openid-configuration",
            client_kwargs={"scope": GOOGLE_OAUTH_SCOPES},
        )

    app.register_blueprint(bp)
    return app


app = create_app()

if __name__ == "__main__":
    app.run(host="127.0.0.1", port=8000, debug=True)
