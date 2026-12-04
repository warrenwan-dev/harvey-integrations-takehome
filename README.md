# harvey-integrations-takehome

Solution for [Integrations Takehome](https://docs.google.com/document/d/11IDx_JiIBN3HiM18q4dZpcuMgVWkLaMbcOJqCkUiw6U/edit?tab=t.0#heading=h.k9orgjy684ub)

## Tech stack overview

| Path | Stack | Why |
| --- | --- | --- |
| `frontend` | Next.js (App Router) | Fast React UI with App Router and a static export Flask can serve on one origin. |
| `backend` | Flask API | Lightweight Python API for OAuth, documents, and enqueueing work without a heavy framework. |
| `postgres` | PostgreSQL | Relational ACID store for users, folder trees, OAuth grants, and import status. |
| `redis` | Redis | Job queue for RQ so Drive imports run off the request path. |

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

- **Background worker for drive imports:** Imports can outlive a HTTP timeout depending on the imported documents. Hence doing so inflight request would lock the UI and a variety of failure modes such as a reload or navigation cancels the in-flight request and aborts the download. The API enqueues the job on Redis and returns immediately. Then a RQ worker pulls it, make the appropriate API calls to google, and import the selected files. That keeps imports running if the user leaves the page, and it is how the path scales with more workers, not longer request handlers.

- **Frontend polling for drive import status:** The worker already writes status to Postgres, so the UI only needs to notice when a job finishes. For the MVP that is a short interval poll of `/api/drive/imports`: imports are infrequent, a few seconds of lag is treated as acceptable and a reload already loads the latest rows. A persistent SSE or WebSocket connection would be add additional scope to the MVP and given the single use case for status updates, interval polling is deemed optimal.

- **PostgreSQL selection:** Folders and files are a tree owned by a user (`documents.parent_id`, `documents.created_by`), and given the relational data with unique live sibling names and foreign keys postgres was picked. Additionally it enforces ACID transactions with little overhead. Compared to a NoSQL such as Mongo, it would push the same integrity into application code. Postgres transactions also allows for file versioning later without changing the storage model. Note that file version is out of scope for the MVP.

- **Oauth token storage:** Stored on postgres table `oauth_connections` stores the refresh token only, encrypted. Login can succeed without Drive, and a grant can be revoked or rotated without touching the session. Hence `oauth_connections` stores that grant as its own row (user, provider, scopes, token). The access tokens expire in minutes and the worker mints a short-lived one when it talks to Drive. Storing the access token would add a secret that goes stale immediately and increase security risk. The refresh token on the other hand is encrypted at rest so a database copy is not enough without the secret key.

- **File authorization is owner-only, not a dedicated engine:** Users can only list, preview, download, or delete documents they uploaded (or imported). There is no sharing and no roles, so a policy engine would be unused scope. The session identifies the user and every document query then filters on `documents.created_by`. A document id that belongs to someone else is treated as missing (404). Bytes on disk follow the same split: `UPLOAD_DIR / {user_id} / {storage_key}`, resolved from that owned row rather than a client-supplied path.

- **User sessions persist via a signed cookie:** After Google OAuth, Flask stores the signed-in user on `session["user"]` and marks the session permanent. That payload lives in a client cookie signed with `SECRET_KEY` and not in Redis or Postgres, so there is no server-side session store to run or expire. The cookie is HttpOnly and SameSite=Lax, Secure in production, and lasts seven days. Logout clears the cookie. Drive refresh tokens stay in `oauth_connections` while the session cookie only identifies who is signed in.

### Out of scope (MVP)

- **Object storage:** Files live on the same disk memory as the API as noted in the requirement document.
- **Workers as separate machines:** The worker stays on the same process host as the API because both need that shared disk. Splitting workers out would require a central object storage.
- **Rate limits:** No per-user or per-IP throttling on uploads, Drive imports, or API calls to limit scope and size of the repo for reviewability.
- **Observability metrics:** No latency or traffic metrics (request duration, queue depth, import throughput). Logs and job status in Postgres are the only signals.
- **File versioning:** Each document is a single current file. Prior versions, restore, and a version history are not stored.
- **URL path state:** Folder location lives in client state, not the URL. Navigating into a nested folder and refreshing returns the user to the root.

## Security

- **HttpOnly session cookie:** The cookie is `HttpOnly` and `SameSite=Lax`, and `Secure` in production with `SESSION_COOKIE_SECURE` and HTTPS origin. JavaScript cannot read it, and cross-site POSTs do not send it under Lax.

- **CORS allowlist:** `flask-cors` allows only configured origins (`APP_ORIGIN`, Fly hostname, local dev URLs, and `OAUTH_ALLOWED_ORIGINS`) with credentials. Arbitrary sites cannot call credentialed APIs against this origin.

- **Owner-only authorization:** Document list, preview, download, and delete all filter on `documents.created_by` for the session user. Another user's document id is treated as missing (404). On-disk paths are always `UPLOAD_DIR / {user_id} / {storage_key}` resolved from that owned row, never a client-supplied path.

- **Path traversal defenses:** Upload storage keys must match a fixed hex pattern and are resolved under the user's upload directory (`relative_to` / parent checks). Static frontend assets use `werkzeug.security.safe_join` from Flask so `..` segments cannot escape `FRONTEND_DIR`.

- **Google Drive scope (`drive.readonly`):** The app requests read-only access to the user's entire Drive. A narrower `drive.file` scope would cover individually picked files, but we would not be able to support folder imports. Picking a folder does not grant access to files already inside it, so the worker could not list or download those children. `drive.readonly` is used so folder imports work. It is write-safe as the app cannot create, modify, or delete anything in Drive.

- **Upload size cap:** Flask `MAX_CONTENT_LENGTH` is 50 MiB so oversized bodies are rejected before handlers buffer them.

- **Parameterized queries:** Document and auth data access goes through SQLAlchemy / bound SQL parameters rather than string-built queries, which avoids classic SQL injection on those paths.

## Hosting

The app is hosted on Fly.io at [https://harvey-integrations-takehome.fly.dev](https://harvey-integrations-takehome.fly.dev).

The API and the worker run on one machine so they share a disk for uploaded files. That single-machine layout is how file storage works for the MVP. Postgres is the main store. Redis is used by the worker.

## Setup Instructions

To run the app locally, I recommend using docker compose via:
```bash
docker compose up --build
```

Then open http://localhost:8000.

See [LOCAL_DEVELOPMENT.md](./LOCAL_DEVELOPMENT.md) for more detail regarding docker compose, backend, migrations, Next.js, and related local setup.
