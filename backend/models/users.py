"""users table."""

from __future__ import annotations

from datetime import datetime, timezone
from typing import Optional

from sqlalchemy import DateTime, String, Text, select
from sqlalchemy.orm import Mapped, mapped_column, relationship

from db import db


def _utcnow() -> datetime:
    return datetime.now(timezone.utc)


class User(db.Model):
    __tablename__ = "users"

    id: Mapped[int] = mapped_column(primary_key=True)
    google_sub: Mapped[str] = mapped_column(String(255), unique=True, index=True)
    email: Mapped[Optional[str]] = mapped_column(String(255), index=True)
    name: Mapped[Optional[str]] = mapped_column(String(255))
    picture: Mapped[Optional[str]] = mapped_column(Text)
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True),
        default=_utcnow,
        nullable=False,
    )
    last_login_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True),
        default=_utcnow,
        nullable=False,
    )
    oauth_connections: Mapped[list["OAuthConnection"]] = relationship(
        "OAuthConnection",
        back_populates="user",
        cascade="all, delete-orphan",
        passive_deletes=True,
    )
    drive_imports: Mapped[list["DriveImport"]] = relationship(
        "DriveImport",
        back_populates="user",
        cascade="all, delete-orphan",
        passive_deletes=True,
    )

    def to_public_dict(self) -> dict[str, str | int | None]:
        return {
            "id": self.id,
            "email": self.email,
            "name": self.name,
            "picture": self.picture,
        }

    @classmethod
    def upsert_from_google(
        cls,
        *,
        google_sub: str,
        email: Optional[str],
        name: Optional[str],
        picture: Optional[str],
    ) -> User:
        user = db.session.scalar(select(cls).where(cls.google_sub == google_sub))
        now = _utcnow()
        if user is None:
            user = cls(
                google_sub=google_sub,
                email=email,
                name=name,
                picture=picture,
                created_at=now,
                last_login_at=now,
            )
            db.session.add(user)
        else:
            user.email = email
            user.name = name
            user.picture = picture
            user.last_login_at = now
        db.session.commit()
        return user
