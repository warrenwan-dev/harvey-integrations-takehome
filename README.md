# harvey-integrations-takehome

Full-stack starter with two frontends talking to one Python API.

| Path | Stack | URL |
| --- | --- | --- |
| `frontend/next` | Next.js (App Router) | http://localhost:3000 |
| `frontend/react-router` | React Router v7 | http://localhost:5173 |
| `backend` | Flask with asyncio views | http://127.0.0.1:8000 |

Each homepage calls `GET /api/health` and shows the result.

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
cd frontend/next
npm install
npm run dev
```

Override the API origin with `NEXT_PUBLIC_API_URL` (default `http://127.0.0.1:8000`).

## React Router

```bash
cd frontend/react-router
npm install
npm run dev
```

Override the API origin with `VITE_API_URL` (default `http://127.0.0.1:8000`). The dev server uses port `5173`.

## Install note

`@babel/core@7.29.17` depends on a few `@babel/*` releases that are not on npm. Both frontend `package.json` files override those packages to the newest published 7.x versions so `npm install` can finish.
