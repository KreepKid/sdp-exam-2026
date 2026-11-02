# ARL Telemetry & Control Platform

A monitoring and control dashboard for the Aerospace Research Laboratory (ARL). The platform
ingests live MQTT telemetry, persists it to PostgreSQL, streams it to the browser over Socket.IO,
and provides permission-gated controls, a database-backed alert annunciator, and a historical
replay engine.

Built for the **COMS3011A SDP Exam 2026** (University of the Witwatersrand).

---

## Implemented Services

The platform implements three of the five ARL services, plugging into a shared core shell:

| Service | Coverage |
| --- | --- |
| **RTA** — Radio Telescope Array | Canvas-based scan grid, dish telemetry, replay-backed scan history, scan scheduling and dish commands |
| **MHE** — Mars Habitation Experiment | SVG habitat map, crew vitals, environment trends, room environment, airlock and hydroponics controls |
| **OWT** — On-demand Water Treatment | Left-to-right fluid process diagram, tank capacities, intake, treatment and storage controls |

Shared platform features:

- **Real-time ingestion** — MQTT subscriptions across all services with rolling in-memory latest-state cache.
- **Batched persistence** — telemetry is written in bounded bulk transactions (never one row per sample),
  with idempotent content digests so broker redelivery cannot duplicate history.
- **Global alert annunciator** — persistent alerts with acknowledgement, escalation re-annunciation,
  and resolution requiring a written explanation plus a verified researcher identity.
- **Historical replay** — chronological playback driven by a dedicated Web Worker, with variable speed,
  direction changes and an automatic live-control lockout while replay is active.
- **Researcher-code gated controls** — every sensitive action is verified against the ARL API before any
  MQTT publish occurs.

---

## Architecture

```
ARL services / simulator
        │  MQTT (pub/sub)
        ▼
   MQTT broker ──► Backend CoreShell ──► Prisma batch writer ──► PostgreSQL
                        │
                        ├── MQTT router + service plugins (rta, mhe, owt)
                        ├── AlertService (projection + audit trail)
                        ├── CommandService (verify → publish → track acks)
                        ├── Replay HTTP API (keyset paginated)
                        └── Socket.IO fan-out
                                  │
                                  ▼
                        React frontend (Vite)
                        Core shell + per-service plugins + Web Worker replay clock
```

The backend is a single generic shell: service-specific topic parsing, payload validation and control
catalogues live in plugins, so the core never hard-codes a service.

### Repository layout

```
src/
  backend/            Express + Socket.IO + MQTT + Prisma core shell
    core/             CoreShell, BatchWriter, LatestCache, errors
    mqtt/             Topic router and subscriptions
    services/         Per-service plugins (rta, mhe, owt) and plugin contract
    alerts/           Alert projection and audit trail
    controls/         Command dispatch, verification and ack tracking
    replay/           Replay HTTP API with cursor pagination
    security/         ARL researcher verification client
    prisma/           Prisma schema and SQL migrations
    test/             node:test suites
  frontend/           React 19 + Vite application
    src/core/         Shell, annunciator, sensitive actions, replay engine
    src/services/     Per-service views, models and stores
  shared/             Shared event names and service identifiers
docs/                 ARL service specifications and reference resources
infra/                Mosquitto and nginx configuration
simulator/            ARL simulator bundle (supplied separately by the exam)
```

---

## Requirements

- **Node.js 22+** and npm (npm workspaces are required; `npm ci` is run from the repository root).
- **Podman** with **podman-compose** (Docker Compose also works if you substitute the command).
- **PostgreSQL 16** and an **MQTT broker** — both are provided by `podman-compose.yml` for local use.
- The **ARL API** and **ARL simulator** are external; they are not part of this repository and no mock
  verification or login path exists.

---

## Environment Variables

Configuration is read from a **`.env` file at the repository root**. The backend, the Prisma CLI and
`podman-compose` all read this one file, so a copy is required before a cold start:

```bash
cp .env.example .env
```

`.env` is git-ignored. Never commit real credentials.

### Required

| Variable | Purpose | Example |
| --- | --- | --- |
| `DATABASE_URL` | PostgreSQL connection string used by the backend and Prisma. Must be a `postgres://` or `postgresql://` URL. | `postgresql://arl:arl_dev_only@localhost:5432/arl_monitor?schema=public&connection_limit=10&pool_timeout=10` |
| `ARL_API_URL` | Base URL of the ARL researcher API used to verify researcher codes. Must be `http://` or `https://`. | `http://localhost:8080` |

The backend refuses to start if either is missing or invalid, and configuration errors never echo the
affected values.

### Backend tuning (defaults are correct for local use)

| Variable | Default | Notes |
| --- | --- | --- |
| `PORT` | `3001` | Backend HTTP and Socket.IO port. |
| `FRONTEND_ORIGIN` | `http://localhost:5173` | Allowed CORS and Socket.IO origin. Must match where the UI is served. |
| `MQTT_BROKER_ADDRESS` | `localhost` | Broker hostname (no scheme). |
| `MQTT_BROKER_PORT` | `1883` | Broker port. |
| `MQTT_BROKER_USER` / `MQTT_BROKER_PASSWORD` | empty | Leave blank for an anonymous broker. |
| `MQTT_PROTOCOL` | `mqtt` | `mqtt` or `mqtts`. |
| `MQTT_CLIENT_ID` | `arl-monitor-ingestor` | Must be unique per connection. A duplicate id makes the broker drop the other session — set a distinct id for every broker you share. |
| `ARL_API_TIMEOUT_MS` | `5000` | Verification request timeout (100–30000). |
| `BATCH_INTERVAL_MS` | `5000` | Flush cadence, constrained to 5000–10000 ms. |
| `BATCH_SIZE` | `1000` | Maximum rows per bulk insert (1–5000). |
| `MAX_BUFFER_RECORDS` | `20000` | In-memory record cap before samples are rejected. |
| `MAX_BUFFER_BYTES` | `67108864` | In-memory byte cap (64 MiB). |
| `MAX_MQTT_PAYLOAD_BYTES` | `1048576` | Largest accepted MQTT payload (1 MiB). |

### Container-only overrides

`podman-compose.yml` interpolates these so a container can reach services on the host or elsewhere.

| Variable | Default in compose | Purpose |
| --- | --- | --- |
| `POSTGRES_USER` / `POSTGRES_PASSWORD` / `POSTGRES_DB` | `arl` / `arl_dev_only` / `arl_monitor` | Credentials for the bundled PostgreSQL container. |
| `POSTGRES_PORT` | `5432` | Host port for PostgreSQL (bound to `127.0.0.1`). |
| `CONTAINER_MQTT_BROKER_ADDRESS` | `mosquitto` | Broker hostname **as seen from the backend container**. |
| `CONTAINER_ARL_API_URL` | `http://host.containers.internal:8080` | ARL API base URL **as seen from the backend container**. |

When the backend runs on the host (local development), the `CONTAINER_*` values are ignored and the
plain `MQTT_BROKER_ADDRESS` / `ARL_API_URL` values are used.

### Test-only

| Variable | Purpose |
| --- | --- |
| `TEST_DATABASE_URL` | Enables the opt-in end-to-end integration test against a dedicated database. |
| `TEST_MQTT_HOST` / `TEST_MQTT_PORT` | Override the integration test broker (defaults `localhost:1883`). |

---

## Quick Start — Containerised Stack

This is the fastest cold start: PostgreSQL, Mosquitto, the backend and the frontend all run as containers.

```bash
# 1. Configure the environment (required before the first build)
cp .env.example .env
$EDITOR .env            # set DATABASE_URL, ARL_API_URL and broker settings

# 2. Build and start the stack
podman-compose -f podman-compose.yml up --build -d

# 3. Confirm everything is healthy
podman-compose -f podman-compose.yml ps
```

The backend container applies pending Prisma migrations (`prisma migrate deploy`) before starting, so no
manual database step is needed.

| Endpoint | URL |
| --- | --- |
| Dashboard | http://localhost:5173 |
| Backend health | http://localhost:3001/healthz |
| Alert audit | http://localhost:3001/api/alerts |
| Service + control catalogue | http://localhost:3001/api/services |

Useful operational commands:

```bash
podman-compose -f podman-compose.yml logs -f backend   # follow backend logs
podman-compose -f podman-compose.yml stop              # stop, keep data volumes
podman-compose -f podman-compose.yml down              # stop and remove containers
podman-compose -f podman-compose.yml down -v           # also delete PostgreSQL and MQTT data
```

> **Broker port conflicts:** if the ARL bundle already runs a broker on host port 1883, point
> `CONTAINER_MQTT_BROKER_ADDRESS` at that broker and start only the other services:
> `podman-compose -f podman-compose.yml up --build -d postgres backend frontend`.

---

## Local Development (host-run application)

Use this when you want Vite HMR and `node --watch` against containerised infrastructure.

```bash
# 1. Install all workspace dependencies from the repository root
npm ci

# 2. Generate the Prisma client (required before the backend starts and before running tests)
npm run db:generate

# 3. Start PostgreSQL and Mosquitto only
npm run infra:up

# 4. Create/refresh the schema in your development database
npm run db:migrate

# 5. Start backend (:3001) and frontend (:5173) together
npm run dev
```

Open http://localhost:5173. Vite proxies `/api`, `/resources`, `/socket.io` and `/healthz` to
`http://localhost:3001` (override with `BACKEND_PROXY_URL`).

### Available scripts

| Script | Action |
| --- | --- |
| `npm run dev` | Backend (`node --watch`) and frontend (Vite) concurrently. |
| `npm run build` | Generates the Prisma client and builds the frontend bundle into `src/frontend/dist`. |
| `npm start` | Runs the backend only (no file watching). The built frontend is served separately, as the nginx container does. |
| `npm test` | Runs the backend test suite. |
| `npm run db:generate` | `prisma generate`. |
| `npm run db:migrate` | `prisma migrate dev` — author/apply migrations in development. |
| `npm run db:deploy` | `prisma migrate deploy` — apply existing migrations (production/containers). |
| `npm run db:validate` | Validates the Prisma schema. |
| `npm run infra:up` | Starts PostgreSQL and Mosquitto with podman-compose. |

---

## Running the Tests

```bash
npm test
```

This runs `node --test test/*.test.js` in the backend workspace using Node's built-in test runner. No
database or broker is required for the default run. Current expectation:

```
# tests 19
# pass 18
# skipped 1
```

| Suite | Covers |
| --- | --- |
| `test/batching.test.js` | Bulk chunking, retry ordering, buffer capacity, concurrent flush behaviour. |
| `test/routing.test.js` | ARL topic parsing, subscription set, timestamp/null preservation, idempotent digests, rejection of malformed input, command topics never ingested. |
| `test/security-replay.test.js` | ARL API verification contract, fail-closed behaviour, replay query bounds, alert escalation rules, resolution requirements, audit identity, configuration validation. |
| `test/integration.test.js` | Full MQTT → Socket.IO → PostgreSQL → replay → alerts → commands path. **Skipped unless `TEST_DATABASE_URL` is set.** |

### Opt-in end-to-end test

The integration test uses a real database and a real broker; only the ARL verification response is
stubbed. Point it at the **local** Mosquitto so test samples are not injected into a live session.

```bash
# 1. Create a dedicated test database (skip if it already exists)
podman-compose -f podman-compose.yml exec -T postgres \
  psql -U arl -d postgres -c 'CREATE DATABASE arl_monitor_test;'

# 2. Apply migrations to it
DATABASE_URL="postgresql://arl:arl_dev_only@localhost:5432/arl_monitor_test?schema=public" \
  npm run db:deploy

# 3. Run the suite with the broker from `npm run infra:up`
TEST_DATABASE_URL="postgresql://arl:arl_dev_only@localhost:5432/arl_monitor_test?schema=public" \
  npm test
```

The test has a 45-second timeout and expects `localhost:1883` (override with `TEST_MQTT_HOST` and
`TEST_MQTT_PORT`).

---

## Operational Notes

- **Readiness:** `/healthz` returns `200` only when the database is reachable, the broker is connected,
  subscriptions are granted and no batch flush is failing; otherwise `503` with a per-component breakdown.
- **Graceful shutdown:** `SIGINT`/`SIGTERM` flush buffered telemetry and command acknowledgements before
  exit, with a 30-second deadline.
- **Empty dashboard after a backend restart:** telemetry is published without the MQTT retain flag, so the
  last-value cache starts empty. New samples appear immediately; earlier data is available through replay.
- **Persisted history:** every accepted sample is stored in `TelemetryRecord`; alert and command state live
  in `Alert` and `Command`. Acknowledging or resolving an alert never overwrites the service-owned
  raised/cleared state.
- **Schema changes:** use `npm run db:generate` after editing `prisma/schema.prisma`, then
  `npm run db:migrate` (development) or `npm run db:deploy` (deployed environments).

---

## Security Model

Per the ARL specification there is **no user login**; all telemetry is readable by everyone.

- Sensitive actions (controls, alert acknowledgement and resolution) require a Researcher Code that is
  verified against `ARL_API_URL` on **every** request, scoped to the target service.
- Verification fails closed: an unreachable API, a malformed response, a misleading response or a denied
  code all block the action before any MQTT publish or database write.
- Researcher codes are never persisted, logged or returned by the API. Only the researcher's register
  name is stored for the audit trail.
- HTTP hardening: `helmet`, a strict CORS origin, Socket.IO origin checking, a 120 requests/minute limit on
  `/api`, bounded MQTT payloads, bounded Socket.IO frame sizes, and disconnect of slow consumers.
- The bundled Mosquitto broker is anonymous and published on loopback for development only. For any
  non-local deployment, use a secured broker (`MQTT_PROTOCOL=mqtts` plus credentials) and terminate
  HTTPS/WSS at a trusted reverse proxy. This repository does not terminate TLS itself.

---

## HTTP and Real-Time Surface

**HTTP**

| Route | Description |
| --- | --- |
| `GET /healthz` | Readiness with database, broker, buffer and invalid-message counts. |
| `GET /api/replay` | Keyset-paginated history. Requires `service`, `from`, `to`; supports `entityId`, `kind`, `stream`, `scanId`, `direction`, `limit` (1–500) and `cursor`. Windows must be positive and at most seven days. |
| `GET /api/alerts` | Current alert projection with acknowledgement and resolution audit fields. |
| `GET /api/commands/:id` | Command status and service response. |
| `GET /api/services` | Registered services and their available controls. |
| `GET /resources/*` | Static ARL reference resources from `docs/arl-resources`. |

**Socket.IO** (names in `src/shared/index.js`)

`shell:sync`, `shell:status`, `telemetry:live`, `state:live`, `service:topology`, `service:event`,
`alert:updated`, `alert:acknowledge`, `alert:resolve`, `service:control`, `command:ack`.

---

## Further Documentation

- `docs/arl-specs/` — ARL API, service, replay and operational specifications.
- `docs/arl-resources/` — map, GeoJSON and habitat layout assets served under `/resources`.
- `simulator/arl-sim.tar.gz` — ARL simulator bundle used to generate live traffic.
- `planning.txt` — original planning notes and architecture rationale.
