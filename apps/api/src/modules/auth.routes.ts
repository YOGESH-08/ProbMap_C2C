import { Router } from "express";
import { loginSchema, registerSchema } from "@fixmyjilla/shared";
import { checkCredentials, endSession, hashPassword, refreshSession, startSession } from "../lib/auth.ts";
import { sql } from "../lib/db.ts";
import { conflict } from "../lib/errors.ts";
import { limit } from "../lib/limits.ts";
import { route } from "../lib/route.ts";

export const authRoutes = Router();
const tag = "Auth";

route(
  authRoutes,
  { method: "post", path: "/auth/register", tag, access: "public", summary: "Create a citizen account", body: registerSchema, status: 201, use: [limit("register", 10, 60)] },
  async ({ body, res }) => {
    const [row] = await sql<{ id: string }[]>`
      INSERT INTO users (email, password_hash, full_name)
      VALUES (${body.email}, ${await hashPassword(body.password)}, ${body.fullName})
      ON CONFLICT (email) DO NOTHING RETURNING id`;
    if (!row) throw conflict("An account with that email already exists");
    return startSession(res, row.id);
  },
);
route(
  authRoutes,
  { method: "post", path: "/auth/login", tag, access: "public", summary: "Sign in", body: loginSchema, use: [limit("login", 20, 15)] },
  async ({ body, res }) => startSession(res, await checkCredentials(body.email, body.password)),
);
route(authRoutes, { method: "post", path: "/auth/refresh", tag, access: "public", summary: "Rotate the refresh cookie for a new access token" }, ({ req, res }) =>
  refreshSession(req, res),
);
route(authRoutes, { method: "post", path: "/auth/logout", tag, access: "public", summary: "Sign out" }, ({ req, res }) => endSession(req, res));
