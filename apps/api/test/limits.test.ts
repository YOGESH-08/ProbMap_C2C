import express from "express";
import request from "supertest";
import { afterAll, expect, it, vi } from "vitest";

afterAll(() => vi.unstubAllEnvs());

it("lets requests through quickly when Redis is unreachable", async () => {
  vi.stubEnv("RATE_LIMIT", "true");
  vi.stubEnv("REDIS_URL", "redis://127.0.0.1:59997");
  vi.resetModules();
  const { limit, limiterRedis } = await import("../src/lib/limits.ts");
  const { redis } = await import("../src/lib/redis.ts");
  const app = express().get("/", limit("test", 5, 1), (_req, res) => void res.json({ ok: true }));
  const started = Date.now();
  expect((await request(app).get("/")).status).toBe(200);
  expect(Date.now() - started).toBeLessThan(3000);
  limiterRedis?.disconnect();
  redis.disconnect();
});
