import { createHash, randomBytes, randomUUID } from "node:crypto";
import { hash, verify } from "@node-rs/argon2";
import { SignJWT, jwtVerify } from "jose";
import type { CookieOptions, Request, Response } from "express";
import type { SessionUser } from "@fixmyjilla/shared";
import { config } from "../config.ts";
import { sql } from "./db.ts";
import { unauthorized } from "./errors.ts";

const secret = new TextEncoder().encode(config.JWT_SECRET);
const REFRESH_COOKIE = "fixmyjilla_refresh";
const REFRESH_DAYS = 14;
const sha256 = (v: string) => createHash("sha256").update(v).digest();

export const hashPassword = (password: string) => hash(password);
// Verified against when the email is unknown, so timing does not reveal who has an account.
const decoyHash = hash(randomUUID());

const cookieOptions: CookieOptions = {
  httpOnly: true,
  sameSite: "strict",
  secure: config.COOKIE_SECURE,
  path: "/api/v1/auth",
};

const accessToken = (userId: string) =>
  new SignJWT().setProtectedHeader({ alg: "HS256" }).setSubject(userId).setIssuedAt().setExpirationTime("15m").sign(secret);

const userColumns = sql`id, email, full_name, role, district_id, points, volunteer_status`;

export async function findUser(id: string) {
  const [user] = await sql<SessionUser[]>`
    SELECT ${userColumns} FROM users WHERE id = ${id} AND disabled_at IS NULL`;
  return user;
}

export async function checkCredentials(email: string, password: string) {
  const [row] = await sql<{ id: string; passwordHash: string }[]>`
    SELECT id, password_hash FROM users WHERE email = ${email} AND disabled_at IS NULL`;
  const ok = await verify(row?.passwordHash ?? (await decoyHash), password);
  if (!row || !ok) throw unauthorized("Email or password is incorrect");
  return row.id;
}

export async function startSession(res: Response, userId: string, family: string = randomUUID()) {
  const token = randomBytes(32).toString("base64url");
  await sql`
    INSERT INTO refresh_tokens (token_hash, user_id, family, expires_at)
    VALUES (${sha256(token)}, ${userId}, ${family}, now() + make_interval(days => ${REFRESH_DAYS}))`;
  res.cookie(REFRESH_COOKIE, token, { ...cookieOptions, maxAge: REFRESH_DAYS * 86_400_000 });
  const user = await findUser(userId);
  if (!user) throw unauthorized();
  return { accessToken: await accessToken(userId), user };
}

/** Rotates the refresh token. Answers nothing (204) for a visitor who never signed in. A token presented twice means it leaked, so the whole login is revoked. */
export async function refreshSession(req: Request, res: Response) {
  const token = req.cookies[REFRESH_COOKIE] as string | undefined;
  if (!token) return undefined;
  const tokenHash = sha256(token);
  const [claimed] = await sql<{ userId: string; family: string }[]>`
    UPDATE refresh_tokens SET used_at = now()
    WHERE token_hash = ${tokenHash} AND used_at IS NULL AND expires_at > now()
    RETURNING user_id, family`;
  if (!claimed) {
    await sql`
      DELETE FROM refresh_tokens
      WHERE family = (SELECT family FROM refresh_tokens WHERE token_hash = ${tokenHash})`;
    res.clearCookie(REFRESH_COOKIE, cookieOptions);
    throw unauthorized("Your session has ended. Sign in again.");
  }
  return startSession(res, claimed.userId, claimed.family);
}

export async function endSession(req: Request, res: Response) {
  const token = req.cookies[REFRESH_COOKIE] as string | undefined;
  if (token) {
    await sql`
      DELETE FROM refresh_tokens
      WHERE family = (SELECT family FROM refresh_tokens WHERE token_hash = ${sha256(token)})`;
  }
  res.clearCookie(REFRESH_COOKIE, cookieOptions);
}

/**
 * The token only proves identity. Role and district are read from the database on
 * every request, so removing an admin takes effect immediately.
 */
export async function authenticate(req: Request): Promise<SessionUser | undefined> {
  const header = req.headers.authorization;
  if (!header?.startsWith("Bearer ")) return undefined;
  try {
    const { payload } = await jwtVerify(header.slice(7), secret, { algorithms: ["HS256"] });
    return payload.sub ? await findUser(payload.sub) : undefined;
  } catch {
    return undefined;
  }
}
