"""On-disk bytes for document rows.

The database stores a storage key. The path is always
UPLOAD_DIR / created_by / storage_key, never a client-supplied name.
"""

from __future__ import annotations

import re
from pathlib import Path
from typing import BinaryIO

from config import UPLOAD_DIR

_STORAGE_KEY = re.compile(r"^[0-9a-f]{32}$")


class UnsafeStoragePath(Exception):
    """The storage key would resolve outside that user's upload directory."""


def stored_file_path(created_by: int, storage_key: str) -> Path:
    if isinstance(created_by, bool) or not isinstance(created_by, int) or created_by < 1:
        raise UnsafeStoragePath("invalid creator")
    if not _STORAGE_KEY.fullmatch(storage_key or ""):
        raise UnsafeStoragePath("invalid storage key")
    user_dir = (UPLOAD_DIR / str(created_by)).resolve()
    path = (user_dir / storage_key).resolve()
    if path.parent != user_dir:
        raise UnsafeStoragePath("path escapes upload directory")
    try:
        path.relative_to(UPLOAD_DIR.resolve())
    except ValueError as exc:
        raise UnsafeStoragePath("path escapes upload directory") from exc
    return path


def write_file(created_by: int, storage_key: str, stream: BinaryIO) -> int:
    path = stored_file_path(created_by, storage_key)
    path.parent.mkdir(parents=True, exist_ok=True)
    size = 0
    with path.open("wb") as handle:
        while True:
            chunk = stream.read(1024 * 1024)
            if not chunk:
                break
            handle.write(chunk)
            size += len(chunk)
    return size


def remove_file(created_by: int, storage_key: str) -> None:
    path = stored_file_path(created_by, storage_key)
    try:
        path.unlink()
    except FileNotFoundError:
        return
