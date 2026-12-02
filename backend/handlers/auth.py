"""Google OAuth and session handlers."""

from __future__ import annotations

from urllib.parse import urlparse

from flask import current_app, jsonify, redirect, request, session

from config import APP_ORIGIN, FLY_APP_NAME, allowed_origins, google_configured
from db import database_enabled, db
from extensions import oauth
from models import User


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


def frontend_dataroom(origin: str) -> str:
    return f"{origin}/dataroom"


def _clear_oauth_session() -> None:
    session.pop("oauth_origin", None)


def me():
    return jsonify(user=session.get("user"), googleConfigured=google_configured())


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
        current_app.logger.exception(
            "Google OAuth token exchange failed origin=%s", origin
        )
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
            current_app.logger.exception(
                "Failed to persist Google user origin=%s", origin
            )
            db.session.rollback()
            return redirect(frontend_home(origin, "auth_failed"))

    session["user"] = user_payload
    session.permanent = True
    return redirect(frontend_dataroom(origin))


def logout():
    session.clear()
    return jsonify(ok=True)
