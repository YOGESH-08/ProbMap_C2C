import { createServer } from "node:http";
import { Counter, Gauge, Histogram, register } from "prom-client";
import { sql } from "./db.ts";
import { log } from "./log.ts";
import { queue } from "./redis.ts";

export const httpDuration = new Histogram({
  name: "http_request_duration_seconds",
  help: "API latency by route",
  labelNames: ["method", "route", "status"],
  buckets: [0.005, 0.01, 0.025, 0.05, 0.1, 0.25, 0.5, 1, 2.5, 5],
});

/** facts: no LLM asked. model: its answer passed the check. rejected: it failed the check. unavailable: it did not answer. */
export const askAnswers = new Counter({
  name: "ask_answers_total",
  help: "Answers given by Ask, by outcome",
  labelNames: ["outcome"],
});
for (const outcome of ["facts", "model", "rejected", "unavailable"]) askAnswers.inc({ outcome }, 0);

export const jobDuration = new Histogram({
  name: "job_duration_seconds",
  help: "Background job time by name and outcome",
  labelNames: ["name", "outcome"],
  buckets: [0.05, 0.1, 0.25, 0.5, 1, 2.5, 5, 10, 30],
});

/**
 * Gauges read from the database and queue when Prometheus asks. Only the worker
 * registers them: one process, so scaling the API does not multiply the queries.
 */
export function registerWorkerGauges() {
  // Gauges are collected in parallel, so each waits for one shared reading. Setting them
  // all from a single gauge would leave the others a scrape behind.
  let reading: ReturnType<typeof readBacklog> | null = null;
  const backlog = () => {
    if (!reading) {
      reading = readBacklog();
      const clear = () => setTimeout(() => (reading = null), 500).unref();
      reading.then(clear, clear);
    }
    return reading;
  };
  const gauge = (name: string, help: string, pick: (row: Backlog) => number) =>
    new Gauge({
      name,
      help,
      async collect() {
        this.set(pick(await backlog()));
      },
    });
  gauge("photos_oldest_pending_seconds", "How long the oldest unprocessed photo has waited", (r) => r.age);
  gauge("photos_pending", "Photos not processed yet", (r) => r.pending);
  gauge("reports_open", "Open reports", (r) => r.open);
  gauge("reports_overdue", "Open reports past their deadline", (r) => r.overdue);
  new Gauge({
    name: "queue_jobs",
    help: "Jobs in the queue by state",
    labelNames: ["state"],
    async collect() {
      const states = await timeboxed(queue.getJobCounts("waiting", "active", "delayed", "failed"));
      for (const [state, n] of Object.entries(states)) this.set({ state }, n);
    },
  });
}

interface Backlog {
  pending: number;
  age: number;
  open: number;
  overdue: number;
}

async function readBacklog(): Promise<Backlog> {
  const [row] = await timeboxed(sql<Backlog[]>`
    SELECT count(*) FILTER (WHERE ai_status <> 'done')::int AS pending,
      coalesce(extract(epoch FROM now() - min(created_at) FILTER (WHERE ai_status <> 'done')), 0)::float AS age,
      count(*) FILTER (WHERE status IN ('reported', 'acknowledged', 'in_progress') AND duplicate_of IS NULL)::int AS open,
      count(*) FILTER (WHERE status IN ('reported', 'acknowledged', 'in_progress') AND duplicate_of IS NULL AND due_at < now())::int AS overdue
    FROM issues`);
  return row!;
}

/** A scrape must fail quickly when Redis or the database is away, not hang until Prometheus gives up. */
const timeboxed = <T>(work: Promise<T>): Promise<T> =>
  Promise.race([work, new Promise<never>((_, reject) => setTimeout(() => reject(new Error("metrics timed out")), 3000).unref())]);

/** The worker has no web server of its own, so this one exists only for Prometheus. */
export function serveMetrics(port: number) {
  return createServer((_req, res) => {
    register.metrics().then(
      (body) => res.writeHead(200, { "content-type": register.contentType }).end(body),
      (err) => {
        log.warn({ err }, "metrics unavailable");
        res.writeHead(503).end();
      },
    );
  }).listen(port);
}
