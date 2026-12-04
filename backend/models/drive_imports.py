"""drive_imports table. One row is a file or folder the user picked."""

from __future__ import annotations

from datetime import datetime, timezone
from typing import Optional

from sqlalchemy import (
    CheckConstraint,
    DateTime,
    ForeignKey,
    Index,
    String,
    Text,
    select,
    update,
)
from sqlalchemy.orm import Mapped, mapped_column, relationship

from db import db

STATUS_QUEUED = "queued"
STATUS_IMPORTING = "importing"
STATUS_COMPLETED = "completed"
STATUS_FAILED = "failed"
STATUSES = (
    STATUS_QUEUED,
    STATUS_IMPORTING,
    STATUS_COMPLETED,
    STATUS_FAILED,
)

_ACTIVE = (STATUS_QUEUED, STATUS_IMPORTING)
RECENT_LIMIT = 10


def _utcnow() -> datetime:
    return datetime.now(timezone.utc)


class DriveImport(db.Model):
    __tablename__ = "drive_imports"
    __table_args__ = (
        CheckConstraint(
            "status IN ('queued', 'importing', 'completed', 'failed')",
            name="ck_drive_imports_status",
        ),
        Index("ix_drive_imports_user_created", "user_id", "created_at"),
    )

    id: Mapped[int] = mapped_column(primary_key=True)
    user_id: Mapped[int] = mapped_column(
        ForeignKey("users.id", ondelete="CASCADE"),
        nullable=False,
    )
    parent_id: Mapped[Optional[int]] = mapped_column(
        ForeignKey("documents.id", ondelete="SET NULL"),
    )
    google_file_id: Mapped[str] = mapped_column(String(128), nullable=False)
    name: Mapped[str] = mapped_column(String(255), nullable=False)
    mime_type: Mapped[Optional[str]] = mapped_column(String(255))
    status: Mapped[str] = mapped_column(String(16), nullable=False)
    error: Mapped[Optional[str]] = mapped_column(Text)
    document_id: Mapped[Optional[int]] = mapped_column(
        ForeignKey("documents.id", ondelete="SET NULL"),
    )
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True),
        nullable=False,
    )
    updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True),
        nullable=False,
    )
    user: Mapped["User"] = relationship("User", back_populates="drive_imports")

    def to_public_dict(self) -> dict[str, str | int | None]:
        return {
            "id": self.id,
            "parent_id": self.parent_id,
            "google_file_id": self.google_file_id,
            "name": self.name,
            "mime_type": self.mime_type,
            "status": self.status,
            "error": self.error,
            "document_id": self.document_id,
            "created_at": self.created_at.isoformat(),
            "updated_at": self.updated_at.isoformat(),
        }

    @classmethod
    def list_recent(cls, *, user_id: int, limit: int = RECENT_LIMIT) -> list[DriveImport]:
        return list(
            db.session.scalars(
                select(cls)
                .where(cls.user_id == user_id)
                .order_by(cls.created_at.desc(), cls.id.desc())
                .limit(limit)
            )
        )

    @classmethod
    def list_queued(cls) -> list[DriveImport]:
        return list(
            db.session.scalars(select(cls).where(cls.status == STATUS_QUEUED).order_by(cls.id))
        )

    @classmethod
    def claim(cls, import_id: int) -> bool:
        """Move queued -> importing. False when another worker already took it."""
        result = db.session.execute(
            update(cls)
            .where(cls.id == import_id, cls.status == STATUS_QUEUED)
            .values(status=STATUS_IMPORTING, error=None, updated_at=_utcnow())
        )
        db.session.commit()
        return result.rowcount == 1

    @classmethod
    def note_progress(
        cls,
        import_id: int,
        *,
        name: str,
        mime_type: Optional[str],
    ) -> None:
        db.session.execute(
            update(cls)
            .where(cls.id == import_id, cls.status == STATUS_IMPORTING)
            .values(name=name, mime_type=mime_type, updated_at=_utcnow())
        )
        db.session.commit()

    @classmethod
    def settle(
        cls,
        import_id: int,
        *,
        status: str,
        error: Optional[str] = None,
        document_id: Optional[int] = None,
        name: Optional[str] = None,
        mime_type: Optional[str] = None,
    ) -> None:
        if status not in (STATUS_COMPLETED, STATUS_FAILED):
            raise ValueError("invalid drive import status")
        values: dict[str, object] = {
            "status": status,
            "error": error[:4000] if error else None,
            "updated_at": _utcnow(),
        }
        if document_id is not None:
            values["document_id"] = document_id
        if name is not None:
            values["name"] = name[:255]
        if mime_type is not None:
            values["mime_type"] = mime_type[:255]
        db.session.execute(
            update(cls)
            .where(cls.id == import_id, cls.status.in_(_ACTIVE))
            .values(**values)
        )
        db.session.commit()
