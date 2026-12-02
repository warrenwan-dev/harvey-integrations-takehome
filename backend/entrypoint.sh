#!/bin/sh
set -e

if [ -n "$DATABASE_URL" ]; then
  alembic upgrade head
fi

# Fly sets START_WORKER=1 so this machine both serves HTTP and runs jobs.
# The worker writes Drive downloads under UPLOAD_DIR, which the API reads.
# Compose leaves this unset and runs python worker.py in its own container.
if [ "$START_WORKER" = "1" ]; then
  echo "Starting RQ worker"
  python /app/worker.py &
fi

exec flask --app app run --host 0.0.0.0 --port 8000
