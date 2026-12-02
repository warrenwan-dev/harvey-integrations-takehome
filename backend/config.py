"""Environment-derived settings shared by app setup and handlers."""

from __future__ import annotations

import os
from pathlib import Path

from dotenv import load_dotenv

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
# Project number used by the Google Picker as the Drive app id. Not the project id.
GOOGLE_APP_ID = os.environ.get("GOOGLE_APP_ID", "").strip()
# Browser key for the Picker. The refresh token never goes to the browser.
GOOGLE_API_KEY = os.environ.get("GOOGLE_API_KEY", "").strip()
# Fernet key or passphrase. Empty derives the encryption key from SECRET_KEY.
TOKEN_ENCRYPTION_KEY = os.environ.get("TOKEN_ENCRYPTION_KEY", "").strip()
# Narrowest Drive scope that can download a picked file and list a picked folder.
# drive.file does not include files that already live in a selected folder.
DRIVE_READONLY_SCOPE = "https://www.googleapis.com/auth/drive.readonly"
GOOGLE_OAUTH_SCOPES = f"openid email profile {DRIVE_READONLY_SCOPE}"
FLY_APP_NAME = os.environ.get("FLY_APP_NAME", "").strip()
APP_ORIGIN = os.environ.get("APP_ORIGIN", "").strip().rstrip("/")
SECRET_KEY = os.environ.get("SECRET_KEY", "dev-insecure-secret-key")

_frontend_root = os.environ.get("FRONTEND_DIR")
FRONTEND_DIR = Path(_frontend_root).resolve() if _frontend_root else None

_upload_dir = os.environ.get("UPLOAD_DIR", "").strip()
UPLOAD_DIR = (
    Path(_upload_dir).expanduser().resolve()
    if _upload_dir
    else (Path(__file__).resolve().parent / "data" / "uploads").resolve()
)


def google_configured() -> bool:
    return bool(GOOGLE_CLIENT_ID and GOOGLE_CLIENT_SECRET)


def drive_picker_configured() -> bool:
    return bool(GOOGLE_API_KEY and GOOGLE_APP_ID)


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
