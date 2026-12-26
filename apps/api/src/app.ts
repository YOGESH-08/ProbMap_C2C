import cookieParser from "cookie-parser";
import express, { type ErrorRequestHandler, type Response } from "express";
import helmet from "helmet";
import multer from "multer";
import { pinoHttp } from "pino-http";
import { Histogram, collectDefaultMetrics, register } from "prom-client";
import swaggerUi from "swagger-ui-express";
import { randomUUID } from "node:crypto";
import type { AppConfig, District } from "@fixmyjilla/shared";
import { config } from "./config.ts";
import { demoAccounts } from "./db/demo.ts";
import { sql } from "./lib/db.ts";
import { AppError, notFound } from "./lib/errors.ts";
import { limiterRedis } from "./lib/limits.ts";
import { log } from "./lib/log.ts";
import { readPublic } from "./lib/photos.ts";
import { CHANNEL, redis, redisConnection } from "./lib/redis.ts";
import { openapi } from "./lib/route.ts";
import { adminRoutes } from "./modules/admin.routes.ts";
import { askRoutes } from "./modules/ask.ts";
import { authRoutes } from "./modules/auth.routes.ts";
import { communityRoutes } from "./modules/community.routes.ts";
import { issueRoutes } from "./modules/issues.routes.ts";

if (config.NODE_ENV !== "test") collectDefaultMetrics();
const duration = new Histogram({
  name: "http_request_duration_seconds",
  help: "API latency by route",
  labelNames: ["method", "route", "status"],
  buckets: [0.005, 0.01, 0.025, 0.05, 0.1, 0.25, 0.5, 1, 2.5],
});

export function createApp() {
  const app = express();
  app.set("trust proxy", 1);
  app.use(helmet({ contentSecurityPolicy: false }));
  app.use(
    pinoHttp({
      logger: log,
      genReqId: (req, res) => {
        const given = req.headers["x-request-id"];
        const id = typeof given === "string" && /^[\w-]{1,64}$/.test(given) ? given : randomUUID();
        res.setHeader("x-request-id", id);
        return id;
      },
      autoLogging: { ignore: (req) => /^\/(healthz|readyz|metrics)/.test(req.url ?? "") },
    }),
  );
  app.use((req, res, next) => {
    const stop = duration.startTimer();
    // The route pattern, never the raw URL: ids in labels would create a metric series per report.
    res.on("finish", () => stop({ method: req.method, route: req.route?.path ?? "unmatched", status: res.statusCode }));
    next();
  });

  app.get("/healthz", (_req, res) => void res.json({ ok: true }));
  app.get("/readyz", async (_req, res) => {
    await sql`SELECT 1`;
    res.json({ ok: true });
  });
  app.get("/metrics", async (_req, res) => void res.type(register.contentType).send(await register.metrics()));

  const api = express.Router();
  api.use(express.json({ limit: "32kb" }), cookieParser());
  api.get("/config", async (_req, res) => {
    const districts = await sql<District[]>`
      SELECT id, name, ST_Y(center::geometry) AS lat, ST_X(center::geometry) AS lng FROM districts ORDER BY name`;
    res.json({ districts: [...districts], demoAccounts: config.DEMO_MODE ? demoAccounts : [] } satisfies AppConfig);
  });
  api.get("/photos/:key", async (req, res) => {
    const photo = await readPublic(req.params.key).catch(() => null);
    if (!photo) throw notFound();
    res.setHeader("cache-control", "public, max-age=31536000, immutable");
    res.type("image/webp").send(photo);
  });
  api.get("/events", eventStream());
  api.use(authRoutes, issueRoutes, communityRoutes, adminRoutes, askRoutes);
  api.get("/openapi.json", (_req, res) => void res.json(openapi()));
  api.use("/docs", swaggerUi.serve, swaggerUi.setup(openapi(), { customSiteTitle: "FixMyJilla API" }));
  app.use("/api/v1", api);

  app.use(() => {
    throw notFound("No such endpoint");
  });
  app.use(onError);
  return app;
}

const onError: ErrorRequestHandler = (err, req, res, next) => {
  if (res.headersSent) return next(err);
  let known: AppError | undefined;
  if (err instanceof AppError) known = err;
  else if (err instanceof multer.MulterError) known = new AppError(err.code === "LIMIT_FILE_SIZE" ? 413 : 400, "bad_upload", err.code === "LIMIT_FILE_SIZE" ? "Photos can be up to 8 MB" : err.message);
  else if (typeof err?.status === "number" && err.status < 500) known = new AppError(err.status, "bad_request", "The request could not be read");
  if (!known) req.log.error({ err }, "unhandled error");
  res.status(known?.status ?? 500).json({
    error: {
      code: known?.code ?? "internal",
      message: known?.message ?? "Something went wrong on our side. Try again.",
      ...(known?.details !== undefined && { details: known.details }),
      requestId: req.id,
    },
  });
};

/** Server-sent events. One Redis subscription per process fans out to every browser connected to it. */
function eventStream() {
  const clients = new Set<Response>();
  let started = false;
  const start = () => {
    started = true;
    const sub = redisConnection();
    void sub.subscribe(CHANNEL).catch((err) => log.error({ err }, "subscribe failed"));
    sub.on("message", (_channel, message) => clients.forEach((c) => c.write(`data: ${message}\n\n`)));
    setInterval(() => clients.forEach((c) => c.write(": keep-alive\n\n")), 25_000).unref();
  };
  return (_req: express.Request, res: Response) => {
    if (!started) start();
    res.writeHead(200, { "content-type": "text/event-stream", "cache-control": "no-cache", "x-accel-buffering": "no" });
    res.write(": connected\n\n");
    clients.add(res);
    res.on("close", () => clients.delete(res));
  };
}

export const closeConnections = async () => {
  await sql.end({ timeout: 5 });
  redis.disconnect();
  limiterRedis?.disconnect();
};
