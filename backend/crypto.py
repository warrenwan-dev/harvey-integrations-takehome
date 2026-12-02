"""Encrypt OAuth refresh tokens before they are written to the database."""

from __future__ import annotations

import base64
import hashlib

from cryptography.fernet import Fernet, InvalidToken

from config import SECRET_KEY, TOKEN_ENCRYPTION_KEY


class TokenCryptoError(Exception):
    """The ciphertext could not be decrypted with the configured key."""


def _fernet() -> Fernet:
    raw = TOKEN_ENCRYPTION_KEY or SECRET_KEY
    try:
        return Fernet(raw.encode("utf-8"))
    except (TypeError, ValueError):
        digest = hashlib.sha256(raw.encode("utf-8")).digest()
        return Fernet(base64.urlsafe_b64encode(digest))


def encrypt_secret(value: str) -> str:
    if not isinstance(value, str) or not value:
        raise TokenCryptoError("empty secret")
    return _fernet().encrypt(value.encode("utf-8")).decode("ascii")


def decrypt_secret(value: str) -> str:
    try:
        return _fernet().decrypt(value.strip().encode("ascii")).decode("utf-8")
    except (InvalidToken, UnicodeError, ValueError, TypeError) as exc:
        raise TokenCryptoError("could not decrypt secret") from exc
