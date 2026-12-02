#!/bin/sh
set -e

if [ -n "$DATABASE_URL" ]; then
  alembic upgrade head
fi

exec flask --app app run --host 0.0.0.0 --port 8000
