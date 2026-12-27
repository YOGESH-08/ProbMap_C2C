# Low-level design

Tables, endpoints, algorithms and edge cases. For the overall picture, see the [high-level design](HLD.md).

## Code map

| Path | Holds |
| --- | --- |
| `packages/shared/src/domain.ts` | Categories, deadlines, status changes, thresholds |
| `packages/shared/src/priority.ts` | Priority formula |
| `packages/shared/src/schemas.ts` | Input validation (Zod) |
| `apps/api/src/lib/route.ts` | Route builder: access, validation, types, OpenAPI |
| `apps/api/src/lib/auth.ts` | Passwords, tokens, sessions |
| `apps/api/src/lib/photos.ts` | Private and public photo storage |
| `apps/api/src/modules/issues.service.ts` | Reports, search, duplicates, merging, support |
| `apps/api/src/modules/ask.ts` | Question reading, facts, LLM check |
| `apps/api/src/modules/enrich.ts`, `worker.ts` | Background jobs |
| `services/ml/app/` | CLIP, classifier, faces, clustering |
| `services/ml/training/train.py` | Training and evaluation |
| `apps/web/src/lib/api.ts` | Browser API client and token refresh |

## Data model

```mermaid
erDiagram
  districts ||--o{ users : "admin or volunteer in"
  districts ||--o{ issues : contains
  users ||--o{ issues : reports
  users ||--o{ refresh_tokens : "signs in with"
  users ||--o{ supports : gives
  users ||--o{ comments : writes
  users ||--o{ claims : submits
  users ||--o{ notifications : receives
  issues ||--o{ supports : has
  issues ||--o{ comments : has
  issues ||--o{ claims : has
  issues ||--o{ issue_events : records
  issues |o--o{ issues : "duplicate of"
  users {
    uuid id PK
    citext email UK
    text password_hash
    enum role "citizen, admin, superadmin"
    int district_id FK
    enum volunteer_status
    int points
    timestamptz disabled_at
  }
  issues {
    uuid id PK
    text ref UK "FJ-1001"
    text category
    enum severity
    enum status
    geography location
    uuid duplicate_of FK
    int supporters
    real priority
    timestamptz due_at
    int version
    enum ai_status
    vector embedding "512"
    tsvector search "generated"
    uuid client_request_id
  }
  claims {
    uuid id PK
    uuid issue_id FK
    uuid volunteer_id FK
    enum status
    text proof_key
  }
  refresh_tokens {
    bytea token_hash PK
    uuid family
    timestamptz used_at
  }
```

### Rules the database enforces

| Rule | How |
| --- | --- |
| A repeated submit creates one report | `UNIQUE (reporter_id, client_request_id)` |
| One confirmation per person | Primary key `(issue_id, user_id)` on `supports` |
| One fix in review per report | Unique index on `claims (issue_id)` where status is `submitted` |
| An admin always has a district | Check constraint on `users` |
| A report is not its own duplicate | Check constraint on `issues` |

### Indexes

| Index | Serves |
| --- | --- |
| GiST on `location` | Within 60 m, nearby density |
| HNSW on `embedding` | Search by photo |
| GIN on `search` | Keyword search |
| `(district_id, status, priority DESC)` | The admin queue |
| `(created_at)` where `ai_status = 'pending'` | Finding unprocessed reports |

## Status changes

```mermaid
stateDiagram-v2
  [*] --> reported
  reported --> acknowledged
  reported --> in_progress
  reported --> resolved
  reported --> rejected
  acknowledged --> in_progress
  acknowledged --> resolved
  acknowledged --> rejected
  in_progress --> resolved
  in_progress --> acknowledged
  resolved --> in_progress : reopened
  rejected --> reported : reopened
```

`TRANSITIONS` in `domain.ts` is the only copy. The API rejects anything else with 409, and the admin page draws its buttons from the same table.

**Two admins at once.** Each update carries the `version` the admin was looking at. The row is locked, the versions are compared, and the second admin gets 409 with a prompt to reload.

## API

Base path `/api/v1`. Interactive docs are at `/api/v1/docs`. Errors look like this:

```json
{ "error": { "code": "bad_request", "message": "Check the highlighted fields",
  "details": [{ "field": "title", "message": "Use at least 5 characters" }], "requestId": "…" } }
```

| Method and path | Access | Purpose |
| --- | --- | --- |
| `POST /auth/register`, `/auth/login`, `/auth/refresh`, `/auth/logout` | public | Sessions |
| `GET /config` | public | Districts, demo accounts in demo mode |
| `GET /issues` | public | List, filter, search |
| `GET /issues/map` | public | Map points |
| `GET /issues/{id}` | public | Full report and timeline |
| `POST /issues/assist` | user | Suggestion and duplicates for a photo |
| `POST /issues` | user | File a report |
| `DELETE /issues/{id}` | user | Withdraw your own, only while `reported` |
| `POST`, `DELETE /issues/{id}/support` | user | Confirm, or take it back |
| `POST /issues/{id}/comments` | user | Comment |
| `POST /issues/{id}/claims` | user, approved volunteer | Submit a fix |
| `GET /issues/{id}/similar` | admin | Possible duplicates |
| `PATCH /issues/{id}/status` | admin | Change status |
| `POST /issues/{id}/merge` | admin | Merge into another report |
| `POST /ask`, `/ask/elaborate` | public | Answer from facts, or worded by the LLM |
| `GET /scorecards`, `/leaderboard` | public | Districts and volunteers |
| `POST /volunteer/request` | user | Ask to volunteer |
| `GET /notifications`, `POST /notifications/read` | user | Notifications |
| `GET /admin/stats`, `/admin/hotspots`, `/admin/export.csv` | admin | Figures, clusters, export |
| `GET /admin/claims`, `POST /admin/claims/{id}/review` | admin | Review fixes |
| `GET /admin/volunteers`, `PATCH /admin/volunteers/{id}` | admin | Manage volunteers |
| `GET`, `POST /staff`, `DELETE /staff/{id}` | superadmin | District admins |
| `GET /photos/{key}` | public | Blurred photos only |
| `GET /events` | public | Live updates: `{ id, type }` |

### Limits per address

| Action | Limit |
| --- | --- |
| Sign in | 20 in 15 minutes |
| Register | 10 an hour |
| File a report | 20 an hour |
| Photo suggestion | 40 an hour |
| Comment | 30 in 10 minutes |
| Ask | 60 in 10 minutes |
| Ask, worded by the LLM | 15 in 10 minutes |

Counters are in Redis, so they hold across replicas. If Redis does not answer within half a second, the request is let through. The limiter has its own connection for this, because the queue's connection waits for as long as Redis is away.

## Sessions

```mermaid
sequenceDiagram
  participant B as Browser
  participant A as API
  participant D as PostgreSQL
  B->>A: sign in
  A->>D: save hash of token 1, family F
  A-->>B: access token (15 min), cookie with token 1
  B->>A: refresh with token 1
  A->>D: mark token 1 used, save token 2, family F
  A-->>B: new access token, cookie with token 2
  Note over B,A: someone replays token 1
  B->>A: refresh with token 1
  A->>D: already used, so delete family F
  A-->>B: 401, sign in again
```

- The access token is kept in memory only and holds just the user id.
- Refresh tokens are 32 random bytes and last 14 days. Only the SHA-256 is stored.
- "Mark as used" is a single `UPDATE ... WHERE used_at IS NULL`, so two refreshes cannot both win.
- In the browser, calls that expire together share one refresh. Two would look like a replay.

## Algorithms

### Priority, 0 to 100

| Part | Points | Formula |
| --- | ---: | --- |
| Severity | 40 | low 10, medium 25, high 40 |
| Confirmations | 25 | `25 × min(1, log2(1 + n) / 6)` |
| Urgency | 20 | `20 × min(1, age / deadline)` |
| Density | 15 | `15 × min(1, open reports within 300 m / 5)` |

The logarithm means a large group cannot take over the queue: going from 1 to 7 confirmations adds far more than 101 to 107. Scores are saved when something changes and refreshed every 15 minutes, because age moves them.

### Deadlines

`deadline = hours for the category × severity factor`, with low 2, medium 1 and high 0.5.

| Category | Hours at medium | | Category | Hours at medium |
| --- | ---: | --- | --- | ---: |
| Water leak | 24 | | Road sign | 96 |
| Garbage | 48 | | Road damage | 168 |
| Drainage | 48 | | Other | 168 |
| Pothole | 72 | | Vandalism | 240 |
| Street light | 72 | | | |

### Duplicates

An open report is suggested when it is **within 60 m** and its photo has **cosine similarity of at least 0.88**. The best three are shown. A person always decides.

**Merging** locks both rows in id order, so two opposite merges cannot deadlock. Supporters move across and are counted once each, and the merged report's author becomes a supporter.

### Hybrid search

1. Keywords: PostgreSQL full-text search, title weighted above description, top 60.
2. Photos: the query is embedded as "a photo of …" and compared with photo embeddings, top 20.
3. Join by reciprocal rank fusion: `score = Σ 1 / (60 + rank)`.

Positions are used because keyword and photo scores are not on the same scale.

### Reading a question

Patterns find the district, "overdue", status, category and order. "Not fixed" is read before "fixed". Filler words are dropped, and only what is left goes to search. The page shows how the question was read, so a mistake is visible.

An LLM answer is thrown away if any of these is true:

- it cites nothing
- it cites a number outside the sources it was given
- it contains a number that is not in the facts

This catches invented figures and sources. It does not prove that every word is right.

### Photo category

```mermaid
flowchart LR
  photo --> clip["CLIP ViT-B/32<br/>512 numbers"] --> head["Linear layer<br/>trained weights + text prior"]
  head --> a{"Top class is<br/>ordinary street?"}
  a -->|yes| silent["Say nothing"]
  a -->|no| b{"Confidence<br/>at least 0.69?"}
  b -->|no| silent
  b -->|yes| c{"Like the<br/>training photos?"}
  c -->|no| silent
  c -->|yes| suggest["Suggest"]
```

Weights are stored as JSON, so loading a model cannot run code. Downloaded weights are pinned to a revision and checked by SHA-256.

### Face blurring

YuNet finds faces on a copy at most 960 px wide. Each box is grown by 20% and averaged down to 6 × 6 pixels, which destroys the detail rather than softening it.

### Hotspots

DBSCAN on great-circle distance: a cluster needs 4 open reports, each within 350 m of the next.

## Background jobs

| Job | When | Does |
| --- | --- | --- |
| `enrich` | A report is filed | Blur, publish, classify, embed, delete the original |
| `proof` | A fix is submitted | Blur and publish the proof photo |
| `sweep` | Every minute and at start | Queues anything unprocessed for over a minute |
| `priorities` | Every 15 minutes | Refreshes open scores |

Jobs are tried 5 times with growing delays. Job ids come from the row id, so the same work is not queued twice. Every step can be repeated safely.

## Metrics and alerts

| Metric | From | Shows |
| --- | --- | --- |
| `http_request_duration_seconds` | api | Traffic, errors and speed by route |
| `ask_answers_total` | api | Answers from facts, worded by the LLM, rejected, unavailable |
| `job_duration_seconds`, `queue_jobs` | worker | Job time, failures and backlog |
| `photos_pending`, `photos_oldest_pending_seconds` | worker | Photos still hidden |
| `reports_open`, `reports_overdue` | worker | State of the city |
| `ml_inference_seconds`, `ml_predictions_total` | ml | Model speed, and what it says |

Only the worker reads the database for metrics, so adding API replicas does not add queries.

| Alert | Fires when | Level |
| --- | --- | --- |
| `ApiDown`, `DatabaseDown` | Unreachable for 1 minute | critical |
| `HighErrorRate` | Over 5% of requests fail for 2 minutes, with real traffic | critical |
| `RedisDown` | Unreachable for 1 minute | warning |
| `WorkerDown`, `ModelDown` | Unreachable for 2 minutes | warning |
| `SlowRequests` | 95th percentile over 0.5 s for 5 minutes | warning |
| `PhotosStuck` | A photo has waited over 10 minutes | warning |
| `ManyFailedSignIns` | Over 30 in 5 minutes | warning |
| `ModelMostlySilent` | No suggestion for over 90% of photos in an hour | warning |
| `AnswersRejected` | Over half of LLM answers fail the source check | warning |

Outage rules use `absent(up == 1)`, not `up == 0`. A stopped container drops out of DNS, so its series disappears instead of turning to 0.

## What happens when

| Situation | Result |
| --- | --- |
| The model is down while filing | The report is saved. The form says suggestions are unavailable. |
| Redis is down while filing | The report is saved. Queueing stops waiting after 1 second, and the job runs when Redis returns (2 seconds later when tested). If it was lost, the sweep finds it. |
| Blurring fails | The photo stays private and the job is retried |
| Send is pressed four times | One report |
| Two people submit a fix together | One is accepted, the other gets 409 |
| Two admins approve the same fix | Points are paid once |
| An admin is removed while signed in | Their next request is refused |
| The location is over 12 km from every district centre | 400, outside the area |
| A district has under 10 resolved reports | Its score is withheld, and it is sorted last so its position gives nothing away |

## Tests

| Suite | Tests | Covers |
| --- | ---: | --- |
| Shared rules | 7 | Status changes, priority, deadlines |
| API | 39 | Real PostgreSQL: access, races, privacy, merging, Ask, Redis outage |
| Web | 7 | Report form, shared refresh, page crashes |
| Model service | 8 | Output shape, silence, blurring, clustering |
| Alert rules | 8 scenarios | Healthy is quiet, one lost replica is quiet, real failures fire |
| Smoke test | 8 checks | The whole stack with a real photo |
