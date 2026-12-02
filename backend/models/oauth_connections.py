"""oauth_connections table. One row is a user's grant for a provider."""

from __future__ import annotations

from datetime import datetime, timezone
from typing import Optional

from sqlalchemy import DateTime, ForeignKey, String, Text, UniqueConstraint, select
from sqlalchemy.orm import Mapped, mapped_column, relationship

from config import DRIVE_READONLY_SCOPE
from db import db

PROVIDER_GOOGLE = "google"


def _utcnow() -> datetime:
    return datetime.now(timezone.utc)


class OAuthConnection(db.Model):
    __tablename__ = "oauth_connections"
    __table_args__ = (
        UniqueConstraint(
            "user_id",
            "provider",
            name="uq_oauth_connections_user_provider",
        ),
    )

    id: Mapped[int] = mapped_column(primary_key=True)
    user_id: Mapped[int] = mapped_column(
        ForeignKey("users.id", ondelete="CASCADE"),
        nullable=False,
    )
    provider: Mapped[str] = mapped_column(String(32), nullable=False)
    encrypted_refresh_token: Mapped[str] = mapped_column(Text, nullable=False)
    scopes: Mapped[str] = mapped_column(Text, nullable=False)
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True),
        nullable=False,
    )
    updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True),
        nullable=False,
    )
    user: Mapped["User"] = relationship("User", back_populates="oauth_connections")

    def grants_drive(self) -> bool:
        return DRIVE_READONLY_SCOPE in self.scopes.split()

    @classmethod
    def for_user(cls, *, user_id: int, provider: str) -> Optional[OAuthConnection]:
        return db.session.scalar(
            select(cls).where(cls.user_id == user_id, cls.provider == provider)
        )

    @classmethod
    def upsert(
        cls,
        *,
        user_id: int,
        provider: str,
        encrypted_refresh_token: str,
        scopes: str,
    ) -> OAuthConnection:
        now = _utcnow()
        row = cls.for_user(user_id=user_id, provider=provider)
        if row is None:
            row = cls(
                user_id=user_id,
                provider=provider,
                encrypted_refresh_token=encrypted_refresh_token,
                scopes=scopes,
                created_at=now,
                updated_at=now,
            )
            db.session.add(row)
        else:
            row.encrypted_refresh_token = encrypted_refresh_token
            row.scopes = scopes
            row.updated_at = now
        try:
            db.session.commit()
        except Exception:
            db.session.rollback()
            raise
        return row
