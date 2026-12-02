"""Google OAuth and session handlers."""

from __future__ import annotations

from urllib.parse import urlparse

from flask import current_app, jsonify, redirect, request, session

from config import (
    APP_ORIGIN,
    DRIVE_READONLY_SCOPE,
    FLY_APP_NAME,
    allowed_origins,
    drive_picker_configured,
    google_configured,
)
from crypto import encrypt_secret
from db import database_enabled, db
from extensions import oauth
from models import User
from models.oauth_connections import PROVIDER_GOOGLE, OAuthConnection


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


def _drive_connected(user) -> bool:
    if not database_enabled() or not isinstance(user, dict):
        return False
    user_id = user.get("id")
    if isinstance(user_id, bool) or not isinstance(user_id, int) or user_id < 1:
        return False
    try:
        connection = OAuthConnection.for_user(
            user_id=user_id,
            provider=PROVIDER_GOOGLE,
        )
    except Exception:
        current_app.logger.exception("Failed to load Google Drive connection")
        db.session.rollback()
        return False
    return connection is not None and connection.grants_drive()


def me():
    user = session.get("user")
    return jsonify(
        user=user,
        googleConfigured=google_configured(),
        driveConnected=_drive_connected(user),
        pickerConfigured=drive_picker_configured(),
    )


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
    # prompt=consent makes Google issue a refresh token for the Drive grant.
    return oauth.google.authorize_redirect(
        f"{origin}/api/auth/google/callback",
        access_type="offline",
        prompt="consent",
        include_granted_scopes="true",
    )


def _granted_scopes(token: dict) -> str:
    scope = token.get("scope") or ""
    if isinstance(scope, (list, tuple)):
        return " ".join(str(item) for item in scope if item)
    if isinstance(scope, str):
        return scope
    return ""


def _store_drive_connection(user_id: int, token: dict) -> None:
    scopes = _granted_scopes(token)
    if DRIVE_READONLY_SCOPE not in scopes.split():
        current_app.logger.info(
            "Google sign-in did not grant Drive access user_id=%s", user_id
        )
        return
    refresh_token = token.get("refresh_token")
    if not isinstance(refresh_token, str) or not refresh_token:
        current_app.logger.warning(
            "Google Drive grant did not include a refresh token user_id=%s",
            user_id,
        )
        return
    OAuthConnection.upsert(
        user_id=user_id,
        provider=PROVIDER_GOOGLE,
        encrypted_refresh_token=encrypt_secret(refresh_token),
        scopes=scopes,
    )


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
            _store_drive_connection(user.id, token)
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
