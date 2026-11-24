# Shades — Backend

Backend API and background workers for **Shades**, a live globe of Delhi NCR where people with niche
taste in music, films and books find each other.

## Docs

- [v3 spec (source of truth)](../docs/v3/SHADES_V3_SPEC.md)
- [Agent rules](../docs/v3/AGENT_RULES.md) · [Decisions](../docs/v3/DECISIONS.md) · [Changelog](../docs/v3/CHANGELOG.md)
- Older v1/v2 docs are history only: [archive](../docs/archive/)

## Getting Started

### Prerequisites

- Node.js **20+**
- MongoDB (local or remote — connection string in `MONGO_URI`)
- Redis is only needed for optional background workers in local development.

### Install

```bash
cd backend
npm install
cp .env.example .env   # set JWT_SECRET and any external-service keys you use
npm run db:up           # starts local MongoDB and Redis with Docker Compose
npm run dev:local       # starts the API against the local Mongo database
```

### Run

The backend has **two entry points** that run as separate processes.

```bash
# HTTP API
npm run dev

# Optional legacy BullMQ workers (separate terminal; requires Redis)
npm run worker:dev

# Or run both side-by-side
npm run dev:all
```

The API will be available at `http://localhost:5000`. Health check: `GET /api/v1/health`.
`npm run dev:local` uses local MongoDB and an in-memory Redis-compatible cache and rate limiter, so the API
and event/admin flows work without a Redis daemon. MongoDB is still required; use
the included Compose services or point `MONGO_URI` at your own instance. Workers
remain available for Goodreads, Letterboxd, and embedding jobs, but event discovery
does not need them.

`npm run dev` keeps honoring the `MONGO_URI` from `.env`; this is useful when that
file intentionally points at a shared database. `dev:local` overrides only the
process environment and leaves `.env` unchanged.

### Accounts (v3)

Sign-in is Google or a guest account; there are no passwords. Locally you can either:

- set `GOOGLE_AUTH_MOCK=true` (development only) to test Google sign-in without a real OAuth client, or
- set `GOOGLE_CLIENT_ID` to a real "Web application" OAuth client id.

`npm run seed:demo` creates demo accounts (`isDemo`) that sign in only through the development
"Log in as demo user" picker (`POST /api/v1/auth/dev-login`, which does not exist in production).
After pulling Phase 1, run `npm run migrate:local` once to convert older local accounts.
Migrations refuse non-local databases unless you pass `--allow-remote`.

To grant the first admin locally, sign in with Google, then run:

```bash
npm run admin:promote -- your_username
```

The command refuses to run when `NODE_ENV=production`. Sign in again after
promotion so the frontend receives the updated role.
For an account in the Compose Mongo database, use
`npm run admin:promote:local -- your_username`.

### Production

```bash
npm start        # HTTP API
npm run worker   # Workers
```

## Testing the API

```bash
npm test                       # unit and integration tests (in-memory MongoDB, providers mocked)
npm run lint
node scripts/smoke-auth.js     # end-to-end API smoke test on an in-memory database
node scripts/smoke-demo.js     # checks the running local API against the demo seed
```

The v1 Postman collection is retired (it no longer matched the API): it lives in
[docs/archive/v1/postman](../docs/archive/v1/postman/).
