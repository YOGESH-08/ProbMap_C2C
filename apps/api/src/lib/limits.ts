import { rateLimit } from "express-rate-limit";
import { RedisStore, type RedisReply } from "rate-limit-redis";
import { config } from "../config.ts";
import { redis } from "./redis.ts";

/** Counters live in Redis so limits hold across API replicas. They fail open if Redis is down. */
export const limit = (name: string, max: number, windowMinutes: number) =>
  rateLimit({
    windowMs: windowMinutes * 60_000,
    limit: max,
    standardHeaders: "draft-8",
    legacyHeaders: false,
    passOnStoreError: true,
    skip: () => !config.RATE_LIMIT,
    store: config.RATE_LIMIT
      ? new RedisStore({ prefix: `rl:${name}:`, sendCommand: (cmd: string, ...args: string[]) => redis.call(cmd, ...args) as Promise<RedisReply> })
      : undefined,
    message: { error: { code: "rate_limited", message: "Too many requests. Wait a little and try again." } },
  });
