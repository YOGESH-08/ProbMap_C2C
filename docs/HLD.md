# High-level design

What the parts are, how they talk, and why. For tables, endpoints and algorithms, see the [low-level design](LLD.md).

## Goals

| Goal | How it is met |
| --- | --- |
| Filing a report must always work | The model, queue and LLM are all optional at that moment |
| Never publish a face or a location trail | Photos are private until re-encoded and blurred |
| Never show an invented answer | Model output has an "I don't know". LLM output is checked against its sources. |
| Changes in access apply at once | Role and district are read from the database on every request |
| One command to run | Docker Compose, with no accounts or keys |

## System context

```mermaid
flowchart LR
  people["Visitors, residents,<br/>volunteers"] --> app["FixMyJilla"]
  staff["District admins,<br/>superadmin"] --> app
  people -.->|map tiles| tiles["OpenFreeMap"]
  app -.->|optional| llm["LLM server<br/>OpenAI-compatible"]
```

Those are the only two outside services at run time. The model weights are downloaded when the image is built.

## Containers

```mermaid
flowchart LR
  browser["Browser<br/>React app"] --> nginx["web<br/>nginx"]
  nginx -->|/api| api["api<br/>Express, TypeScript"]
  api --> pg[("db<br/>PostgreSQL, PostGIS, pgvector")]
  api <-->|rate limits, jobs, events| redis[("redis")]
  api -->|assist, search, hotspots| ml["ml<br/>FastAPI, ONNX"]
  redis -->|jobs| worker["worker<br/>BullMQ"]
  worker --> ml
  worker --> pg
  api --- files[("photo volume")]
  worker --- files
  setup["setup<br/>runs once"] --> pg
```

| Container | Job | If it stops |
| --- | --- | --- |
| **web** | Serves the app, forwards `/api`, sets the security headers | The site is down |
| **api** | All rules, access control and reads. Holds no state, so it can be scaled. | The site is down unless another replica is running |
| **worker** | Blurs faces, analyses photos, refreshes priorities, retries lost work | New photos stay hidden until it returns |
| **ml** | Classifies photos, embeds photos and text, blurs faces, clusters points | No suggestions or hotspots. Search uses keywords only. |
| **db** | The only source of truth | The site is down |
| **redis** | Job queue, rate-limit counters, live events | Reports are still saved and processed later. Live updates pause. |
| **setup** | Migrations, districts and demo data, then exits | Nothing else starts |

Only `web` is open to the network. The database, Redis and `ml` ports are bound to `127.0.0.1` for development, and `api` has no host port.

## Filing a report

```mermaid
sequenceDiagram
  participant B as Browser
  participant A as API
  participant D as PostgreSQL
  participant Q as Redis
  participant W as Worker
  participant M as ML
  B->>A: photo and location (assist)
  A->>M: classify and embed
  A->>D: similar photos within 60 m
  A-->>B: suggested category, likely duplicates
  B->>A: file report
  A->>A: re-encode photo, drop metadata, keep private
  A->>D: save report and first timeline entry
  A->>Q: enrich job
  A-->>B: 201, photo not public yet
  Q->>W: enrich job
  W->>M: blur faces, classify, embed
  W->>D: save embedding, mark photo ready
  W->>W: publish blurred photo, delete original
  W->>Q: event
  Q->>A: event
  A-->>B: live update
```

## Asking a question

```mermaid
flowchart LR
  q["Question"] --> read["Read into filters<br/>district, category, status, overdue"]
  read --> sql["SQL<br/>exact count and rows"]
  read -->|leftover words| hybrid["Hybrid search<br/>keywords and photos"]
  hybrid --> sql
  sql --> facts["Answer from facts<br/>shown at once"]
  facts -->|if an LLM is set up| llm["LLM words the facts"]
  llm --> check{"Citations and<br/>numbers check out?"}
  check -->|yes| better["Worded answer"]
  check -->|no| facts
```

## Decisions

**PostgreSQL instead of MongoDB.** Everything here is relational: supports, claims, history, roles. PostGIS answers "within 60 m", pgvector answers "looks alike", and one query can ask both. Constraints do real work: a partial unique index guarantees one fix in review per report.

**The queue is not the source of truth.** `ai_status` in the database is. If a job is lost, a sweep every minute finds the row and queues it again. Jobs can run twice safely.

**A separate Python service.** The model tools live in Python and use the CPU heavily. Keeping them apart means inference cannot stall the API, and each side can be scaled alone.

**Priority is a formula, not a model.** There is no ground truth for priority, so a learned score would be a guess nobody could check. The page shows how each score adds up.

**Server-sent events instead of WebSockets.** Updates only go one way, and events work over plain HTTP. They carry an id and a type, and the browser refetches through the normal API, so access rules apply in one place.

**The LLM is last and optional.** It never picks the reports or the count. Any OpenAI-compatible server works, including a local one.

**One repository.** Rules such as the allowed status changes are written once and used by both the API and the browser.

## Security

| Risk | Defence |
| --- | --- |
| Forged tokens | HS256 signatures with a fixed algorithm. A test sends unsigned and wrongly signed tokens. |
| Stolen refresh token | HttpOnly, SameSite=Strict cookie, stored hashed, replaced on each use. Reusing an old one ends the whole login. |
| Reaching another district | Every admin action checks the report's district |
| A route shipped without a guard | Access level is a required part of each route. A test tries every admin route as a citizen. |
| Harmful uploads | 8 MB limit, 50 megapixel limit, re-encoded to WebP |
| SQL injection | Parameterised queries throughout |
| Script injection | React escaping and a Content-Security-Policy |
| Password guessing | Argon2, Redis rate limits, same reply for a wrong password and an unknown email |
| Spreadsheet formulas in the CSV | Risky cells are prefixed and quoted |
| Instructions hidden in report titles | Titles are passed to the LLM as data, it has no tools, and its answer is checked |

## Running it

- **Health:** `/healthz` and `/readyz` on the API, `/healthz` on `ml`. The worker counts as healthy only if it finished a sweep in the last three minutes.
- **Metrics:** `/metrics` on `api`, `worker` and `ml`, inside the network only. Latency is labelled by route pattern, so ids never create new series.
- **Dashboard and alerts:** optional, with `docker compose --profile monitoring up -d`.
- **Logs:** JSON with a request id, which error replies also carry. Tokens and cookies are redacted.
- **CI:** lint, types, tests against a real database, then the whole stack with a real photo.

### Monitoring

```mermaid
flowchart LR
  parts["api replicas, worker, ml"] --> prom["Prometheus<br/>metrics and alert rules"]
  exporters["PostgreSQL and Redis<br/>exporters"] --> prom
  prom --> grafana["Grafana<br/>dashboard"]
  prom --> am["Alertmanager<br/>groups, hides side effects"]
  am -.->|if configured| discord["Discord"]
```

**Rules live in Prometheus, not Grafana,** so they are plain files that can be reviewed and tested.

**Only the cause is sent.** When the database fails, so do the API and the worker. Alertmanager sends the database alert and holds back the rest.

**Nothing watches the watcher.** If the whole machine goes down, so does monitoring. A real deployment needs a check from outside.

## Measured

50 users looping with no pauses for 30 seconds, all on one laptop:

| API replicas | Requests/s | p95 | Failed |
| ---: | ---: | ---: | ---: |
| 1 | 701 | 376 ms | 0 |
| 3 | 1,108 | 239 ms | 0 |

## Limits and next steps

| Today | At larger scale |
| --- | --- |
| Photos on a shared volume | Object storage, behind `lib/photos.ts` |
| The map loads up to 5,000 points | Vector tiles with `ST_AsMVT` |
| Clustering is O(n²), capped at 5,000 points | `ST_ClusterDBSCAN` in the database |
| Scorecards are computed on each request | A materialised view |
| Districts are the nearest centre point | Real boundary polygons |
| No email verification or password reset | Needs an email provider |
| Expired refresh tokens are never deleted | A daily cleanup job |
