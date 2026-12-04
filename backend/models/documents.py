"""documents table. A row is a directory or a file owned by its creator."""

from __future__ import annotations

from datetime import datetime, timezone
from typing import Optional

from sqlalchemy import (
    BigInteger,
    CheckConstraint,
    DateTime,
    ForeignKey,
    Index,
    String,
    UniqueConstraint,
    case,
    select,
    text,
)
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Mapped, mapped_column

from db import db
from fuzzy_name import rank_by_fuzzy_name

KIND_DIRECTORY = "directory"
KIND_FILE = "file"
MAX_NAME_LENGTH = 255
MAX_FOLDER_NAME_LENGTH = 80


class DuplicateDocumentName(Exception):
    """A live sibling with this name already exists for the creator."""


def _utcnow() -> datetime:
    return datetime.now(timezone.utc)


def validate_document_name(name: str) -> str:
    cleaned = name.strip()
    if (
        not cleaned
        or len(cleaned) > MAX_NAME_LENGTH
        or "/" in cleaned
        or "\\" in cleaned
    ):
        raise ValueError("invalid document name")
    return cleaned


class Document(db.Model):
    __tablename__ = "documents"
    __table_args__ = (
        UniqueConstraint("storage_key", name="uq_documents_storage_key"),
        CheckConstraint(
            "kind IN ('directory', 'file')",
            name="ck_documents_kind",
        ),
        CheckConstraint(
            "(kind = 'directory' AND storage_key IS NULL) OR "
            "(kind = 'file' AND storage_key IS NOT NULL)",
            name="ck_documents_storage_key_kind",
        ),
        Index(
            "uq_documents_live_sibling_name",
            "created_by",
            text("COALESCE(parent_id, 0)"),
            "name",
            unique=True,
            postgresql_where=text("deleted_at IS NULL"),
        ),
    )

    id: Mapped[int] = mapped_column(primary_key=True)
    parent_id: Mapped[Optional[int]] = mapped_column(
        ForeignKey("documents.id"),
        index=True,
    )
    created_by: Mapped[int] = mapped_column(
        ForeignKey("users.id"),
        index=True,
        nullable=False,
    )
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True),
        nullable=False,
    )
    updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True),
        nullable=False,
    )
    deleted_at: Mapped[Optional[datetime]] = mapped_column(DateTime(timezone=True))
    name: Mapped[str] = mapped_column(String(MAX_NAME_LENGTH), nullable=False)
    kind: Mapped[str] = mapped_column(String(16), nullable=False)
    storage_key: Mapped[Optional[str]] = mapped_column(String(32))
    content_type: Mapped[Optional[str]] = mapped_column(String(255))
    size_bytes: Mapped[Optional[int]] = mapped_column(BigInteger)

    def to_public_dict(self) -> dict[str, str | int | None]:
        return {
            "id": self.id,
            "parent_id": self.parent_id,
            "name": self.name,
            "kind": self.kind,
            "content_type": self.content_type,
            "size_bytes": self.size_bytes,
            "created_by": self.created_by,
            "created_at": self.created_at.isoformat(),
            "updated_at": self.updated_at.isoformat(),
            "deleted_at": self.deleted_at.isoformat() if self.deleted_at else None,
        }

    @classmethod
    def get_live(
        cls,
        *,
        document_id: int,
        created_by: int,
    ) -> Optional[Document]:
        return db.session.scalar(
            select(cls).where(
                cls.id == document_id,
                cls.created_by == created_by,
                cls.deleted_at.is_(None),
            )
        )

    @classmethod
    def list_children(
        cls,
        *,
        created_by: int,
        parent_id: Optional[int],
        limit: int,
        offset: int,
        name_query: Optional[str] = None,
    ) -> list[Document]:
        parent_clause = (
            cls.parent_id.is_(None)
            if parent_id is None
            else cls.parent_id == parent_id
        )
        directory_first = case((cls.kind == KIND_DIRECTORY, 0), else_=1)
        statement = select(cls).where(
            cls.created_by == created_by,
            cls.deleted_at.is_(None),
            parent_clause,
        )
        query = (name_query or "").strip()
        if query:
            # Rank every name in this folder, then page the matches. A SQL
            # LIMIT would hide matches that sit past the current page.
            rows = list(db.session.scalars(statement))
            ranked = rank_by_fuzzy_name(
                rows,
                query,
                name_of=lambda document: document.name,
                tie_key=lambda document: (
                    0 if document.kind == KIND_DIRECTORY else 1,
                    document.name.casefold(),
                    document.id,
                ),
            )
            return ranked[offset : offset + limit]
        return list(
            db.session.scalars(
                statement.order_by(directory_first, cls.name, cls.id)
                .limit(limit)
                .offset(offset)
            )
        )

    @classmethod
    def create_directory(
        cls,
        *,
        created_by: int,
        parent_id: Optional[int],
        name: str,
    ) -> Document:
        now = _utcnow()
        document = cls(
            parent_id=parent_id,
            created_by=created_by,
            created_at=now,
            updated_at=now,
            name=name,
            kind=KIND_DIRECTORY,
        )
        return cls._commit_new(document)

    @classmethod
    def create_file(
        cls,
        *,
        created_by: int,
        parent_id: Optional[int],
        name: str,
        storage_key: str,
        content_type: Optional[str],
        size_bytes: int,
    ) -> Document:
        now = _utcnow()
        document = cls(
            parent_id=parent_id,
            created_by=created_by,
            created_at=now,
            updated_at=now,
            name=name,
            kind=KIND_FILE,
            storage_key=storage_key,
            content_type=content_type,
            size_bytes=size_bytes,
        )
        return cls._commit_new(document)

    @classmethod
    def _commit_new(cls, document: Document) -> Document:
        db.session.add(document)
        try:
            db.session.commit()
        except IntegrityError as exc:
            db.session.rollback()
            if "uq_documents_live_sibling_name" in str(exc):
                raise DuplicateDocumentName from exc
            raise
        return document

    @classmethod
    def delete(cls, *, document_id: int, created_by: int) -> Optional[list[str]]:
        """Hard-delete a document and its descendants.

        Returns storage keys for deleted files so callers can remove bytes
        from disk, or None if the document was missing / already gone.
        """
        result = db.session.execute(
            text(
                """
                WITH RECURSIVE tree AS (
                    SELECT id, ARRAY[id] AS path
                    FROM documents
                    WHERE id = :document_id
                      AND created_by = :created_by
                      AND deleted_at IS NULL
                    UNION ALL
                    SELECT child.id, tree.path || child.id
                    FROM documents AS child
                    JOIN tree ON child.parent_id = tree.id
                    WHERE child.created_by = :created_by
                      AND child.deleted_at IS NULL
                      AND NOT child.id = ANY(tree.path)
                )
                DELETE FROM documents
                WHERE id IN (SELECT id FROM tree)
                RETURNING storage_key
                """
            ),
            {
                "document_id": document_id,
                "created_by": created_by,
            },
        )
        # Directories return NULL storage_key; an empty list means not found.
        returned = result.scalars().all()
        if not returned:
            db.session.rollback()
            return None
        db.session.commit()
        return [key for key in returned if key]
