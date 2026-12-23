# Phase 10: public site, authentication, and application database

Phase 10 adds a public landing page, Supabase email/password authentication, and a separate PostgreSQL application database. The existing Chinook SQLite database remains the analytics source. The SQL validator, read-only executor, MCP server, agent, router, and evaluation fixtures are unchanged.

## Configure Supabase

Put the project URL and **publishable** key in ignored `frontend/.env` as `NEXT_PUBLIC_SUPABASE_URL` and `NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY`. Put the same project URL and publishable key in ignored `backend/.env` as `SUPABASE_URL` and `SUPABASE_PUBLISHABLE_KEY`. Put the Supabase PostgreSQL connection string in `backend/.env` as `APP_DATABASE_URL`. Keep provider keys, the database password, and any service-role key out of frontend files and Git. Neither application requires a service-role key.

In Supabase Auth URL configuration, set the local site URL to `http://127.0.0.1:3001` and allow these redirect URLs:

- `http://127.0.0.1:3001/auth/callback`
- `http://127.0.0.1:3001/auth/callback?next=/auth/reset-password`

If you use `localhost` instead of `127.0.0.1`, add matching URLs for that hostname as well. Enable email/password sign-in and choose whether email confirmation is required. Configure production email delivery before inviting real users. The signup flow sends users to the confirmation callback; password recovery uses the same callback and then `/auth/reset-password`. No live signup or email delivery was performed during local automated verification.

## Application database migration

Review [`001_application_identity.sql`](../backend/migrations/001_application_identity.sql) and confirm `APP_DATABASE_URL` points to your intended **application** PostgreSQL database. This migration creates `datapilot_profiles`, `datapilot_preferences`, and owner-only RLS policies. It references Supabase `auth.users` and does not touch the analytics SQLite file. The backend also enforces owner IDs in its SQL and does not rely solely on RLS when using a privileged PostgreSQL connection.

The migration is **not run automatically**. When you explicitly choose to apply it, run from `backend`:

```powershell
.\.venv\Scripts\python.exe -m pip install -e '.[dev]'
.\.venv\Scripts\python.exe scripts\migrate_app_db.py --apply
```

The script records applied filenames in the private `datapilot_private.schema_migrations` table and skips them on later runs. It does not print the database URL or password. Do not run it against a production or shared project without reviewing the SQL and making a backup. If the migration is pending, the dashboard remains available after sign-in, but the profile/preferences API returns a sanitized 503.

## Run locally

Backend PowerShell window:

```powershell
cd backend
.\.venv\Scripts\python.exe scripts\setup_database.py
.\.venv\Scripts\python.exe -m uvicorn app.main:app --host 127.0.0.1 --port 8000 --reload
```

Frontend PowerShell window:

```powershell
cd frontend
npm ci
npm run dev
```

Open `http://127.0.0.1:3001`. The landing page is public; `/login`, `/signup`, and `/forgot-password` are public auth pages. `/app` and `/app/*` require a verified cookie session. The Next.js proxy checks Supabase claims and forwards only the verified access token to FastAPI. FastAPI independently checks that token with Supabase Auth on every protected request. Direct requests to `/api/v1/database`, `/api/v1/query`, `/api/v1/agent`, and `/api/v1/account` without a valid bearer token return 401. `/health` remains public; `/metrics` keeps its existing bearer/loopback protection and the Next.js summary route requires a user session.

The application database stores a profile and theme preference under the verified Supabase user UUID. Existing analytics APIs continue using `DATABASE_URL=sqlite:///./data/chinook.sqlite`. Phase 10 does not expose the application database to the agent or support user-selected analytics connections.

## Security and limits

- Supabase session cookies are refreshed by the Next.js Proxy. Protected pages and server routes verify claims again; the proxy alone is not the authorization boundary.
- FastAPI verifies tokens through Supabase Auth's `/auth/v1/user` endpoint. This supports the project's signing-key mode but introduces an external auth request per protected API request. Auth service failure returns 503; invalid/expired tokens return 401.
- Database credentials and provider keys stay server-side. Application database errors return a fixed 503, not connection details. No remote migrations or account creation happen automatically.
- User profiles and preferences are persistent only after the migration is applied. Query history remains browser-session memory, and the analytics allowlist is still process-wide. Per-user analytics connections belong to Phase 11.
- The app is not a production deployment stack. Network, rate-limit, email-delivery, and operational controls need review before public exposure.

## Verification

```powershell
cd backend
.\.venv\Scripts\python.exe -m pytest -q -p no:cacheprovider
.\.venv\Scripts\python.exe -m ruff check .
.\.venv\Scripts\python.exe -m ruff format --check .
.\.venv\Scripts\python.exe -m pip check
cd ../frontend
npm run lint
npm run typecheck
npm test
npm run test:e2e -- --workers=1
npm run build
```

Automated auth tests mock Supabase network calls and the application database. To complete manual live verification after reviewing the migration: sign up with a test email, confirm it, sign in, refresh `/app`, change the theme, sign out, request a password reset, and verify a direct unauthenticated backend analytics request returns 401. Do not use paid provider calls for this check.
