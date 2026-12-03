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

## Local development

See [LOCAL_DEVELOPMENT.md](./LOCAL_DEVELOPMENT.md) for Docker Compose, backend, migrations, Next.js, and related setup.
