# Shades — Backend

Backend API and background workers for **Shades**, a social platform that shows the world through category lenses (Music, Cinema, Books, Hobbies & Travel, Mood).

## Docs

- [Product specification](../docs/PRODUCT.md)
- [Backend architecture](../docs/BACKEND_ARCHITECTURE.md)
- [Frontend architecture](../docs/FRONTEND_ARCHITECTURE.md)

## Getting Started

### Prerequisites

- Node.js **20+**
- MongoDB (local or remote — connection string in `MONGO_URI`)
- Redis (local or remote — connection string in `REDIS_URL`)

### Install

```bash
cd backend
npm install
cp .env.example .env   # then fill in real values
```

### Run

The backend has **two entry points** that run as separate processes.

```bash
# HTTP API
npm run dev

# BullMQ workers (separate terminal)
npm run worker:dev

# Or run both side-by-side
npm run dev:all
```

The API will be available at `http://localhost:5000`. Health check: `GET /api/v1/health`.

### Production

```bash
npm start        # HTTP API
npm run worker   # Workers
```

## Testing the API

A live Postman collection lives at [`postman/`](./postman):

- [`postman/shades-api.postman_collection.json`](./postman/shades-api.postman_collection.json) — every endpoint from [docs/BACKEND_ARCHITECTURE.md §15](../docs/BACKEND_ARCHITECTURE.md), organised into folders by module
- [`postman/shades-local.postman_environment.json`](./postman/shades-local.postman_environment.json) — `base_url` + variable scaffolding for local dev

To use:

1. Import `postman/shades-api.postman_collection.json` and `postman/shades-local.postman_environment.json` into Postman.
2. Select the **Shades — Local** environment.
3. Run requests in any order — `Auth → Register` (or `Login`) has a test script that automatically saves your JWT to `{{token}}` and your id to `{{user_id}}`, so every subsequent authenticated request just works.

The collection is **auto-maintained** — it reflects the current state of the API and is updated in the same commit as any route change. Don't edit it inside Postman; edit the JSON and commit.
