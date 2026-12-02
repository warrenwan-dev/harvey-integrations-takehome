# Agent instructions

Project conventions for this repo. These apply to Cursor and Claude agents.

Cursor project rules in `.cursor/rules/` apply to Claude as well. Claude Code does not auto-load those files, so they are imported here:

@.cursor/rules/backend-architecture.mdc
@.cursor/rules/frontend-architecture.mdc

## Backend architecture

Keep Flask split into four layers. Do not put new tables, routes, or DB calls in `backend/app.py`.

### `backend/app.py`

Server setup only: env loading, Flask app construction, config, CORS, OAuth client registration, DB init, blueprint registration, and static frontend serving. No API route handlers.

### Models — one table per file

Each SQLAlchemy table lives in its own module under `backend/models/`. The `users` table lives in `backend/models/users.py`. Import models from `backend/models/`. Do not add tables to a single `backend/models.py`.

### Routes — HTTP definitions only

All API endpoints are defined in `backend/routes.py`. The routes layer is purely for HTTP endpoint definition: URL, method, and wiring to a handler. Routes must not parse request bodies, touch the session beyond passing control, or call models / the database.

### Handlers — parse input, talk to models, return responses

Every route has a corresponding function under `backend/handlers/`. The handler layer:

- Parses the input payload (query, JSON body, session, OAuth callback args)
- Calls models / the database
- Returns the appropriate HTTP response (`jsonify`, `redirect`, status tuples)

Never call the model or database from `backend/routes.py` or `backend/app.py`.
