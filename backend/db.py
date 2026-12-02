"""SQLAlchemy setup shared by Flask and Alembic."""

from __future__ import annotations

import os
from pathlib import Path
from urllib.parse import urlsplit, urlunsplit

from dotenv import load_dotenv
from flask_sqlalchemy import SQLAlchemy
from sqlalchemy.orm import DeclarativeBase

load_dotenv(Path(__file__).resolve().parent.parent / ".env")
load_dotenv(Path(__file__).resolve().parent / ".env")


def sqlalchemy_database_url(raw: str) -> str:
    """Use the psycopg3 dialect. Fly MPG attach sets postgres:// or postgresql://."""
    raw = raw.strip()
    if not raw:
        return ""
    parsed = urlsplit(raw)
    scheme = parsed.scheme
    if scheme in ("postgres", "postgresql", "postgresql+psycopg2"):
        scheme = "postgresql+psycopg"
    query = parsed.query
    host = parsed.hostname or ""
    if "flympg.net" in host and "sslmode=" not in query:
        query = f"{query}&sslmode=require" if query else "sslmode=require"
    return urlunsplit((scheme, parsed.netloc, parsed.path, query, parsed.fragment))


DATABASE_URL = sqlalchemy_database_url(os.environ.get("DATABASE_URL", ""))


class Base(DeclarativeBase):
    pass


db = SQLAlchemy(model_class=Base)


def database_enabled() -> bool:
    return bool(DATABASE_URL)
