import { Redis, type RedisOptions } from "ioredis";
import { Queue } from "bullmq";
import { config } from "../config.ts";
import { log } from "./log.ts";

export const redisConnection = (options: RedisOptions = {}) => {
  const client = new Redis(config.REDIS_URL, { maxRetriesPerRequest: null, ...options });
  client.on("error", (err) => log.error({ err }, "redis"));
  return client;
};

export const redis = redisConnection();

export const QUEUE = "issues";
export const queue = new Queue(QUEUE, {
  connection: redis,
  defaultJobOptions: {
    attempts: 5,
    backoff: { type: "exponential", delay: 2000 },
    removeOnComplete: 500,
    removeOnFail: 1000,
  },
});

/**
 * Best effort. If Redis is down the report is still saved with ai_status
 * 'pending', and the worker's sweep picks it up once the queue is back.
 */
export async function enqueueEnrich(issueId: string) {
  try {
    await Promise.race([
      queue.add("enrich", { issueId }, { jobId: `enrich-${issueId}` }),
      new Promise((_, reject) => setTimeout(() => reject(new Error("enqueue timed out")), 1000)),
    ]);
  } catch (err) {
    log.warn({ err, issueId }, "enqueue failed; the sweep will retry");
  }
}

export const enqueueProof = (claimId: string) => queue.add("proof", { claimId }, { jobId: `proof-${claimId}` });

export const CHANNEL = "issue-events";
export const publish = (event: { id: string; type: string }) =>
  void redis.publish(CHANNEL, JSON.stringify(event)).catch((err) => log.warn({ err }, "publish failed"));
