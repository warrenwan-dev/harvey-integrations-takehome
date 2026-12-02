# harvey-integrations-takehome

Full-stack starter with a Next.js app and a Python API.

| Path | Stack | URL |
| --- | --- | --- |
| `frontend` | Next.js (App Router) | http://localhost:3000 |
| `backend` | Flask with asyncio views | http://127.0.0.1:8000 |
| `postgres` | PostgreSQL 16 (Compose) | localhost:5433 |
| `redis` | Redis 7 (Compose) | localhost:6380 |

The homepage calls `GET /api/health` and can sign in with Google. In local development, the Next.js server proxies `/api` to Flask. In Docker, Flask serves the built frontend and the API on one origin. Schema changes go through Alembic.

## Hosting

The app is hosted on Fly.io at [https://harvey-integrations-takehome.fly.dev](https://harvey-integrations-takehome.fly.dev).

The API and the worker run on one machine so they share a disk for uploaded files. That single-machine layout is how file storage works for the MVP. Postgres is the main store. Redis is used by the worker.

## Docker

Build and start the app, the RQ worker, PostgreSQL, and Redis:

```bash
docker compose up --build
```

Open http://127.0.0.1:8000. The app container waits for Postgres to be healthy, then runs `alembic upgrade head` before starting Flask. Stop it with `docker compose down`. Add `-v` to also delete the database volume.

To run only PostgreSQL and Redis (for local Flask, Alembic, and the RQ worker on the host):

```bash
docker compose up postgres redis
```

## Backend

Requires Python 3.9+.

```bash
cd backend
python3 -m venv .venv
source .venv/bin/activate
pip install -r requirements.txt
```

Copy `.env.example` to `.env` at the repo root, then start Postgres and apply migrations:

```bash
docker compose up -d postgres
cd backend
alembic upgrade head
python app.py
```

The default `DATABASE_URL` is `postgresql+psycopg://app:app@127.0.0.1:5433/app` (Compose publishes Postgres on host port 5433). Async routes need the `flask[async]` extra, which is included in `requirements.txt`. The dev server listens on `127.0.0.1:8000`.

Background jobs use [RQ](https://python-rq.org/). The web process only enqueues; `python worker.py` runs the jobs. Compose publishes Redis on host port 6380 (`REDIS_URL=redis://127.0.0.1:6380/0`) so it does not collide with anything already bound to 6379. From `backend/`:

```bash
python worker.py
```

### Migrations

Alembic lives in `backend/`. Create a revision after changing models:

```bash
cd backend
alembic revision --autogenerate -m "describe the change"
alembic upgrade head
```

Roll back the latest revision with `alembic downgrade -1`.

## Next.js

```bash
cd frontend
npm install
npm run dev
```

The dev server proxies `/api` to Flask. Override that target with `API_PROXY_URL`.

## Install note

`@babel/core@7.29.17` depends on a few `@babel/*` releases that are not on npm. `frontend/package.json` overrides those packages to the newest published 7.x versions so `npm install` can finish.
