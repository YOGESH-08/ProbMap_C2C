import { writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { Worker, type Job } from "bullmq";
import { closeConnections } from "./app.ts";
import { config } from "./config.ts";
import { sql } from "./lib/db.ts";
import { log } from "./lib/log.ts";
import { QUEUE, queue, redisConnection } from "./lib/redis.ts";
import { jobDuration, registerWorkerGauges, serveMetrics } from "./lib/metrics.ts";
import { enrichIssue, processProof } from "./modules/enrich.ts";
import { refreshPriority } from "./modules/issues.service.ts";

/** Finds work whose job was lost (Redis down at submit time, or every retry used up) and queues it again. */
async function sweep() {
  const issues = await sql<{ id: string }[]>`
    SELECT id FROM issues WHERE ai_status <> 'done' AND created_at < now() - interval '1 minute' ORDER BY created_at LIMIT 500`;
  const claims = await sql<{ id: string }[]>`
    SELECT id FROM claims WHERE NOT proof_ready AND created_at < now() - interval '1 minute' LIMIT 500`;
  const jobs = [
    ...issues.map(({ id }) => ({ name: "enrich", data: { issueId: id }, jobId: `enrich-${id}` })),
    ...claims.map(({ id }) => ({ name: "proof", data: { claimId: id }, jobId: `proof-${id}` })),
  ];
  for (const { name, data, jobId } of jobs) {
    const old = await queue.getJob(jobId);
    if (old && (await old.isFailed())) await old.remove();
    await queue.add(name, data, { jobId });
  }
}

const worker = new Worker(
  QUEUE,
  async (job) => {
    switch (job.name) {
      case "enrich":
        return enrichIssue(job.data.issueId);
      case "proof":
        return processProof(job.data.claimId);
      case "sweep":
        return sweep();
      case "priorities":
        return refreshPriority();
    }
  },
  { connection: redisConnection(), concurrency: 2 },
);
const observe = (job: Job, outcome: string) =>
  jobDuration.observe({ name: job.name, outcome }, ((job.finishedOn ?? Date.now()) - (job.processedOn ?? Date.now())) / 1000);
worker.on("completed", (job) => {
  observe(job, "completed");
  if (job.name === "sweep") void writeFile(path.join(tmpdir(), "worker-alive"), "").catch((err) => log.warn({ err }, "heartbeat failed"));
});
worker.on("failed", async (job, err) => {
  log.error({ err, job: job?.name, data: job?.data, attempt: job?.attemptsMade }, "job failed");
  if (job) observe(job, "failed");
  if (job?.name === "enrich" && job.attemptsMade >= (job.opts.attempts ?? 1)) {
    await sql`UPDATE issues SET ai_status = 'failed' WHERE id = ${job.data.issueId} AND ai_status = 'pending'`;
  }
});

await queue.upsertJobScheduler("sweep", { every: 60_000 }, { name: "sweep" });
await queue.upsertJobScheduler("priorities", { every: 15 * 60_000 }, { name: "priorities" });
// Catch up at once after a deploy or an outage, rather than a minute later.
await queue.add("sweep", {});
registerWorkerGauges();
const metrics = serveMetrics(config.WORKER_METRICS_PORT);
log.info("worker started");

for (const signal of ["SIGTERM", "SIGINT"] as const) {
  process.once(signal, async () => {
    metrics.close();
    await worker.close();
    await closeConnections();
    process.exit(0);
  });
}
