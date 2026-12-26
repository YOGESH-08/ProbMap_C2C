import { randomUUID } from "node:crypto";
import { SignJWT, UnsecuredJWT } from "jose";
import sharp from "sharp";
import request from "supertest";
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { MIN_SCORECARD_SAMPLE } from "@fixmyjilla/shared";
import { closeConnections, createApp } from "../src/app.ts";
import { migrate } from "../src/db/migrate.ts";
import { seedDistricts } from "../src/db/seed.ts";
import { hashPassword } from "../src/lib/auth.ts";
import { sql } from "../src/lib/db.ts";
import { ml, toVector } from "../src/lib/ml.ts";
import { csvCell } from "../src/modules/admin.routes.ts";
import { enrichIssue } from "../src/modules/enrich.ts";

const app = createApp();
const api = "/api/v1";
const PASSWORD = "correct-horse-battery";
const ADYAR = { lat: 13.0063, lng: 80.2574 };
let photo: Buffer;
let districtIds: Record<string, number>;

interface Actor {
  id: string;
  token: string;
}

async function actor(props: { role?: string; district?: string; volunteer?: string } = {}): Promise<Actor> {
  const email = `${randomUUID()}@test.dev`;
  const [u] = await sql<{ id: string }[]>`
    INSERT INTO users (email, password_hash, full_name, role, district_id, volunteer_status)
    VALUES (${email}, ${await hashPassword(PASSWORD)}, 'Test Person', ${props.role ?? "citizen"},
            ${props.district ? districtIds[props.district]! : null}, ${props.volunteer ?? "none"}) RETURNING id`;
  const res = await request(app).post(`${api}/auth/login`).send({ email, password: PASSWORD });
  return { id: u!.id, token: res.body.accessToken };
}

const as = (who: Actor | undefined, method: "get" | "post" | "patch" | "delete", path: string) => {
  const r = request(app)[method](api + path);
  return who ? r.set("authorization", `Bearer ${who.token}`) : r;
};

const report = (who: Actor, over: Record<string, string | number> = {}) => {
  const fields = {
    title: "Deep pothole here", description: "It has been here for weeks", category: "pothole", severity: "medium",
    ...ADYAR, clientRequestId: randomUUID(), ...over,
  };
  const r = as(who, "post", "/issues").attach("photo", photo, "p.jpg");
  for (const [k, v] of Object.entries(fields)) r.field(k, String(v));
  return r;
};

beforeAll(async () => {
  await migrate();
  await migrate(); // must be repeatable
  await seedDistricts();
  districtIds = Object.fromEntries((await sql<{ name: string; id: number }[]>`SELECT name, id FROM districts`).map((d) => [d.name, d.id]));
  photo = await sharp({ create: { width: 64, height: 64, channels: 3, background: "gray" } })
    .withExif({ IFD0: { Copyright: "secret-owner" } }).jpeg().toBuffer();
});
afterEach(() => vi.restoreAllMocks());
afterAll(closeConnections);

describe("authentication", () => {
  it("rejects forged tokens, including the unsigned kind v1 accepted", async () => {
    const victim = await actor({ role: "superadmin" });
    const unsigned = new UnsecuredJWT({}).setSubject(victim.id).encode();
    const wrongKey = await new SignJWT().setProtectedHeader({ alg: "HS256" }).setSubject(victim.id).sign(new TextEncoder().encode("x".repeat(32)));
    for (const token of [unsigned, wrongKey]) expect((await as({ id: "", token }, "get", "/staff")).status).toBe(401);
  });

  it("rotates refresh tokens and ends the whole login when one is replayed", async () => {
    const agent = request.agent(app);
    const signup = await agent.post(`${api}/auth/register`).send({ fullName: "New Person", email: `${randomUUID()}@test.dev`, password: PASSWORD });
    expect(signup.status).toBe(201);
    const stolen = signup.headers["set-cookie"]![0]!.split(";")[0]!;
    expect(signup.headers["set-cookie"]![0]).toMatch(/HttpOnly.*SameSite=Strict/);
    expect((await agent.post(`${api}/auth/refresh`)).status).toBe(200);
    expect((await request(app).post(`${api}/auth/refresh`).set("cookie", stolen)).status).toBe(401);
    expect((await agent.post(`${api}/auth/refresh`)).status).toBe(401);
    expect((await request(app).post(`${api}/auth/refresh`)).status).toBe(204); // never signed in
  });

  it("locks out a disabled admin immediately, without waiting for the token to expire", async () => {
    const [boss, admin] = [await actor({ role: "superadmin" }), await actor({ role: "admin", district: "Adyar" })];
    expect((await as(admin, "get", "/admin/stats")).status).toBe(200);
    expect((await as(boss, "delete", `/staff/${admin.id}`)).status).toBe(204);
    expect((await as(admin, "get", "/admin/stats")).status).toBe(401);
  });

  it("gives the same answer for a wrong password and an unknown email", async () => {
    const a = await request(app).post(`${api}/auth/login`).send({ email: "nobody@test.dev", password: "wrong" });
    expect([a.status, a.body.error.message]).toEqual([401, "Email or password is incorrect"]);
  });

  it("guards every admin and superadmin route in the published API", async () => {
    const citizen = await actor();
    const { body: doc } = await request(app).get(`${api}/openapi.json`);
    let checked = 0;
    for (const [path, methods] of Object.entries<Record<string, { description: string }>>(doc.paths)) {
      for (const [method, op] of Object.entries(methods)) {
        if (!/Access: (admin|superadmin)/.test(op.description)) continue;
        const url = path.replace("{id}", randomUUID());
        expect((await as(undefined, method as "get", url)).status, `${method} ${path}`).toBe(401);
        expect((await as(citizen, method as "get", url)).status, `${method} ${path}`).toBe(403);
        checked++;
      }
    }
    expect(checked).toBeGreaterThanOrEqual(12);
  });
});

describe("reporting", () => {
  it("files a report, assigns the district and starts the timeline", async () => {
    const res = await report(await actor());
    expect(res.status).toBe(201);
    expect(res.body).toMatchObject({ districtName: "Adyar", status: "reported", isMine: true, aiStatus: "pending", photoUrl: null });
    expect(res.body.events).toHaveLength(1);
    expect(res.body.priority).toBeGreaterThan(0);
  });

  it("creates one report when the same submit arrives several times at once", async () => {
    const me = await actor();
    const clientRequestId = randomUUID();
    const all = await Promise.all([1, 2, 3, 4].map(() => report(me, { clientRequestId })));
    expect(new Set(all.map((r) => r.body.id)).size).toBe(1);
  });

  it("explains which field is wrong", async () => {
    const res = await report(await actor(), { title: "x" });
    expect(res.status).toBe(400);
    expect(res.body.error.details[0].field).toBe("title");
  });

  it("refuses files that are not images and places outside the city", async () => {
    const me = await actor();
    const fake = await as(me, "post", "/issues/assist").attach("photo", Buffer.from("<?php echo 1;"), "x.jpg").field("lat", 13).field("lng", 80.25);
    expect(fake.body.available).toBe(false);
    const r = as(me, "post", "/issues").attach("photo", Buffer.from("not an image"), "x.jpg");
    for (const [k, v] of Object.entries({ title: "A title", description: "A description", category: "other", severity: "low", ...ADYAR, clientRequestId: randomUUID() })) r.field(k, String(v));
    expect((await r).status).toBe(400);
    expect((await report(me, { lat: 28.6, lng: 77.2 })).status).toBe(400);
  });

  it("still accepts reports while the model service is down", async () => {
    const me = await actor();
    const assist = await as(me, "post", "/issues/assist").attach("photo", photo, "p.jpg").field("lat", 13.0063).field("lng", 80.2574);
    expect(assist.body).toMatchObject({ available: false, suggestion: null });
    expect((await report(me)).status).toBe(201);
  });

  it("publishes only the blurred photo, with metadata gone", async () => {
    const { body: issue } = await report(await actor());
    vi.spyOn(ml, "blurFaces").mockImplementation(async (b) => Buffer.from(b));
    vi.spyOn(ml, "analyze").mockResolvedValue({ embedding: Array(512).fill(0.1), scores: [{ category: "pothole", confidence: 0.9 }], accepted: true });
    await enrichIssue(issue.id);
    await enrichIssue(issue.id); // a retried job is harmless
    const { body } = await as(undefined, "get", `/issues/${issue.id}`);
    expect(body).toMatchObject({ aiStatus: "done", aiCategory: "pothole" });
    const img = await request(app).get(body.photoUrl);
    expect(img.type).toBe("image/webp");
    expect((await sharp(img.body).metadata()).exif).toBeUndefined();
  });

  it("does not publish a photo when blurring fails", async () => {
    const { body: issue } = await report(await actor());
    vi.spyOn(ml, "blurFaces").mockRejectedValue(new Error("down"));
    await expect(enrichIssue(issue.id)).rejects.toThrow();
    const [row] = await sql<{ photoKey: string }[]>`SELECT photo_key FROM issues WHERE id = ${issue.id}`;
    expect((await request(app).get(`${api}/photos/${row!.photoKey}`)).status).toBe(404);
  });

  it("hides the reporter's full name and email from the public", async () => {
    const { body: issue } = await report(await actor());
    const { body } = await as(undefined, "get", `/issues/${issue.id}`);
    expect([body.reporter, body.reporterEmail]).toEqual(["Test", null]);
  });

  it("lets only the reporter withdraw, and only before the city acts", async () => {
    const [me, other, admin] = [await actor(), await actor(), await actor({ role: "admin", district: "Adyar" })];
    const { body: a } = await report(me);
    expect((await as(other, "delete", `/issues/${a.id}`)).status).toBe(403);
    expect((await as(me, "delete", `/issues/${a.id}`)).status).toBe(204);
    const { body: b } = await report(me);
    await as(admin, "patch", `/issues/${b.id}/status`).send({ status: "acknowledged", version: 1 });
    expect((await as(me, "delete", `/issues/${b.id}`)).status).toBe(409);
  });
});

describe("support and duplicates", () => {
  it("counts each supporter once under concurrency, and never the reporter", async () => {
    const [me, a, b] = [await actor(), await actor(), await actor()];
    const { body: issue } = await report(me);
    await Promise.all([a, a, b, b, a].map((who) => as(who, "post", `/issues/${issue.id}/support`)));
    expect((await as(me, "post", `/issues/${issue.id}/support`)).status).toBe(409);
    expect((await as(undefined, "get", `/issues/${issue.id}`)).body.supporters).toBe(2);
  });

  it("flags a duplicate only when it is both near and similar", async () => {
    const [me, other] = [await actor(), await actor()];
    const place = { lat: 13.0001, lng: 80.2601 };
    const { body: issue } = await report(me, place);
    const v = Array.from({ length: 512 }, (_, i) => (i === 0 ? 1 : 0));
    const orthogonal = Array.from({ length: 512 }, (_, i) => (i === 1 ? 1 : 0));
    await sql`UPDATE issues SET embedding = ${toVector(v)}::vector WHERE id = ${issue.id}`;
    const assist = async (embedding: number[], at: { lat: number; lng: number }) => {
      vi.spyOn(ml, "analyze").mockResolvedValue({ embedding, scores: [{ category: "pothole", confidence: 0.9 }], accepted: true });
      const r = await as(other, "post", "/issues/assist").attach("photo", photo, "p.jpg").field("lat", at.lat).field("lng", at.lng);
      return r.body.duplicates.map((d: { id: string }) => d.id);
    };
    expect(await assist(v, { ...place, lat: place.lat + 0.0002 })).toEqual([issue.id]); // 22 m away
    expect(await assist(v, { ...place, lat: place.lat + 0.002 })).toEqual([]); // 220 m away
    expect(await assist(orthogonal, place)).toEqual([]);
  });

  it("merging moves supporters across without double counting", async () => {
    const [r1, r2, both] = [await actor(), await actor(), await actor()];
    const admin = await actor({ role: "admin", district: "Adyar" });
    const [{ body: keep }, { body: dup }] = [await report(r1), await report(r2)];
    for (const i of [keep, dup]) await as(both, "post", `/issues/${i.id}/support`);
    const merged = await as(admin, "post", `/issues/${dup.id}/merge`).send({ duplicateOf: keep.id });
    expect(merged.body).toMatchObject({ id: keep.id, supporters: 2 }); // both + r2
    expect((await as(admin, "post", `/issues/${keep.id}/merge`).send({ duplicateOf: dup.id })).status).toBe(409);
    const listed = await as(r2, "get", "/issues?mine=true");
    expect(listed.body.items).toHaveLength(0);
  });
});

describe("triage", () => {
  it("keeps admins inside their own district", async () => {
    const { body: issue } = await report(await actor());
    const outsider = await actor({ role: "admin", district: "Royapuram" });
    expect((await as(outsider, "patch", `/issues/${issue.id}/status`).send({ status: "acknowledged", version: 1 })).status).toBe(403);
  });

  it("refuses illegal transitions and stale edits, and notifies the reporter", async () => {
    const [me, admin] = [await actor(), await actor({ role: "admin", district: "Adyar" })];
    const { body: issue } = await report(me);
    const set = (status: string, version: number) => as(admin, "patch", `/issues/${issue.id}/status`).send({ status, version });
    const race = await Promise.all([set("acknowledged", 1), set("rejected", 1)]);
    expect(race.map((r) => r.status).sort()).toEqual([200, 409]);
    const { body: now } = await as(admin, "get", `/issues/${issue.id}`);
    expect((await set(now.status, now.version)).status).toBe(409);
    expect((await as(me, "get", "/notifications")).body).toHaveLength(1);
  });
});

describe("volunteers", () => {
  it("runs from application to approved fix, paying points once", async () => {
    const [me, vol, admin] = [await actor(), await actor(), await actor({ role: "admin", district: "Adyar" })];
    const { body: issue } = await report(me);
    const claim = () => as(vol, "post", `/issues/${issue.id}/claims`).attach("photo", photo, "p.jpg").field("message", "Filled and levelled");
    expect((await claim()).status).toBe(403);
    expect((await as(vol, "post", "/volunteer/request").send({ districtId: districtIds.Adyar })).status).toBe(204);
    expect((await as(admin, "patch", `/admin/volunteers/${vol.id}`).send({ status: "approved" })).status).toBe(204);
    const claims = await Promise.all([claim(), claim()]);
    expect(claims.map((r) => r.status).sort()).toEqual([201, 409]);
    const id = claims.find((r) => r.status === 201)!.body.id;
    const reviews = await Promise.all([1, 2].map(() => as(admin, "post", `/admin/claims/${id}/review`).send({ decision: "approved" })));
    expect(reviews.map((r) => r.status).sort()).toEqual([204, 404]);
    expect((await as(undefined, "get", `/issues/${issue.id}`)).body.status).toBe("resolved");
    const [row] = await sql<{ points: number }[]>`SELECT points FROM users WHERE id = ${vol.id}`;
    expect(row!.points).toBe(10);
  });
});

describe("ask", () => {
  const llmSays = (content: string) =>
    vi.spyOn(globalThis, "fetch").mockImplementation(async (url) => {
      if (String(url).endsWith("/chat/completions")) return new Response(JSON.stringify({ choices: [{ message: { content } }] }));
      throw new Error("offline");
    });
  const ask = (path: string, question: string) => as(undefined, "post", path).send({ question });

  it("counts with SQL, not similarity, and never needs an LLM", async () => {
    await report(await actor(), { category: "drainage", lat: 13.085, lng: 80.2101 });
    const { body } = await ask("/ask", "How many drainage problems are open in Anna Nagar?");
    expect(body).toMatchObject({ total: 1, writtenBy: "facts", understoodAs: ["Drainage", "Open", "Anna Nagar"] });
    expect(body.sources[0]).toMatchObject({ category: "drainage", districtName: "Anna Nagar" });
  });
  it("uses a grounded answer and discards an invented one", async () => {
    llmSays("One drainage report is open in Anna Nagar [1].");
    expect((await ask("/ask/elaborate", "drainage in Anna Nagar")).body.writtenBy).toBe("model");
    vi.restoreAllMocks();
    llmSays("There are 940 drainage reports [1].");
    const { body } = await ask("/ask/elaborate", "drainage in Anna Nagar");
    expect(body.writtenBy).toBe("facts");
    expect(body.answer).not.toContain("940");
  });
  it("falls back to the facts when the LLM is down", async () => {
    expect((await ask("/ask/elaborate", "drainage in Anna Nagar")).body).toMatchObject({ writtenBy: "facts", total: 1 });
  });
});

describe("metrics", () => {
  it("labels by route pattern and reports what the worker still has to do", async () => {
    const { registerWorkerGauges } = await import("../src/lib/metrics.ts");
    registerWorkerGauges();
    const { body: issue } = await report(await actor());
    await as(undefined, "get", `/issues/${issue.id}`);
    const { text } = await request(app).get("/metrics");
    expect(text).toContain('route="/issues/:id"');
    expect(text).not.toContain(issue.id);
    expect(Number(/^photos_pending (\d+)/m.exec(text)![1])).toBeGreaterThan(0);
    expect(text).toMatch(/^queue_jobs\{state="waiting"\} \d+/m);
  });
});

describe("public data", () => {
  it("withholds a district's score until there are enough closed reports", async () => {
    const me = await actor();
    const add = (n: number) => sql`
      INSERT INTO issues (title, description, category, severity, status, location, district_id, photo_key, reporter_id, due_at, resolved_at, client_request_id)
      SELECT 't', 'd', 'other', 'low', 'resolved', ST_MakePoint(80.29, 13.11)::geography, ${districtIds.Royapuram!}, 'k', ${me.id}, now() + interval '1 day', now(), gen_random_uuid()
      FROM generate_series(1, ${n}::int)`;
    const score = async () => (await as(undefined, "get", "/scorecards")).body.find((s: { name: string }) => s.name === "Royapuram").onTimeRate;
    await add(MIN_SCORECARD_SAMPLE - 1);
    expect(await score()).toBeNull();
    const order = (await as(undefined, "get", "/scorecards")).body.map((s: { onTimeRate: number | null }) => s.onTimeRate === null);
    expect(order).toEqual([...order].sort()); // position must not hint at a withheld score
    await add(1);
    expect(await score()).toBe(1);
  });

  it("falls back to keyword search when the model is down", async () => {
    await report(await actor(), { title: "Zebra crossing faded away" });
    const res = await as(undefined, "get", "/issues?q=zebra");
    expect(res.body.items.map((i: { title: string }) => i.title)).toEqual(["Zebra crossing faded away"]);
  });

  it("defuses spreadsheet formulas in the CSV export but leaves numbers alone", async () => {
    expect(csvCell('=HYPERLINK("x")')).toBe(`"'=HYPERLINK(""x"")"`);
    expect(csvCell(-5)).toBe('"-5"');
    const admin = await actor({ role: "admin", district: "Adyar" });
    const res = await as(admin, "get", "/admin/export.csv");
    expect(res.text.split("\n")[0]).toContain("ref,title,category");
  });
});
