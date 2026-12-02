# harvey-integrations-takehome

Full-stack starter with a Next.js app and a Python API.

| Path | Stack | URL |
| --- | --- | --- |
| `frontend` | Next.js (App Router) | http://localhost:3000 |
| `backend` | Flask with asyncio views | http://127.0.0.1:8000 |

The homepage calls `GET /api/health` and shows the result. In local development, the Next.js server proxies `/api` to Flask. In Docker, Flask serves the built frontend and the API on one origin.

## Docker

Build and start the combined app:

```bash
docker compose up --build
```

Open http://127.0.0.1:8000. Stop it with `docker compose down`.

## Backend

Requires Python 3.9+.

```bash
cd backend
python3 -m venv .venv
source .venv/bin/activate
pip install -r requirements.txt
python app.py
```

Async routes need the `flask[async]` extra, which is included in `requirements.txt`. The dev server listens on `127.0.0.1:8000`.

## Next.js

```bash
cd frontend
npm install
npm run dev
```

The dev server proxies `/api` to Flask. Override that target with `API_PROXY_URL`.

## Install note

`@babel/core@7.29.17` depends on a few `@babel/*` releases that are not on npm. `frontend/package.json` overrides those packages to the newest published 7.x versions so `npm install` can finish.
