import {
  canTransition,
  isOpen,
  priorityScore,
  slaHours,
  type Category,
  type IssueComment,
  type IssueDetail,
  type IssueEvent,
  type SessionUser,
  type Severity,
  type SimilarIssue,
  type Status,
  type createIssueSchema,
  type listIssuesSchema,
} from "@fixmyjilla/shared";
import type { z } from "zod";
import { sql, type Sql } from "../lib/db.ts";
import { badRequest, conflict, forbidden, notFound } from "../lib/errors.ts";
import { log } from "../lib/log.ts";
import { ml, toVector } from "../lib/ml.ts";
import { deletePhoto, savePhoto } from "../lib/photos.ts";
import { enqueueEnrich, publish } from "../lib/redis.ts";
import { OPEN, issueColumns, point, toSummary, type IssueRow } from "./issues.sql.ts";

const SERVICE_RADIUS_M = 12_000;
export const DUPLICATE_RADIUS_M = 60;
/** Chosen from the precision/recall sweep in services/ml/artifacts/metrics.json. */
export const DUPLICATE_SIMILARITY = 0.88;

/** Admins act only inside their own district; superadmins anywhere. */
export function assertScope(user: SessionUser, districtId: number) {
  if (user.role === "superadmin") return;
  if (user.role !== "admin" || user.districtId !== districtId) throw forbidden("That report belongs to another district");
}

export async function districtAt(lat: number, lng: number) {
  const [d] = await sql<{ id: number; name: string; lat: number; lng: number }[]>`
    SELECT id, name, ST_Y(center::geometry) AS lat, ST_X(center::geometry) AS lng
    FROM districts WHERE ST_DWithin(center, ${point(lat, lng)}, ${SERVICE_RADIUS_M})
    ORDER BY center <-> ${point(lat, lng)} LIMIT 1`;
  return d ?? null;
}

const notify = (tx: Sql, userId: string, issueId: string, message: string) =>
  tx`INSERT INTO notifications (user_id, issue_id, message) VALUES (${userId}, ${issueId}, ${message})`;

export async function createIssue(user: SessionUser, input: z.output<typeof createIssueSchema>, photo: Buffer) {
  const existing = async () => {
    const [row] = await sql<{ id: string }[]>`
      SELECT id FROM issues WHERE reporter_id = ${user.id} AND client_request_id = ${input.clientRequestId}`;
    return row?.id;
  };
  const replay = await existing();
  if (replay) return getIssue(replay, user);

  const district = await districtAt(input.lat, input.lng);
  if (!district) throw badRequest("That location is outside the area we cover", [{ field: "location", message: "Outside service area" }]);

  const { key } = await savePhoto(photo);
  const due = new Date(Date.now() + slaHours(input.category, input.severity) * 3_600_000);
  const id = await sql.begin(async (tx) => {
    const [row] = await tx<{ id: string }[]>`
      INSERT INTO issues (title, description, category, severity, location, district_id, photo_key, reporter_id, due_at, client_request_id)
      VALUES (${input.title}, ${input.description}, ${input.category}, ${input.severity}, ${point(input.lat, input.lng)},
              ${district.id}, ${key}, ${user.id}, ${due}, ${input.clientRequestId})
      ON CONFLICT (reporter_id, client_request_id) DO NOTHING RETURNING id`;
    if (row) await tx`INSERT INTO issue_events (issue_id, actor_id, type, to_status) VALUES (${row.id}, ${user.id}, 'created', 'reported')`;
    return row?.id;
  });
  if (!id) {
    // Two identical submits raced and the other one won.
    await deletePhoto(key);
    return getIssue((await existing())!, user);
  }
  await refreshPriority([id]);
  await enqueueEnrich(id);
  publish({ id, type: "created" });
  return getIssue(id, user);
}

export async function listIssues(f: z.output<typeof listIssuesSchema>, user?: SessionUser) {
  if (f.mine && !user) throw forbidden("Sign in to see your reports");
  const ranked = f.q ? await searchRanking(f.q) : null;
  const where = sql`
    i.duplicate_of IS NULL
    ${f.status === "open" ? sql`AND i.status IN ${OPEN}` : f.status ? sql`AND i.status = ${f.status}` : sql``}
    ${f.category ? sql`AND i.category = ${f.category}` : sql``}
    ${f.districtId ? sql`AND i.district_id = ${f.districtId}` : sql``}
    ${f.overdue ? sql`AND i.status IN ${OPEN} AND i.due_at < now()` : sql``}
    ${f.mine ? sql`AND i.reporter_id = ${user!.id}` : sql``}
    ${ranked ? sql`AND i.id = ANY(${ranked}::uuid[])` : sql``}`;
  const order = ranked
    ? sql`array_position(${ranked}::uuid[], i.id)`
    : { priority: sql`i.priority DESC, i.id`, newest: sql`i.created_at DESC, i.id`, supported: sql`i.supporters DESC, i.id` }[f.sort];
  const [rows, [count]] = await Promise.all([
    sql<IssueRow[]>`
      SELECT ${issueColumns} FROM issues i JOIN districts d ON d.id = i.district_id
      WHERE ${where} ORDER BY ${order} LIMIT ${f.pageSize} OFFSET ${(f.page - 1) * f.pageSize}`,
    sql<{ total: number }[]>`SELECT count(*)::int AS total FROM issues i WHERE ${where}`,
  ]);
  return { items: rows.map(toSummary), total: count!.total, page: f.page, pageSize: f.pageSize };
}

/**
 * Hybrid search: keyword matches on the text and CLIP matches on the photo,
 * joined by reciprocal rank fusion, which needs no score calibration between the
 * two. If the model service is down, search quietly becomes keyword-only.
 */
async function searchRanking(q: string): Promise<string[]> {
  const embedding = await ml.embedText(`a photo of ${q}`).catch((err) => {
    log.warn({ err }, "semantic search unavailable");
    return null;
  });
  const rows = await sql<{ id: string }[]>`
    WITH keyword AS (
      SELECT id, row_number() OVER (ORDER BY ts_rank(search, websearch_to_tsquery('english', ${q})) DESC) AS r
      FROM issues WHERE search @@ websearch_to_tsquery('english', ${q}) LIMIT 60
    ), visual AS (
      ${
        embedding
          ? sql`SELECT id, row_number() OVER () AS r FROM (
              SELECT id FROM issues WHERE embedding IS NOT NULL ORDER BY embedding <=> ${toVector(embedding)}::vector LIMIT 20) v`
          : sql`SELECT NULL::uuid AS id, NULL::bigint AS r WHERE false`
      }
    )
    SELECT id FROM (SELECT * FROM keyword UNION ALL SELECT * FROM visual) m
    GROUP BY id ORDER BY sum(1.0 / (60 + r)) DESC`;
  return rows.map((r) => r.id);
}

export async function mapPoints() {
  return sql`
    SELECT i.id, i.title, i.category, i.status, i.priority,
           ST_Y(i.location::geometry) AS lat, ST_X(i.location::geometry) AS lng
    FROM issues i
    WHERE i.duplicate_of IS NULL AND i.status <> 'rejected' AND (i.status <> 'resolved' OR i.resolved_at > now() - interval '30 days')
    ORDER BY i.priority DESC LIMIT 5000`;
}

export async function findSimilar(at: { lat: number; lng: number; embedding: number[]; excludeId?: string }): Promise<SimilarIssue[]> {
  const v = toVector(at.embedding);
  const rows = await sql<(IssueRow & { distanceM: number; similarity: number })[]>`
    SELECT ${issueColumns},
           ST_Distance(i.location, ${point(at.lat, at.lng)}) AS distance_m,
           1 - (i.embedding <=> ${v}::vector) AS similarity
    FROM issues i JOIN districts d ON d.id = i.district_id
    WHERE ST_DWithin(i.location, ${point(at.lat, at.lng)}, ${DUPLICATE_RADIUS_M})
      AND i.status IN ${OPEN} AND i.duplicate_of IS NULL AND i.embedding IS NOT NULL
      ${at.excludeId ? sql`AND i.id <> ${at.excludeId}` : sql``}
      AND 1 - (i.embedding <=> ${v}::vector) >= ${DUPLICATE_SIMILARITY}
    ORDER BY similarity DESC LIMIT 3`;
  return rows.map(toSummary);
}

export async function similarTo(id: string) {
  const [row] = await sql<{ lat: number; lng: number; embedding: string | null }[]>`
    SELECT ST_Y(location::geometry) AS lat, ST_X(location::geometry) AS lng, embedding::text FROM issues WHERE id = ${id}`;
  if (!row) throw notFound();
  return row.embedding ? findSimilar({ ...row, embedding: JSON.parse(row.embedding), excludeId: id }) : [];
}

type DetailRow = IssueRow &
  Pick<IssueDetail, "description" | "version" | "aiStatus" | "aiCategory" | "aiConfidence" | "hasOpenClaim" | "supportedByMe"> & {
    reporterId: string;
    reporterName: string;
    reporterEmail: string;
    duplicateId: string | null;
    duplicateRef: string | null;
    nearbyOpen: number;
  };

const nearbyOpen = sql`(
  SELECT count(*)::int FROM issues n
  WHERE n.id <> i.id AND n.status IN ${OPEN} AND n.duplicate_of IS NULL AND ST_DWithin(n.location, i.location, 300))`;

const breakdown = (r: { severity: Severity; category: Category; supporters: number; nearbyOpen: number; createdAt: string | Date }) =>
  priorityScore({
    ...r,
    ageHours: (Date.now() - new Date(r.createdAt).getTime()) / 3_600_000,
    slaHours: slaHours(r.category, r.severity),
  });

const publicName = (fullName: string) => fullName.split(" ")[0]!;

export async function getIssue(id: string, user?: SessionUser): Promise<IssueDetail> {
  const viewer = user?.id ?? null;
  const [[row], events, comments] = await Promise.all([
    sql<DetailRow[]>`
      SELECT ${issueColumns}, i.description, i.version, i.ai_status, i.ai_category, i.ai_confidence,
             u.id AS reporter_id, u.full_name AS reporter_name, u.email AS reporter_email,
             dup.id AS duplicate_id, dup.ref AS duplicate_ref, ${nearbyOpen} AS nearby_open,
             EXISTS (SELECT 1 FROM claims c WHERE c.issue_id = i.id AND c.status = 'submitted') AS has_open_claim,
             EXISTS (SELECT 1 FROM supports s WHERE s.issue_id = i.id AND s.user_id = ${viewer}) AS supported_by_me
      FROM issues i JOIN districts d ON d.id = i.district_id JOIN users u ON u.id = i.reporter_id
      LEFT JOIN issues dup ON dup.id = i.duplicate_of
      WHERE i.id = ${id}`,
    sql<(IssueEvent & { actorRole: string | null })[]>`
      SELECT e.id, e.type, e.from_status, e.to_status, e.note, u.full_name AS actor, u.role AS actor_role, e.created_at
      FROM issue_events e LEFT JOIN users u ON u.id = e.actor_id WHERE e.issue_id = ${id} ORDER BY e.id`,
    sql<(IssueComment & { role: string })[]>`
      SELECT c.id, u.full_name AS author, u.role <> 'citizen' AS is_staff, c.body, c.created_at
      FROM comments c JOIN users u ON u.id = c.author_id WHERE c.issue_id = ${id} ORDER BY c.created_at`,
  ]);
  if (!row) throw notFound("That report does not exist");
  const isMine = row.reporterId === viewer;
  const seesContact = user?.role === "superadmin" || (user?.role === "admin" && user.districtId === row.districtId);
  const { reporterId: _r, reporterName, reporterEmail, duplicateId, duplicateRef, nearbyOpen: density, ...rest } = toSummary(row);
  return {
    ...rest,
    reporter: seesContact || isMine ? reporterName : publicName(reporterName),
    reporterEmail: seesContact ? reporterEmail : null,
    isMine,
    duplicateOf: duplicateId ? { id: duplicateId, ref: duplicateRef! } : null,
    priorityBreakdown: breakdown({ ...row, nearbyOpen: density }),
    events: events.map(({ actorRole, ...e }) => ({
      ...e,
      actor: e.actor && (actorRole === "citizen" ? publicName(e.actor) : "City staff"),
    })),
    comments: comments.map((c) => ({ ...c, author: c.isStaff ? "City staff" : publicName(c.author) })),
  };
}

/** Recomputes stored priority, which drives queue order. Runs on change and on a schedule, as age moves it. */
export async function refreshPriority(ids?: string[]) {
  const rows = await sql<{ id: string; severity: Severity; category: Category; supporters: number; createdAt: Date; nearbyOpen: number }[]>`
    SELECT i.id, i.severity, i.category, i.supporters, i.created_at, ${nearbyOpen} AS nearby_open
    FROM issues i WHERE ${ids ? sql`i.id = ANY(${ids}::uuid[])` : sql`i.status IN ${OPEN}`}`;
  if (rows.length === 0) return;
  await sql`
    UPDATE issues SET priority = p.score
    FROM unnest(${rows.map((r) => r.id)}::uuid[], ${rows.map((r) => breakdown(r).total)}::real[]) AS p(id, score)
    WHERE issues.id = p.id AND issues.priority <> p.score`;
}

export async function transition(tx: Sql, id: string, to: Status, actorId: string, note?: string) {
  const [before] = await tx<{ status: Status; reporterId: string; ref: string }[]>`
    SELECT status, reporter_id, ref FROM issues WHERE id = ${id} FOR UPDATE`;
  if (!before) throw notFound();
  if (!canTransition(before.status, to)) throw conflict(`A ${before.status.replace("_", " ")} report cannot become ${to.replace("_", " ")}`);
  await tx`
    UPDATE issues SET status = ${to}, version = version + 1, resolved_at = ${to === "resolved" ? sql`now()` : null} WHERE id = ${id}`;
  await tx`
    INSERT INTO issue_events (issue_id, actor_id, type, from_status, to_status, note)
    VALUES (${id}, ${actorId}, 'status', ${before.status}, ${to}, ${note ?? null})`;
  if (before.reporterId !== actorId) await notify(tx, before.reporterId, id, `${before.ref} is now ${to.replace("_", " ")}`);
}

const head = async (tx: Sql, id: string) => {
  const [row] = await tx<{ districtId: number; version: number; status: Status; reporterId: string; photoKey: string; ref: string; duplicateOf: string | null }[]>`
    SELECT district_id, version, status, reporter_id, photo_key, ref, duplicate_of FROM issues WHERE id = ${id} FOR UPDATE`;
  if (!row) throw notFound("That report does not exist");
  return row;
};

export async function updateStatus(user: SessionUser, id: string, input: { status: Status; note?: string; version: number }) {
  await sql.begin(async (tx) => {
    const issue = await head(tx, id);
    assertScope(user, issue.districtId);
    if (issue.version !== input.version) throw conflict("Someone else updated this report. Reload to see the latest.");
    await transition(tx, id, input.status, user.id, input.note);
  });
  publish({ id, type: "status" });
  return getIssue(id, user);
}

/** Folds one report into another. Its supporters move across, each person counted once. */
export async function merge(user: SessionUser, id: string, targetId: string) {
  if (id === targetId) throw badRequest("A report cannot be merged into itself");
  await sql.begin(async (tx) => {
    // Always lock in id order, so two opposite merges cannot deadlock.
    const locked = new Map<string, Awaited<ReturnType<typeof head>>>();
    for (const key of [id, targetId].sort()) locked.set(key, await head(tx, key));
    const [source, target] = [locked.get(id)!, locked.get(targetId)!];
    assertScope(user, source.districtId);
    assertScope(user, target.districtId);
    if (source.duplicateOf || target.duplicateOf) throw conflict("One of these reports has already been merged");
    if (!isOpen(source.status) || !isOpen(target.status)) throw conflict("Only open reports can be merged");
    await tx`UPDATE issues SET duplicate_of = ${targetId}, version = version + 1 WHERE id = ${id}`;
    await tx`UPDATE issues SET duplicate_of = ${targetId} WHERE duplicate_of = ${id}`;
    await tx`
      INSERT INTO supports (issue_id, user_id)
      SELECT ${targetId}::uuid, u FROM (
        SELECT user_id AS u FROM supports WHERE issue_id = ${id} UNION SELECT ${source.reporterId}::uuid
      ) s WHERE u <> ${target.reporterId} ON CONFLICT DO NOTHING`;
    await syncSupporters(tx, targetId);
    await tx`INSERT INTO issue_events (issue_id, actor_id, type, note) VALUES (${id}, ${user.id}, 'merged', ${`Merged into ${target.ref}`})`;
    await tx`INSERT INTO issue_events (issue_id, actor_id, type, note) VALUES (${targetId}, ${user.id}, 'merged', ${`${source.ref} merged into this report`})`;
    await notify(tx, source.reporterId, targetId, `${source.ref} was merged into ${target.ref}. Follow progress there.`);
  });
  await refreshPriority([targetId]);
  publish({ id: targetId, type: "merged" });
  return getIssue(targetId, user);
}

const syncSupporters = (tx: Sql, id: string) =>
  tx`UPDATE issues SET supporters = (SELECT count(*) FROM supports WHERE issue_id = ${id}) WHERE id = ${id}`;

export async function setSupport(user: SessionUser, id: string, on: boolean) {
  await sql.begin(async (tx) => {
    const issue = await head(tx, id);
    if (issue.reporterId === user.id) throw conflict("You reported this, so you already count");
    if (!isOpen(issue.status)) throw conflict("This report is closed");
    if (on) await tx`INSERT INTO supports (issue_id, user_id) VALUES (${id}, ${user.id}) ON CONFLICT DO NOTHING`;
    else await tx`DELETE FROM supports WHERE issue_id = ${id} AND user_id = ${user.id}`;
    await syncSupporters(tx, id);
  });
  await refreshPriority([id]);
  publish({ id, type: "support" });
  return getIssue(id, user);
}

export async function addComment(user: SessionUser, id: string, body: string) {
  await sql.begin(async (tx) => {
    const issue = await head(tx, id);
    await tx`INSERT INTO comments (issue_id, author_id, body) VALUES (${id}, ${user.id}, ${body})`;
    if (issue.reporterId !== user.id) await notify(tx, issue.reporterId, id, `New comment on ${issue.ref}`);
  });
  publish({ id, type: "comment" });
  return getIssue(id, user);
}

export async function deleteIssue(user: SessionUser, id: string) {
  const key = await sql.begin(async (tx) => {
    const issue = await head(tx, id);
    if (issue.reporterId !== user.id) throw forbidden("Only the person who reported this can withdraw it");
    if (issue.status !== "reported") throw conflict("The city has already acted on this report, so it can no longer be withdrawn");
    await tx`DELETE FROM issues WHERE id = ${id}`;
    return issue.photoKey;
  });
  await deletePhoto(key);
  publish({ id, type: "deleted" });
}
