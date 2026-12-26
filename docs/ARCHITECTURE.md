# Architecture

```mermaid
flowchart LR
  browser["React app"] -->|HTTPS| nginx
  nginx --> api["API<br/>Express, TypeScript"]
  api --> pg[("PostgreSQL<br/>PostGIS + pgvector")]
  api -->|enqueue| redis[("Redis")]
  redis -->|BullMQ| worker["Worker"]
  worker --> ml["ML service<br/>FastAPI, ONNX"]
  worker --> pg
  api -->|assist, search| ml
  worker -->|publish| redis
  redis -->|subscribe| api
  api -.->|server-sent events| browser
```

## Filing a report

```mermaid
sequenceDiagram
  participant B as Browser
  participant A as API
  participant W as Worker
  participant M as ML
  B->>A: photo + location (assist)
  A->>M: embed, classify
  A-->>B: suggested category, likely duplicates
  B->>A: file report (clientRequestId)
  A->>A: re-encode photo, drop EXIF, store privately
  A-->>B: 201, photo not public yet
  A->>W: enrich job
  W->>M: blur faces, embed
  W->>W: publish blurred photo, delete original
  W-->>B: live update
```

## Decisions

**PostgreSQL instead of MongoDB.** Version 1 stored reports as documents, but everything here is relational: supports, claims, history, roles. PostGIS answers "within 60 m", pgvector answers "looks alike", and one query can ask both. Constraints do real work: a partial unique index is what guarantees one fix in review per report.

**A queue, but the queue is not the source of truth.** `ai_status = 'pending'` in the database is. If Redis is down at submit time the report is still saved, and a sweep picks it up later. Jobs can run twice safely.

**The model can fail without taking reporting down.** With the ML service stopped, reports are still accepted, search becomes keyword-only, and the form says suggestions are unavailable. No made-up result is ever shown. New photos stay hidden until faces can be blurred.

**Priority is a formula, not a model.** There is no ground truth for priority, so a learned score would be a guess nobody could check. The page shows how each score adds up. Support is logarithmic, so a large group cannot take over the queue.

**Hybrid search by rank, not score.** Keyword and CLIP scores are not comparable, so results are joined with reciprocal rank fusion, which only uses positions.

**Sessions.** The access token lives 15 minutes in memory. The refresh token is an HttpOnly, SameSite=Strict cookie, stored hashed and changed on each use. Presenting an old one ends the whole login. Roles are read from the database on every request, so removing an admin works at once.

**One route definition.** `route()` takes the access level, schemas and handler, and produces the guard, the validation, the types and the OpenAPI document. A test reads that document and tries every admin route as a citizen.

## What would change at larger scale

- Photos are on a shared volume. More than one host needs object storage behind `lib/photos.ts`.
- `/issues/map` returns up to 5,000 points. Past that, serve vector tiles with `ST_AsMVT`.
- DBSCAN is O(n²) and capped at 5,000 points. `ST_ClusterDBSCAN` would move it into the database.
- Scorecards are computed per request. They would become a materialised view.
