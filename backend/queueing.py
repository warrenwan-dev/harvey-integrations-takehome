"""RQ connection shared by the web process and the worker.

Local development sets REDIS_URL to the Compose Redis service.
Production sets REDIS_URL to Upstash Redis (a Fly secret).
"""

from __future__ import annotations

import os
from pathlib import Path
from typing import Optional

from dotenv import load_dotenv
from redis import Redis
from rq import Queue

load_dotenv(Path(__file__).resolve().parent.parent / ".env")
load_dotenv(Path(__file__).resolve().parent / ".env")

# One queue until a job needs its own retries, priority, or time budget.
QUEUE_NAME = "default"


def redis_url() -> str:
    return os.environ.get("REDIS_URL", "").strip()


def redis_connection() -> Optional[Redis]:
    url = redis_url()
    if not url:
        return None
    return Redis.from_url(url)


def get_queue() -> Queue:
    """Queue used to enqueue importable callables. The worker process runs them."""
    connection = redis_connection()
    if connection is None:
        raise RuntimeError("REDIS_URL is not set.")
    return Queue(QUEUE_NAME, connection=connection)
