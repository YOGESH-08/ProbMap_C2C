# FixMyJilla

![FixMyJilla](docs/images/wordmark.jpg)

Report a street problem with a photo. Neighbours confirm it, the city fixes it, and everyone can see how long that took.

![Landing page: a pothole marked with a sprayed survey cross](docs/images/landing.jpg)

## Run it

You need Docker. Nothing else, and no API keys.

```bash
docker compose up --build
```

Open http://localhost:8080 and pick a role under **Look around the demo** on the sign-in page. API docs are at http://localhost:8080/api/v1/docs. The first build downloads about 160 MB of model weights.

## What it does

| Who | Can |
| --- | --- |
| Anyone | Browse the map, search, compare districts |
| Resident | Report with a photo, confirm others' reports, comment, get notified |
| Volunteer | Fix something, send a photo as proof, earn points |
| District admin | Work a prioritised queue, merge duplicates, review fixes, see hotspots, export CSV |
| Superadmin | Manage district admins |

- **The photo fills in the form.** A model running on CPU suggests the category, or says nothing when it is unsure.
- **Duplicates are caught before they are filed**, by location and by what the photo shows.
- **Search by what is in the picture.** "Trash bags near a wall" works even if nobody typed those words.
- **Ask in plain words.** "What is overdue in Adyar?" gets a counted answer with a link to every report it used.
- **Private by default.** Location data is stripped and faces are blurred before a photo is shown to anyone.
- **Fair scorecards.** A district gets a score only after 10 resolved reports.
- **Live.** Lists and maps update by themselves, and rows slide to their new place.

![The map with open reports](docs/images/home.jpg)

| Report a problem | Work the queue |
| --- | --- |
| ![Report form](docs/images/report.jpg) | ![Admin desk](docs/images/desk.jpg) |

## The model, honestly

The first model scored 0.89 F1 and was useless: every pothole in the dataset was greyscale and nothing else was, so it had learned to detect grey. The second scored 0.97 on a random split and fell to 61-82% on photos from anywhere else.

So the final one is tested by leaving **whole sources** out of training. On sources it has never seen it is right **at least 99.7% of the time when it answers**, and it answers 23-92% of the time depending on the source. The full story, limits included, is in the [model card](docs/MODEL_CARD.md).

## Ask, and why it is not plain RAG

Similarity search returns lookalikes. It cannot count, so it gets "how many are overdue?" wrong. Here a question is first read into SQL filters, and only leftover descriptive words go to hybrid search (keywords plus CLIP, joined by reciprocal rank fusion). The page shows how the question was read.

That works with no LLM. To have answers written out, point `LLM_URL` at any OpenAI-compatible server. An answer is thrown away if it cites a report it was not given or uses a number that is not in the facts. With [Ollama](https://ollama.com):

```bash
ollama pull qwen2.5:3b
LLM_URL=http://host.docker.internal:11434/v1 docker compose up -d
```

![A question answered from the reports](docs/images/ask.jpg)

## How it fits together

```mermaid
flowchart LR
  browser["React app"] --> nginx --> api["API<br/>Express, TypeScript"]
  api --> pg[("PostgreSQL<br/>PostGIS, pgvector")]
  api <--> redis[("Redis")]
  redis --> worker["Worker<br/>BullMQ"]
  worker --> ml["Model service<br/>FastAPI, ONNX"]
  worker --> pg
  api --> ml
```

| Read | For |
| --- | --- |
| [About the project](docs/ABOUT.md) | The problem, who it is for, what is worth a look |
| [High-level design](docs/HLD.md) | Parts, data flow, decisions, security |
| [Low-level design](docs/LLD.md) | Tables, endpoints, algorithms, edge cases |
| [Model card](docs/MODEL_CARD.md) | How the photo model was tested, and its limits |

With three API replicas on one laptop it served 1,108 requests a second at 239 ms p95, with no failures ([details](docs/HLD.md#measured)). Scale with `docker compose up -d --scale api=3`.

## Monitoring

```bash
docker compose --profile monitoring up -d
```

Open http://localhost:3001. The dashboard shows what visitors feel, photo processing and how the AI is behaving, next to anything that is wrong right now.

![Grafana dashboard](docs/images/grafana.jpg)

Eleven alerts cover outages, errors, slow pages, stuck photos, password guessing and a model that has gone quiet. Each says what residents notice and what to check first, and the rules have their own tests. To get them in Discord, set `ALERT_DISCORD_URL`.

## Built with

React 19, TypeScript, Tailwind, MapLibre, Motion, Matter.js · Express 5, BullMQ, Redis · PostgreSQL 17 with PostGIS and pgvector · FastAPI, ONNX Runtime, CLIP, scikit-learn · Docker, Prometheus, Grafana, GitHub Actions

```
apps/web          React app
apps/api          API, worker, migrations, demo data
packages/shared   Rules, schemas and types used by both
services/ml       Model service and training code
infra             Database image, monitoring, smoke test, load test
docs              About, HLD, LLD, model card
```

## Develop

Needs Node 22.12+ and Python 3.12.

```bash
npm install
docker compose up -d --build db redis ml   # stop the full stack first if it is running
echo DEMO_MODE=true > apps/api/.env
npm run setup -w @fixmyjilla/api
```

Then run `npm run dev:api`, `npm run dev:worker` and `npm run dev:web` in three terminals and open http://localhost:5173.

```bash
npm run lint && npm run typecheck && npm test      # API tests use the real database
python infra/smoke.py http://localhost:8080        # the whole stack, with a real photo
k6 run infra/load.js
```

To retrain, from `services/ml`:

```bash
pip install -r requirements-dev.txt
python app/fetch_models.py
python training/download_data.py
python -m training.train
pytest
```

## Deploying

Copy `.env.example` to `.env` and set every value. Set `GRAFANA_PASSWORD` too if you use monitoring, and keep port 3001 private: the dashboard can be viewed without signing in. Outside demo mode the API refuses to start with the built-in secret or without secure cookies. Put it behind HTTPS.

Demo mode publishes working admin logins on the sign-in page. **Never turn it on for a site with real data.**

## Credits

FixMyJilla began as ProbMap, a first-year team project. District scorecards, face blurring and community verification were inspired by [JunkSnap](https://github.com/Girish-Garg/JunkSnap); no code was taken from it. Map data © OpenStreetMap contributors, tiles by OpenFreeMap. Demo photo sources are in [`apps/api/seed`](apps/api/seed/SOURCES.md).
