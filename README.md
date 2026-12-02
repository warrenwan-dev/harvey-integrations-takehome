# harvey-integrations-takehome

Full-stack starter with a Next.js app and a Python API.

| Path | Stack | URL |
| --- | --- | --- |
| `frontend` | Next.js (App Router) | http://localhost:3000 |
| `backend` | Flask with asyncio views | http://127.0.0.1:8000 |
| `postgres` | PostgreSQL 16 (Compose) | localhost:5433 |
| `redis` | Redis 7 locally, Upstash Redis on Fly | localhost:6380 |

The homepage calls `GET /api/health` and can sign in with Google. In local development, the Next.js server proxies `/api` to Flask. In Docker, Flask serves the built frontend and the API on one origin. Google users are stored in PostgreSQL via SQLAlchemy; schema changes go through Alembic.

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

## Google OAuth

Sign-in uses Google’s authorization-code flow. Flask handles `/api/auth/google` and `/api/auth/google/callback`. Register those callback URLs in Google Cloud before testing.

### 1. Create a Google Cloud project

1. Open [Google Cloud Console](https://console.cloud.google.com/) and create or select a project.
2. Go to **APIs & Services → OAuth consent screen**.
3. Choose **External** (or **Internal** on Google Workspace).
4. Set an app name, user support email, and developer contact.
5. Add the scopes `openid`, `.../auth/userinfo.email`, and `.../auth/userinfo.profile`.
6. If the app is in **Testing**, add your Google account under **Test users**.

### 2. Create an OAuth client

1. Go to **APIs & Services → Credentials → Create credentials → OAuth client ID**.
2. Application type: **Web application**.
3. Add **Authorized JavaScript origins**:

   | Environment | Origin |
   | --- | --- |
   | Local Next.js | `http://localhost:3000` |
   | Local Next.js | `http://127.0.0.1:3000` |
   | Docker Compose | `http://localhost:8000` |
   | Docker Compose | `http://127.0.0.1:8000` |
   | Fly.io | `https://harvey-integrations-takehome.fly.dev` |

4. Add **Authorized redirect URIs** (these are the callback URLs the app uses):

   | Environment | Callback URL |
   | --- | --- |
   | Local Next.js | `http://localhost:3000/api/auth/google/callback` |
   | Local Next.js | `http://127.0.0.1:3000/api/auth/google/callback` |
   | Docker Compose | `http://localhost:8000/api/auth/google/callback` |
   | Docker Compose | `http://127.0.0.1:8000/api/auth/google/callback` |
   | Fly.io | `https://harvey-integrations-takehome.fly.dev/api/auth/google/callback` |

Google only allows `http://` for localhost / `127.0.0.1`. Fly must use `https://`.

5. Copy the **Client ID** and **Client secret**.

### 3. Configure the app

Local and Docker (repo-root `.env`):

```bash
GOOGLE_CLIENT_ID=...
GOOGLE_CLIENT_SECRET=...
SECRET_KEY=a-long-random-string
APP_ORIGIN=http://localhost:3000
```

For Docker Compose, set `APP_ORIGIN=http://127.0.0.1:8000`. Fly already sets `APP_ORIGIN` in `fly.toml`. Store secrets on Fly with:

```bash
fly secrets set \
  GOOGLE_CLIENT_ID=... \
  GOOGLE_CLIENT_SECRET=... \
  SECRET_KEY=...
```

`DATABASE_URL` is not set by hand in production. See **Fly.io**.

## Fly.io

Production app: [https://harvey-integrations-takehome.fly.dev](https://harvey-integrations-takehome.fly.dev)

Postgres is [Fly Managed Postgres](https://fly.io/mpg) on the Developer plan (`harvey-integrations-takehome-db` in `sjc`). Attach writes a `DATABASE_URL` secret onto the app. The backend rewrites `postgres://` / `postgresql://` to `postgresql+psycopg://` for SQLAlchemy and runs `alembic upgrade head` on boot.

```bash
fly mpg create --plan Dev-256 --name harvey-integrations-takehome-db --region sjc --org personal
fly mpg attach <cluster-id> -a harvey-integrations-takehome
fly deploy
```

`fly mpg list -o personal` shows the cluster. `fly mpg connect <cluster-id>` opens `psql`.

Redis is [Upstash Redis](https://fly.io/docs/reference/redis/) provisioned through Fly (`harvey-integrations-takehome-redis` in `sjc`, pay-as-you-go, eviction disabled). `fly redis create` prints a `redis://` URL that only resolves on Fly's private network. Store it as `REDIS_URL`. The `worker` process in `fly.toml` runs `python /app/worker.py` against that URL; local development keeps using Compose Redis.

```bash
fly redis create \
  --plan Pay-as-you-go \
  --name harvey-integrations-takehome-redis \
  --region sjc \
  --org personal \
  --no-replicas \
  --disable-eviction \
  --enable-prodpack=false
fly secrets set REDIS_URL="<url printed by fly redis status>" -a harvey-integrations-takehome
fly deploy
```

`fly redis list -o personal` shows the database. `fly redis status harvey-integrations-takehome-redis` prints the private URL. `fly redis connect` opens `redis-cli` through a local proxy. The worker machine stays running; it is not part of the HTTP service that scales to zero.

## Install note

`@babel/core@7.29.17` depends on a few `@babel/*` releases that are not on npm. `frontend/package.json` overrides those packages to the newest published 7.x versions so `npm install` can finish.
