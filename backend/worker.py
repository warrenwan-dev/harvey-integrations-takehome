"""RQ worker process for the default queue.

Google Drive imports are jobs.drive_imports.import_drive_item on this queue.

Run locally with Redis from Compose:

    docker compose up -d redis
    python worker.py

On Fly, entrypoint.sh starts this beside Flask when START_WORKER=1.
Both processes share UPLOAD_DIR on the uploads volume. REDIS_URL is the
Upstash Redis secret.
"""

from __future__ import annotations

import sys

from rq import Queue, SimpleWorker, Worker

from queueing import QUEUE_NAME, redis_connection

_JOB_PATH = "jobs.drive_imports.import_drive_item"
_JOB_TIMEOUT_SECONDS = 30 * 60


def _dispose_inherited_db_connections() -> None:
    """Drop SQLAlchemy pool state inherited across fork().

    RQ's Worker forks a child per job. The child would otherwise reuse the
    parent's DB sockets; psycopg3 then hits DuplicatePreparedStatement on
    later jobs in a multi-folder import batch.
    """
    # Import app so Flask-SQLAlchemy has bound an engine in this process.
    from app import app
    from db import database_enabled, db

    if not database_enabled():
        return
    with app.app_context():
        # close=False: do not close FDs the parent process still owns.
        db.engine.dispose(close=False)


class ForkSafeWorker(Worker):
    """Worker that resets the DB engine after each fork."""

    def perform_job(self, job, queue):
        _dispose_inherited_db_connections()
        return super().perform_job(job, queue)


def _worker_class():
    # macOS framework Python aborts RQ's forked work-horse
    # (objc NSNumber initialize / fork safety). Run jobs in-process locally.
    if sys.platform == "darwin":
        return SimpleWorker
    return ForkSafeWorker


def _requeue_stuck_imports(queue: Queue) -> None:
    from app import app
    from db import db
    from models.drive_imports import DriveImport

    with app.app_context():
        try:
            rows = DriveImport.list_queued()
            for row in rows:
                queue.enqueue(_JOB_PATH, row.id, job_timeout=_JOB_TIMEOUT_SECONDS)
            if rows:
                print(f"Re-queued {len(rows)} Drive import(s) still marked queued.")
        finally:
            db.session.remove()


def main() -> int:
    connection = redis_connection()
    if connection is None:
        print("REDIS_URL is not set.", file=sys.stderr)
        return 1
    try:
        connection.ping()
    except Exception as exc:
        print(f"Redis is not reachable: {exc}", file=sys.stderr)
        return 1

    queue = Queue(QUEUE_NAME, connection=connection)
    try:
        _requeue_stuck_imports(queue)
    except Exception as exc:
        print(f"Could not re-queue stuck Drive imports: {exc}", file=sys.stderr)

    worker = _worker_class()([queue], connection=connection)
    worker.work(with_scheduler=False, logging_level="INFO")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
