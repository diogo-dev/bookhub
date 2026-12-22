# BookHub monitoring: design and plan

> **Status (2026-12-22):** step 1 done on branch `feat/containerize`. Step 2 done on `feat/api-metrics`, except the dashboard, which will be created by hand in Grafana. Next: the dashboard, then step 3.
> **To resume:** follow the [implementation plan](#implementation-plan); each item is one small commit.
> The [open items](#open-items) do not block local work.

## Goal

Monitor application errors, request latency, throughput, common runtime metrics and logs, using Prometheus and Grafana in Docker containers managed through Portainer.

This is mostly a learning project, built to a production-like standard: a few useful alerts and no high availability.

## Current state of the code

Facts found while reading the repo:

- **No instrumentation.** Logging is plain `console.*`, with no request logging or request IDs. Unhandled errors go through one `console.log(error)` in `server/src/index.ts`.
- **Some failures never appear as HTTP errors:**
  - `SemanticSearchService` falls back to text search when Ollama fails, and still returns 200.
  - `findByText` in `BookRepositoryPostgresImpl.ts` catches database errors and returns `[]`.
- **One shared `pg` `Client`** for the whole API (`server/src/infra/pg/connection.ts`):
  - Concurrent requests queue behind each other, and their transactions can interleave.
  - There is no `error` handler, so a dropped connection can crash the process.
  - It connects once at startup and never retries. If that first connection fails, every route that queries the database hangs with no response and no error, even after Postgres recovers. Verified on 2026-12-21: the home page never loads in that state.
- **HTTPS is handled by the API itself** in production, which requires certificate files.
- **`NEXT_PUBLIC_API_URL` is fixed at build time** in the client, which affects how its image is built.
- **Deployment:** believed to be a VPS running PM2 (not verified). `server/vercel.json` is treated as legacy.
- **`server/webhook.js` looks broken:** the `https.createServer` arguments are swapped, and the script path contains a stray space (`'scripts '`).
- **Compose** (`docker-compose.yaml`, at the repo root) currently covers only Postgres and Ollama.

## Architecture

```
VPS
├─ stack: portainer ──(docker.sock)──► Docker engine, which runs every stack
│
└─ shared network "bookhub_net"
   ├─ stack: bookhub     → caddy, client, api, postgres (if not hosted), ollama
   └─ stack: monitoring  → prometheus, grafana, loki, alloy, exporters
                           (prometheus ──HTTP──► api /metrics)
```

A stack is one Compose file whose containers deploy together. Keeping three separate stacks means monitoring can be redeployed without touching the app, and neither can take Portainer down.

Portainer does not need to join `bookhub_net`: it manages containers through the Docker socket, not over the network.

## Decisions

| Topic | Decision | Reason |
|---|---|---|
| Deployment target | Single VPS; build and test locally first | Prometheus scrapes counters from a long-lived process, which does not suit Vercel |
| Containers | Containerize the API and client, replacing PM2 | One place to manage everything, and simpler log collection |
| HTTPS | Caddy as reverse proxy; the API uses plain HTTP inside Docker | Automatic certificate renewal; only Caddy needs public ports |
| Metrics library | `@prometheus-io/client`, not OpenTelemetry | With one API service, tracing would not add much yet. It is the new official name of `prom-client`, which is deprecated |
| Logs | `pino` JSON logs → Grafana Alloy → Loki | Prometheus stores only numeric metrics |
| Portainer | Free edition, in its own stack; Git is the source of truth | Avoids drift from edits made in the UI |
| Monitoring config | Versioned in Git and baked into small custom images | Relative path mounts from Git stacks require [Portainer Business Edition](https://docs.portainer.io/advanced/relative-paths) |
| Image builds | GitHub Actions pushes to GitHub's registry | A Next.js build can use a lot of memory on the VPS; also replaces `webhook.js` |
| Deploys | Triggered manually by changing the image tag in Portainer; images tagged by commit | Easy rollback, and GitHub never needs to reach Portainer |
| Migrations | Separate one-off step before each deploy | A failed migration cannot put the API in a restart loop |
| Secrets | Portainer stack environment variables; only `.env.example` in Git | Covers JWT secret, database password, Grafana password and alert token |
| Access | Grafana and Portainer private, through an SSH tunnel | Portainer effectively has root access to the server |
| `/metrics` | Separate internal port, never published | Not reachable from outside |
| Shared DB connection | Fixed as a separate change (step 3) | Gives a before-and-after comparison; needed by the failure tests |

## Metrics

- **HTTP:** request count, latency and in-flight requests, by method, route pattern and status
- **Node.js:** CPU, memory and event loop lag
- **Hidden failures:** a counter for each, covering search fallbacks and caught database errors
- **Ollama:** fallback counter and embedding latency only. The feature is still untested, so it gets no dedicated dashboard or alerts yet
- **Business:** loans, returns and reservations created
- **Infrastructure (step 4):** host, containers and Postgres, through exporters
- **Connection pool:** added after step 3

Labels must use patterns such as `/books/:isbn`, never real ISBNs or user IDs, which would create too many time series.

### What counts as an error

Three separate signals:

1. **5xx responses:** server faults, can trigger alerts
2. **4xx responses:** client errors, shown on dashboards only
3. **Hidden failures:** caught errors and fallbacks that still return 200

## Logs

- Structured JSON with a request ID on every line
- Redact tokens, passwords, emails and CPFs

## Retention

- **Metrics:** 15 days, capped at 5 GB
- **Logs in Loki:** 7 days
- **Docker's own log files:** rotation enabled, since they grow without limit by default

## Alerts

Sent from Grafana to **Telegram**:

1. API down for 2 minutes
2. 5xx responses above 5% for 5 minutes
3. p95 latency above 1 second for 10 minutes
4. Disk more than 85% full
5. Postgres down

Also add a free external uptime check, because these alerts stop working if the whole VPS goes down.

## Order of work

1. **Containerize** the API and client, and add Caddy.
2. **Add API metrics, logs** and the first dashboard.
3. **Fix the shared database connection**, as a separate change.
4. **Add infrastructure metrics, alerts**, failure tests and the runbook.
5. **Move the VPS from PM2 to Docker**, after a database backup. Keep PM2 available for rollback until the containers prove stable.

Step 3 must come before step 4: without it, the "stop Postgres" test can crash the API or leave it failing after Postgres recovers.

## Implementation plan

One item per commit. Commits stay local until you decide to push.

### Step 1: containerize the API and client

- [x] Remove the runtime `tsconfig-paths` import, which the production image could not load
- [x] Add `SERVE_HTTPS`, so the API can serve plain HTTP behind Caddy. Unset, it keeps today's behavior: HTTPS when `NODE_ENV=production`
- [x] API `Dockerfile`, with two targets:
  - `runtime`: production dependencies only, HTTP on port 4000, with a healthcheck
  - `migrate`: runs migrations with ts-node, because Umzug records the `.ts` filenames and running the compiled `.js` would rerun them all
- [x] Client: send server-side fetches to an internal API URL (`API_INTERNAL_URL`, read at runtime; falls back to `NEXT_PUBLIC_API_URL`). `page.tsx` and `books/[isbn]/page.tsx` call the API from the Next.js server, where the public URL doesn't resolve inside Docker
- [x] Client: render the home page at request time (`dynamic = "force-dynamic"`), so `next build` doesn't need the API running and the catalog isn't frozen at build time
- [x] Client `Dockerfile`, using Next.js standalone output; `NEXT_PUBLIC_API_URL` is required at build time, and the healthcheck uses `/login` so it doesn't depend on the API
- [x] Move the compose file to the repo root, with a fixed project name (`bookhub`, which reuses the existing `bookhub_bookhub_data` volume), and update the references in `BUSCA_SEMANTICA.md`. Compose variables now come from a root `.env` (see `.env.example`)
- [x] Add the API, client and a `migrate` service to the compose file. Run migrations with `docker compose --profile tools run --rm migrate`; `JWT_SECRET` comes from the root `.env`
- [x] Add Caddy, with the Caddyfile baked into a small image. `SITE_ADDRESS` and `API_SITE_ADDRESS` take full addresses: `http://localhost` locally, a bare domain in production for automatic HTTPS. Ports are configurable (`HTTP_PORT`, `HTTPS_PORT`), and `PUBLIC_API_URL` must include the port when it isn't 80
- [x] Document how to run everything with Docker (README, "Running with Docker")
- [x] Test the whole flow locally (2026-12-21, on the local database after a backup). Home and book pages, text search, login, CORS and static files work through Caddy. Semantic search was tested only in fallback mode (`X-Search-Mode: lexical`); hybrid mode with Ollama is still untested

### Step 2: API metrics and logs

- [x] `@prometheus-io/client` with default Node.js metrics, on a separate internal `/metrics` port. Set by `METRICS_PORT` (9464 in the image); unset, the port stays closed
- [x] HTTP middleware: request count, latency and in-flight requests, labeled by route pattern. Status 499 means the client gave up before the response, which is how a hanging route shows up. Requests rejected before reaching a route appear as `/loans/*` or `unmatched`
- [x] Hidden failure counters: search fallback and caught database errors
- [x] Embedding latency metric
- [x] Business counters: loans, returns and reservations
- [x] `pino` logger with request IDs, replacing `console.*` in the server code (the scripts keep `console.*`). The ID is returned in `X-Request-Id`; set the level with `LOG_LEVEL`
- [x] Log redaction: tokens, passwords, emails and CPFs. Alloy masks emails and CPFs again for the other containers and drops Postgres `DETAIL` lines, which print whole rows. The raw `docker logs` of Postgres still has them
- [x] `monitoring` compose stack: Prometheus and Grafana, with the datasource provisioned. Ports are bound to localhost only
- [x] Add Loki and Alloy to collect container logs. Loki keeps logs forever until step 4 sets the retention
- [ ] First Grafana dashboard: errors, latency, throughput and logs. Created by hand in Grafana first. Use `http_responses_total` for error rates and alerts: it starts at zero, so the first burst of errors is counted

### Step 3: database connection

- [ ] Replace the shared `pg` `Client` with a `Pool`, and give each transaction its own connection. May take several commits. Done means: with Postgres down, routes fail fast with 5xx, and recover by themselves when it returns
- [ ] Connection pool metrics

### Step 4: infrastructure and alerts

- [ ] Host, container and Postgres exporters
- [ ] Retention limits and Docker log rotation
- [ ] The five alert rules, sent to Telegram
- [ ] Failure tests from the [definition of done](#definition-of-done) and a runbook

### Step 5: deploy (needs the [open items](#open-items))

- [ ] GitHub Actions: build images and push them to GitHub's registry, tagged by commit
- [ ] Bake the monitoring config into images, for Portainer's free edition
- [ ] Portainer setup and the production compose files. Don't publish the Postgres (5433) and Ollama ports there: today Postgres listens on all interfaces
- [ ] VPS migration runbook, including a database backup
- [ ] Remove `webhook.js` and the PM2 script once the containers prove stable

## Definition of done

Cause each failure locally, then check that it shows up in the dashboards and logs, and that the relevant alerts arrive:

- [ ] Force a 5xx response
- [ ] Stop Postgres, then start it again and confirm the API recovers
- [ ] Stop Ollama and confirm the fallback is counted
- [ ] Generate traffic and check throughput and latency
- [ ] Save these steps as a short runbook in the repo

## Open items

To look up before step 5:

- [ ] **VPS details:** confirm that it exists, and its RAM, CPU, free disk space and domain. Run there: `free -h; nproc; df -h /; pm2 ls`
  - Assuming 4 GB of RAM until then, with memory limits on each container. Below that, reconsider running Ollama and Loki on the same machine.
- [ ] **Production database:** on the VPS, or hosted (Neon, Supabase or similar)? This also decides whether Postgres is in the `bookhub` stack and how it is monitored.

## Out of scope for now

- Distributed tracing
- Browser and Next.js client monitoring
- High availability
- Dedicated Ollama dashboard and alerts
