# harvey-integrations-takehome

## Tech stack

| Path | Stack | URL |
| --- | --- | --- |
| `frontend` | Next.js (App Router) | http://localhost:3000 |
| `backend` | Flask with asyncio views | http://127.0.0.1:8000 |
| `postgres` | PostgreSQL 16 (Compose) | localhost:5433 |
| `redis` | Redis 7 (Compose) | localhost:6380 |

## Architecture

The frontend is served at "/" from the Flask backend. Flask serves as the main API gateway and core functionality app that is backed by PostgreSQL for storing users, documents, OAuth connections, and Drive import (google).

Google sign-in is an OAuth redirect: the API sends the browser to Google, then exchanges the callback code for tokens and stores the user (and Drive refresh token when granted).

Drive imports are background jobs that API enqueues work on Redis, and an RQ worker dequeues it, calls Google APIs, and writes files to a disk shared with the API.

```mermaid
flowchart LR
    UI["Next.js UI"]
    API["Flask API"]
    PG[("PostgreSQL")]
    Redis[("Redis")]
    Worker["RQ Worker"]
    Google["Google OAuth / Drive APIs"]

    UI -->|"HTTP /api"| API
    UI -->|"OAuth redirect"| Google
    API -->|"authorize + token exchange"| Google
    API -->|"users, documents, tokens, imports"| PG
    API -->|"enqueue import jobs"| Redis
    Redis -->|"dequeue"| Worker
    Worker -->|"import status + documents"| PG
    Worker -->|"Drive download"| Google
```

## Design Choices

**Redis + background worker.** Drive downloads can outlive a typical HTTP timeout. Doing that work in the request would also lock the UI: a reload or navigation cancels the in-flight request and aborts the download. The API enqueues the job on Redis and returns immediately; an RQ worker pulls it, talks to Google, and writes files. That keeps imports running if the user leaves the page, and it is how the path scales — more workers, not longer request handlers.

**PostgreSQL over MongoDB.** Folders and files are a tree owned by a user (`documents.parent_id`, `documents.created_by`). That is relational data: unique live sibling names, subtree soft-delete, foreign keys. Postgres enforces those with ACID transactions and little extra machinery; Mongo would push the same integrity into application code. Transactions also leave a low-overhead path to file versioning later (a version row plus a pointer on the document) without changing the storage model.

**`oauth_connections`, refresh token only, encrypted.** A Google user is not the same thing as a Drive grant. Login can succeed without Drive, and a grant can be revoked or rotated without touching the session. `oauth_connections` stores that grant as its own row (user, provider, scopes, token). Only the refresh token is persisted: access tokens expire in minutes, and the worker mints a short-lived one when it talks to Drive. Storing the access token would add a secret that goes stale immediately. The refresh token is encrypted at rest so a database copy is not enough without `TOKEN_ENCRYPTION_KEY` / `SECRET_KEY`.

### Out of scope (MVP)

Purposefully omitted so the MVP could ship with a shared local disk:

- **S3 / object storage.** Files live on disk next to the API. Persistent object storage (S3 or equivalent) would be the next step for durability and multi-machine deploys.
- **Workers as separate machines.** The worker stays on the same process host as the API because both need that shared disk. Splitting workers out waits on object storage.
- **Rate limits.** No per-user or per-IP throttling on uploads, Drive imports, or API calls.
- **Observability metrics.** No latency or traffic metrics (request duration, queue depth, import throughput). Logs and job status in Postgres are the only signals.

## Hosting

The app is hosted on Fly.io at [https://harvey-integrations-takehome.fly.dev](https://harvey-integrations-takehome.fly.dev).

The API and the worker run on one machine so they share a disk for uploaded files. That single-machine layout is how file storage works for the MVP. Postgres is the main store. Redis is used by the worker.

## Setup Instructions

To run the app locally, I recommend using docker compose via:
```bash
docker compose up --build
```

Then open http://localhost:8000. See [LOCAL_DEVELOPMENT.md](./LOCAL_DEVELOPMENT.md) for Docker Compose, backend, migrations, Next.js, and related setup.
