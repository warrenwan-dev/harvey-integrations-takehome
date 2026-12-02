"""RQ worker process for the default queue.

Run locally with Redis from Compose:

    docker compose up -d redis
    python worker.py

On Fly this file is the `worker` process. REDIS_URL is the Upstash Redis secret.
"""

from __future__ import annotations

import sys

from rq import Queue, Worker

from queueing import QUEUE_NAME, redis_connection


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

    worker = Worker([Queue(QUEUE_NAME, connection=connection)], connection=connection)
    worker.work(with_scheduler=False, logging_level="INFO")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
