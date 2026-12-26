import { Router } from "express";
import {
  CLAIM_POINTS,
  MIN_SCORECARD_SAMPLE,
  claimReviewSchema,
  claimSchema,
  idParam,
  isOpen,
  volunteerRequestSchema,
  type Claim,
  type Leader,
  type Notification,
  type Scorecard,
  type Status,
} from "@fixmyjilla/shared";
import { sql } from "../lib/db.ts";
import { conflict, forbidden, notFound } from "../lib/errors.ts";
import { photoUrl, savePhoto, deletePhoto } from "../lib/photos.ts";
import { enqueueProof, publish } from "../lib/redis.ts";
import { route } from "../lib/route.ts";
import { assertScope, transition } from "./issues.service.ts";
import { OPEN, issueColumns, toSummary, type IssueRow } from "./issues.sql.ts";

export const communityRoutes = Router();

route(communityRoutes, { method: "get", path: "/scorecards", tag: "Community", access: "public", summary: "How each district is doing" }, async () => {
  const rows = await sql<Scorecard[]>`
    SELECT d.id AS district_id, d.name,
      count(*) FILTER (WHERE i.status IN ${OPEN})::int AS open,
      count(*) FILTER (WHERE i.status IN ${OPEN} AND i.due_at < now())::int AS overdue,
      count(*) FILTER (WHERE i.status = 'resolved')::int AS closed,
      avg((i.resolved_at <= i.due_at)::int) FILTER (WHERE i.status = 'resolved')::float AS on_time_rate,
      percentile_cont(0.5) WITHIN GROUP (ORDER BY extract(epoch FROM i.resolved_at - i.created_at) / 3600)
        FILTER (WHERE i.status = 'resolved') AS median_hours
    FROM districts d LEFT JOIN issues i ON i.district_id = d.id AND i.duplicate_of IS NULL
    GROUP BY d.id ORDER BY d.name`;
  // Withhold first, then sort: ranking on the hidden rate would give it away.
  return rows
    .map((r) => (r.closed < MIN_SCORECARD_SAMPLE ? { ...r, onTimeRate: null, medianHours: null } : r))
    .sort((a, b) => (b.onTimeRate ?? -1) - (a.onTimeRate ?? -1));
});

route(communityRoutes, { method: "get", path: "/leaderboard", tag: "Community", access: "public", summary: "Top volunteers" }, () =>
  sql<Leader[]>`
    SELECT u.id, split_part(u.full_name, ' ', 1) AS name, u.points, d.name AS district_name
    FROM users u LEFT JOIN districts d ON d.id = u.district_id
    WHERE u.volunteer_status = 'approved' AND u.disabled_at IS NULL ORDER BY u.points DESC, u.created_at LIMIT 10`,
);

route(
  communityRoutes,
  { method: "post", path: "/volunteer/request", tag: "Volunteers", access: "user", summary: "Ask to volunteer in a district", body: volunteerRequestSchema },
  async ({ user, body }) => {
    if (user.role !== "citizen") throw forbidden("Staff accounts cannot volunteer");
    const updated = await sql`
      UPDATE users SET volunteer_status = 'pending', district_id = ${body.districtId}
      WHERE id = ${user.id} AND volunteer_status IN ('none', 'rejected')
        AND EXISTS (SELECT 1 FROM districts WHERE id = ${body.districtId})`;
    if (updated.count === 0) throw conflict("You have already asked to volunteer, or that district does not exist");
  },
);

route(
  communityRoutes,
  { method: "post", path: "/issues/:id/claims", tag: "Volunteers", access: "user", summary: "Submit proof that you fixed a report", params: idParam, body: claimSchema, photo: true, status: 201 },
  async ({ user, params, body, photo }) => {
    if (user.volunteerStatus !== "approved") throw forbidden("Only approved volunteers can submit a fix");
    const [issue] = await sql<{ status: Status; districtId: number }[]>`SELECT status, district_id FROM issues WHERE id = ${params.id}`;
    if (!issue) throw notFound();
    if (issue.districtId !== user.districtId) throw forbidden("That report is outside your district");
    if (!isOpen(issue.status)) throw conflict("This report is already closed");
    const { key } = await savePhoto(photo);
    const [claim] = await sql<{ id: string }[]>`
      INSERT INTO claims (issue_id, volunteer_id, message, proof_key) VALUES (${params.id}, ${user.id}, ${body.message}, ${key})
      ON CONFLICT (issue_id) WHERE status = 'submitted' DO NOTHING RETURNING id`;
    if (!claim) {
      await deletePhoto(key);
      throw conflict("A fix for this report is already waiting for review");
    }
    await sql`INSERT INTO issue_events (issue_id, actor_id, type, note) VALUES (${params.id}, ${user.id}, 'claim', 'Submitted proof of a fix')`;
    await enqueueProof(claim.id);
    publish({ id: params.id, type: "claim" });
    return { id: claim.id };
  },
);

route(communityRoutes, { method: "get", path: "/admin/claims", tag: "Admin", access: "admin", summary: "Fixes waiting for review" }, async ({ user }): Promise<Claim[]> => {
  const rows = await sql<(IssueRow & { claimId: string; volunteer: string; message: string; proofKey: string; proofReady: boolean; claimedAt: string })[]>`
    SELECT ${issueColumns}, c.id AS claim_id, u.full_name AS volunteer, c.message, c.proof_key, c.proof_ready, c.created_at AS claimed_at
    FROM claims c JOIN issues i ON i.id = c.issue_id JOIN districts d ON d.id = i.district_id JOIN users u ON u.id = c.volunteer_id
    WHERE c.status = 'submitted' ${user.role === "admin" ? sql`AND i.district_id = ${user.districtId}` : sql``}
    ORDER BY c.created_at`;
  return rows.map(({ claimId, volunteer, message, proofKey, proofReady, claimedAt, ...issue }) => ({
    id: claimId,
    issue: toSummary(issue),
    volunteer,
    message,
    proofUrl: photoUrl(proofKey, proofReady),
    status: "submitted",
    createdAt: claimedAt,
  }));
});

route(
  communityRoutes,
  { method: "post", path: "/admin/claims/:id/review", tag: "Admin", access: "admin", summary: "Approve or reject a fix", params: idParam, body: claimReviewSchema },
  async ({ user, params, body }) => {
    const issueId = await sql.begin(async (tx) => {
      const [claim] = await tx<{ issueId: string; volunteerId: string; districtId: number; ref: string }[]>`
        SELECT c.issue_id, c.volunteer_id, i.district_id, i.ref FROM claims c JOIN issues i ON i.id = c.issue_id
        WHERE c.id = ${params.id} AND c.status = 'submitted' FOR UPDATE OF c`;
      if (!claim) throw notFound("That fix is no longer waiting for review");
      assertScope(user, claim.districtId);
      await tx`
        UPDATE claims SET status = ${body.decision}, review_note = ${body.note ?? null}, reviewed_by = ${user.id}, reviewed_at = now()
        WHERE id = ${params.id}`;
      const approved = body.decision === "approved";
      if (approved) {
        await transition(tx, claim.issueId, "resolved", user.id, body.note ?? "Fix by a volunteer confirmed");
        await tx`UPDATE users SET points = points + ${CLAIM_POINTS} WHERE id = ${claim.volunteerId}`;
      }
      const message = approved ? `Your fix for ${claim.ref} was approved. +${CLAIM_POINTS} points` : `Your fix for ${claim.ref} was not accepted${body.note ? `: ${body.note}` : ""}`;
      await tx`INSERT INTO notifications (user_id, issue_id, message) VALUES (${claim.volunteerId}, ${claim.issueId}, ${message})`;
      return claim.issueId;
    });
    publish({ id: issueId, type: "status" });
  },
);

route(communityRoutes, { method: "get", path: "/notifications", tag: "Notifications", access: "user", summary: "Your latest notifications" }, ({ user }) =>
  sql<Notification[]>`
    SELECT id, issue_id, message, read_at, created_at FROM notifications WHERE user_id = ${user.id} ORDER BY id DESC LIMIT 20`,
);
route(communityRoutes, { method: "post", path: "/notifications/read", tag: "Notifications", access: "user", summary: "Mark all as read" }, async ({ user }) => {
  await sql`UPDATE notifications SET read_at = now() WHERE user_id = ${user.id} AND read_at IS NULL`;
});
