import { z } from "zod";

const DEV_SECRET = "development-only-secret-do-not-deploy";

const schema = z
  .object({
    NODE_ENV: z.enum(["development", "test", "production"]).default("development"),
    PORT: z.coerce.number().default(4000),
    WORKER_METRICS_PORT: z.coerce.number().default(4001),
    DATABASE_URL: z.string().default("postgres://fixmyjilla:fixmyjilla@localhost:5433/fixmyjilla"),
    REDIS_URL: z.string().default("redis://localhost:6380"),
    ML_URL: z.string().default("http://localhost:8000"),
    JWT_SECRET: z.string().min(32).default(DEV_SECRET),
    UPLOAD_DIR: z.string().default("./uploads"),
    /** Shows one-click demo logins and permits the built-in secret. */
    DEMO_MODE: z.stringbool().default(false),
    COOKIE_SECURE: z.stringbool().default(false),
    /** Any OpenAI-compatible server, such as Ollama. Leave empty to run "Ask" without an LLM. */
    LLM_URL: z.string().default(""),
    LLM_MODEL: z.string().default("qwen2.5:3b"),
    LLM_API_KEY: z.string().default(""),
    RATE_LIMIT: z.stringbool().default(true),
    LOG_LEVEL: z.string().default("info"),
  })
  .refine((c) => c.NODE_ENV !== "production" || c.DEMO_MODE || (c.JWT_SECRET !== DEV_SECRET && c.COOKIE_SECURE), {
    message: "Production needs its own JWT_SECRET and COOKIE_SECURE=true (or DEMO_MODE=true)",
  });

export const config = schema.parse(process.env);
