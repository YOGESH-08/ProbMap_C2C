import { rateLimit } from "express-rate-limit";
import type { Redis } from "ioredis";
import { RedisStore, type RedisReply } from "rate-limit-redis";
import { config } from "../config.ts";
import { redisConnection } from "./redis.ts";

/*
 * Not the shared client: that one waits for as long as Redis is away, which is right
 * for jobs but would leave every sign-in hanging. This one gives up quickly.
 */
export const limiterRedis = config.RATE_LIMIT ? redisConnection({ commandTimeout: 500 }) : null;

function redisStore(client: Redis, name: string) {
  const store = new RedisStore({
    prefix: `rl:${name}:`,
    sendCommand: (cmd: string, ...args: string[]) => client.call(cmd, ...args) as Promise<RedisReply>,
  });
  // The store preloads two scripts and reloads them on use. Unhandled, a failed preload
  // would crash an API that happens to start while Redis is down.
  store.incrementScriptSha.catch(() => {});
  store.getScriptSha.catch(() => {});
  return store;
}

/** Counters live in Redis so limits hold across API replicas. If Redis is down, requests are let through. */
export const limit = (name: string, max: number, windowMinutes: number) =>
  rateLimit({
    windowMs: windowMinutes * 60_000,
    limit: max,
    standardHeaders: "draft-8",
    legacyHeaders: false,
    passOnStoreError: true,
    skip: () => !config.RATE_LIMIT,
    store: limiterRedis ? redisStore(limiterRedis, name) : undefined,
    message: { error: { code: "rate_limited", message: "Too many requests. Wait a little and try again." } },
  });
