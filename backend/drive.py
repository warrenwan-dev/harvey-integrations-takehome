"""Google Drive downloads for files and folders the user picked.

The OAuth refresh token stays on the server. Callers pass an access token
to the browser only so the Google Picker can open.
"""

from __future__ import annotations

import logging
import re
import time
from datetime import datetime, timezone
from typing import Optional
from urllib.parse import quote, urljoin, urlsplit

import requests
from requests import Response

from config import GOOGLE_CLIENT_ID, GOOGLE_CLIENT_SECRET
from crypto import TokenCryptoError, decrypt_secret, encrypt_secret
from db import db
from models.oauth_connections import PROVIDER_GOOGLE, OAuthConnection

logger = logging.getLogger(__name__)

TOKEN_URL = "https://oauth2.googleapis.com/token"
DRIVE_FILES_URL = "https://www.googleapis.com/drive/v3/files"
MAX_DOWNLOAD_BYTES = 50 * 1024 * 1024
_FILE_ID = re.compile(r"^[A-Za-z0-9_-]{8,128}$")
_MAX_REDIRECTS = 5


class DriveApiError(Exception):
    def __init__(self, message: str, *, http_status: int = 502):
        super().__init__(message)
        self.message = message
        self.http_status = http_status


def is_drive_file_id(value: object) -> bool:
    return isinstance(value, str) and bool(_FILE_ID.fullmatch(value))


def _utcnow() -> datetime:
    return datetime.now(timezone.utc)


def _assert_google_url(url: str) -> None:
    parsed = urlsplit(url)
    host = (parsed.hostname or "").lower()
    allowed = (
        host == "www.googleapis.com"
        or host == "googleapis.com"
        or host == "oauth2.googleapis.com"
        or host == "googleusercontent.com"
        or host.endswith(".googleapis.com")
        or host.endswith(".googleusercontent.com")
    )
    if parsed.scheme != "https" or not allowed:
        raise DriveApiError("Google Drive request failed.")


def refresh_access_token(refresh_token: str) -> dict:
    try:
        response = requests.post(
            TOKEN_URL,
            data={
                "client_id": GOOGLE_CLIENT_ID,
                "client_secret": GOOGLE_CLIENT_SECRET,
                "refresh_token": refresh_token,
                "grant_type": "refresh_token",
            },
            timeout=(10, 30),
        )
    except requests.RequestException as exc:
        raise DriveApiError(
            "Could not reach Google Drive. Try again.",
            http_status=502,
        ) from exc
    if response.status_code != 200:
        logger.warning("Google token refresh failed status=%s", response.status_code)
        raise DriveApiError(
            "Google Drive access expired. Sign in again.",
            http_status=409,
        )
    try:
        payload = response.json()
    except ValueError as exc:
        raise DriveApiError(
            "Google Drive access expired. Sign in again.",
            http_status=409,
        ) from exc
    if not isinstance(payload, dict) or not isinstance(payload.get("access_token"), str):
        raise DriveApiError(
            "Google Drive access expired. Sign in again.",
            http_status=409,
        )
    return payload


def access_token_for_user(user_id: int) -> str:
    connection = OAuthConnection.for_user(user_id=user_id, provider=PROVIDER_GOOGLE)
    if connection is None or not connection.grants_drive():
        raise DriveApiError(
            "Connect Google Drive and try again.",
            http_status=409,
        )
    try:
        refresh_token = decrypt_secret(connection.encrypted_refresh_token)
    except TokenCryptoError as exc:
        logger.warning("Could not decrypt Google refresh token user_id=%s", user_id)
        raise DriveApiError(
            "Connect Google Drive and try again.",
            http_status=409,
        ) from exc
    payload = refresh_access_token(refresh_token)
    rotated = payload.get("refresh_token")
    if isinstance(rotated, str) and rotated and rotated != refresh_token:
        connection.encrypted_refresh_token = encrypt_secret(rotated)
        scope = payload.get("scope")
        if isinstance(scope, str) and scope.strip():
            connection.scopes = scope.strip()
        connection.updated_at = _utcnow()
        try:
            db.session.commit()
        except Exception:
            db.session.rollback()
            logger.exception(
                "Failed to store rotated Google refresh token user_id=%s", user_id
            )
            raise DriveApiError(
                "Could not refresh Google Drive access.",
                http_status=502,
            )
    access_token = payload.get("access_token")
    if not isinstance(access_token, str) or not access_token:
        raise DriveApiError(
            "Google Drive access expired. Sign in again.",
            http_status=409,
        )
    return access_token


class DriveClient:
    """Drive API v3 calls for one access token. Refreshes once on HTTP 401."""

    def __init__(self, access_token: str, refresher) -> None:
        self._access_token = access_token
        self._refresher = refresher
        self._session = requests.Session()

    def close(self) -> None:
        self._session.close()

    def get_file(self, file_id: str) -> dict:
        file_id = self._require_id(file_id)
        response = self._request(
            "GET",
            f"{DRIVE_FILES_URL}/{quote(file_id, safe='')}",
            params={
                "fields": "id,name,mimeType,size,shortcutDetails(targetId,targetMimeType)",
                "supportsAllDrives": "true",
            },
            timeout=(10, 30),
        )
        return self._json(response)

    def list_children(self, folder_id: str, *, limit: int) -> list[dict]:
        folder_id = self._require_id(folder_id)
        collected: list[dict] = []
        page_token: Optional[str] = None
        while True:
            params = {
                "q": f"'{folder_id}' in parents and trashed = false",
                "fields": (
                    "nextPageToken,files(id,name,mimeType,size,"
                    "shortcutDetails(targetId,targetMimeType))"
                ),
                "pageSize": "100",
                "supportsAllDrives": "true",
                "includeItemsFromAllDrives": "true",
            }
            if page_token:
                params["pageToken"] = page_token
            response = self._request(
                "GET",
                DRIVE_FILES_URL,
                params=params,
                timeout=(10, 30),
            )
            payload = self._json(response)
            files = payload.get("files")
            if isinstance(files, list):
                for item in files:
                    if isinstance(item, dict):
                        collected.append(item)
                        if len(collected) > limit:
                            raise DriveApiError(
                                "That selection has more than 500 items."
                            )
            token = payload.get("nextPageToken")
            if not isinstance(token, str) or not token:
                return collected
            if len(token) > 2048 or any(char in token for char in "\r\n"):
                raise DriveApiError("Google Drive request failed.")
            page_token = token

    def open_download(
        self,
        file_id: str,
        *,
        export_mime: Optional[str] = None,
    ) -> Response:
        file_id = self._require_id(file_id)
        if export_mime:
            url = f"{DRIVE_FILES_URL}/{quote(file_id, safe='')}/export"
            params = {"mimeType": export_mime}
        else:
            url = f"{DRIVE_FILES_URL}/{quote(file_id, safe='')}"
            params = {"alt": "media", "supportsAllDrives": "true"}
        response = self._request(
            "GET",
            url,
            params=params,
            timeout=(10, 180),
            stream=True,
        )
        if response.status_code != 200:
            try:
                self._raise(response)
            finally:
                response.close()
        return response

    def _require_id(self, file_id: str) -> str:
        if not is_drive_file_id(file_id):
            raise DriveApiError("That Drive file is no longer available.")
        return file_id

    def _request(
        self,
        method: str,
        url: str,
        *,
        params: Optional[dict],
        timeout,
        stream: bool = False,
    ) -> Response:
        delay = 1.0
        refreshed = False
        response: Optional[Response] = None
        for attempt in range(4):
            response = self._send(method, url, params=params, timeout=timeout, stream=stream)
            if response.status_code == 401 and not refreshed:
                response.close()
                self._access_token = self._refresher()
                refreshed = True
                continue
            if response.status_code in (429, 500, 502, 503, 504) and attempt < 3:
                response.close()
                time.sleep(delay)
                delay *= 2
                continue
            return response
        if response is None:
            raise DriveApiError("Google Drive request failed.")
        return response

    def _send(
        self,
        method: str,
        url: str,
        *,
        params: Optional[dict],
        timeout,
        stream: bool,
    ) -> Response:
        current = url
        current_params = params
        for _ in range(_MAX_REDIRECTS):
            _assert_google_url(current)
            try:
                response = self._session.request(
                    method,
                    current,
                    params=current_params,
                    headers={"Authorization": f"Bearer {self._access_token}"},
                    timeout=timeout,
                    stream=stream,
                    allow_redirects=False,
                )
            except requests.RequestException as exc:
                raise DriveApiError(
                    "Could not reach Google Drive. Try again.",
                ) from exc
            if response.status_code not in (301, 302, 303, 307, 308):
                return response
            location = response.headers.get("Location")
            status = response.status_code
            response.close()
            if not location:
                raise DriveApiError("Google Drive request failed.")
            current = urljoin(current, location)
            current_params = None
            if status == 303:
                method = "GET"
        raise DriveApiError("Google Drive request failed.")

    def _json(self, response: Response) -> dict:
        try:
            if response.status_code != 200:
                self._raise(response)
            try:
                payload = response.json()
            except ValueError as exc:
                raise DriveApiError("Google Drive request failed.") from exc
        finally:
            response.close()
        if not isinstance(payload, dict):
            raise DriveApiError("Google Drive request failed.")
        return payload

    def _raise(self, response: Response) -> None:
        logger.warning("Google Drive API status=%s", response.status_code)
        if response.status_code == 404:
            raise DriveApiError("That Drive file is no longer available.")
        if response.status_code in (401, 403):
            raise DriveApiError("Google Drive denied access to that file.")
        raise DriveApiError("Google Drive request failed.")
