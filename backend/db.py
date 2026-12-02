"""SQLAlchemy setup shared by Flask and Alembic."""

from __future__ import annotations

import os
from pathlib import Path

from dotenv import load_dotenv
from flask_sqlalchemy import SQLAlchemy
from sqlalchemy.orm import DeclarativeBase

load_dotenv(Path(__file__).resolve().parent.parent / ".env")
load_dotenv(Path(__file__).resolve().parent / ".env")

DATABASE_URL = os.environ.get("DATABASE_URL", "").strip()


class Base(DeclarativeBase):
    pass


db = SQLAlchemy(model_class=Base)


def database_enabled() -> bool:
    return bool(DATABASE_URL)
