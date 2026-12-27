import { Router } from "express";
import {
  createStaffSchema,
  idParam,
  volunteerListSchema,
  volunteerReviewSchema,
  type Category,
  type Hotspot,
  type Person,
  type SessionUser,
  type Stats,
} from "@fixmyjilla/shared";
import { hashPassword } from "../lib/auth.ts";
import { sql } from "../lib/db.ts";
import { AppError, conflict, notFound } from "../lib/errors.ts";
import { ml } from "../lib/ml.ts";
import { route } from "../lib/route.ts";
import { OPEN } from "./issues.sql.ts";

export const adminRoutes = Router();
const tag = "Admin";
const scope = (user: SessionUser) => (user.role === "admin" ? sql`AND i.district_id = ${user.districtId}` : sql``);

route(adminRoutes, { method: "get", path: "/admin/stats", tag, access: "admin", summary: "Dashboard figures" }, async ({ user }): Promise<Stats> => {
  const mine = sql`i.duplicate_of IS NULL ${scope(user)}`;
  const [[totals], byStatus, byCategory, daily] = await Promise.all([
    sql<Pick<Stats, "open" | "overdue" | "resolved30d" | "medianResolutionHours" | "slaHitRate">[]>`
      SELECT count(*) FILTER (WHERE i.status IN ${OPEN})::int AS open,
        count(*) FILTER (WHERE i.status IN ${OPEN} AND i.due_at < now())::int AS overdue,
        count(*) FILTER (WHERE i.resolved_at > now() - interval '30 days')::int AS "resolved30d",
        percentile_cont(0.5) WITHIN GROUP (ORDER BY extract(epoch FROM i.resolved_at - i.created_at) / 3600)
          FILTER (WHERE i.status = 'resolved') AS median_resolution_hours,
        avg((i.resolved_at <= i.due_at)::int) FILTER (WHERE i.status = 'resolved')::float AS sla_hit_rate
      FROM issues i WHERE ${mine}`,
    sql<Stats["byStatus"]>`SELECT i.status, count(*)::int AS count FROM issues i WHERE ${mine} GROUP BY 1`,
    sql<Stats["byCategory"]>`
      SELECT i.category, count(*) FILTER (WHERE i.status IN ${OPEN})::int AS open, count(*) FILTER (WHERE i.status = 'resolved')::int AS resolved
      FROM issues i WHERE ${mine} GROUP BY 1 ORDER BY 2 DESC`,
    sql<Stats["daily"]>`
      SELECT to_char(day, 'YYYY-MM-DD') AS day,
        (SELECT count(*)::int FROM issues i WHERE ${mine} AND i.created_at >= day AND i.created_at < day + interval '1 day') AS reported,
        (SELECT count(*)::int FROM issues i WHERE ${mine} AND i.resolved_at >= day AND i.resolved_at < day + interval '1 day') AS resolved
      FROM generate_series(date_trunc('day', now()) - interval '29 days', date_trunc('day', now()), interval '1 day') AS day ORDER BY day`,
  ]);
  return { ...totals!, byStatus: [...byStatus], byCategory: [...byCategory], daily: [...daily] };
});

route(adminRoutes, { method: "get", path: "/admin/hotspots", tag, access: "admin", summary: "Clusters of open reports (DBSCAN)" }, async ({ user }): Promise<Hotspot[]> => {
  const points = await sql<{ lat: number; lng: number; category: Category }[]>`
    SELECT ST_Y(i.location::geometry) AS lat, ST_X(i.location::geometry) AS lng, i.category
    FROM issues i WHERE i.status IN ${OPEN} AND i.duplicate_of IS NULL ${scope(user)} LIMIT 5000`;
  if (points.length === 0) return [];
  const { labels } = await ml.hotspots(points.map(({ lat, lng }) => ({ lat, lng }))).catch(() => {
    throw new AppError(503, "model_unavailable", "Hotspots are unavailable because the model service is not responding");
  });
  const groups = new Map<number, typeof points[number][]>();
  points.forEach((p, i) => {
    const label = labels[i]!;
    if (label >= 0) groups.set(label, [...(groups.get(label) ?? []), p]);
  });
  return [...groups].map(([id, members]) => {
    const mean = (f: (p: (typeof members)[number]) => number) => members.reduce((s, p) => s + f(p), 0) / members.length;
    const [lat, lng] = [mean((p) => p.lat), mean((p) => p.lng)];
    const counts = new Map<Category, number>();
    for (const m of members) counts.set(m.category, (counts.get(m.category) ?? 0) + 1);
    const metres = (p: { lat: number; lng: number }) => Math.hypot(p.lat - lat, (p.lng - lng) * Math.cos((lat * Math.PI) / 180)) * 111_320;
    return {
      id, lat, lng, count: members.length,
      radiusM: Math.max(80, Math.round(Math.max(...members.map(metres)))),
      topCategory: [...counts].sort((a, b) => b[1] - a[1])[0]![0],
    };
  }).sort((a, b) => b.count - a.count);
});

/** Quotes every cell and defuses values a spreadsheet would run as a formula. */
export const csvCell = (value: unknown) => {
  const text = value instanceof Date ? value.toISOString() : String(value ?? "");
  return `"${(typeof value === "string" && /^[=+\-@\t\r]/.test(text) ? `'${text}` : text).replaceAll('"', '""')}"`;
};

route(adminRoutes, { method: "get", path: "/admin/export.csv", tag, access: "admin", summary: "Download reports as CSV" }, async ({ user, res }) => {
  const rows = sql<Record<string, unknown>[]>`
    SELECT i.ref, i.title, i.category, i.severity, i.status, d.name AS district, i.supporters, i.priority,
      ST_Y(i.location::geometry) AS lat, ST_X(i.location::geometry) AS lng, i.created_at, i.due_at, i.resolved_at
    FROM issues i JOIN districts d ON d.id = i.district_id WHERE i.duplicate_of IS NULL ${scope(user)} ORDER BY i.created_at DESC`.cursor(500);
  res.setHeader("content-type", "text/csv; charset=utf-8");
  res.setHeader("content-disposition", 'attachment; filename="fixmyjilla-reports.csv"');
  res.write("ref,title,category,severity,status,district,supporters,priority,lat,lng,created_at,due_at,resolved_at\n");
  for await (const batch of rows) res.write(batch.map((r) => Object.values(r).map(csvCell).join(",")).join("\n") + "\n");
  res.end();
});

const personColumns = sql`u.id, u.full_name, u.email, u.role, d.name AS district_name, u.points, u.volunteer_status, u.created_at`;

route(adminRoutes, { method: "get", path: "/admin/volunteers", tag, access: "admin", summary: "Volunteers by status", query: volunteerListSchema }, ({ user, query }) =>
  sql<Person[]>`
    SELECT ${personColumns} FROM users u LEFT JOIN districts d ON d.id = u.district_id
    WHERE u.volunteer_status = ${query.status} AND u.role = 'citizen' ${user.role === "admin" ? sql`AND u.district_id = ${user.districtId}` : sql``}
    ORDER BY u.points DESC, u.created_at LIMIT 200`,
);
route(
  adminRoutes,
  { method: "patch", path: "/admin/volunteers/:id", tag, access: "admin", summary: "Approve, reject or remove a volunteer", params: idParam, body: volunteerReviewSchema },
  async ({ user, params, body }) => {
    const done = await sql`
      UPDATE users SET volunteer_status = ${body.status} WHERE id = ${params.id} AND role = 'citizen' AND volunteer_status IN ('pending', 'approved')
      ${user.role === "admin" ? sql`AND district_id = ${user.districtId}` : sql``}`;
    if (done.count === 0) throw notFound("No such volunteer in your district");
  },
);

route(adminRoutes, { method: "get", path: "/staff", tag: "Superadmin", access: "superadmin", summary: "District admins" }, () =>
  sql<Person[]>`
    SELECT ${personColumns} FROM users u LEFT JOIN districts d ON d.id = u.district_id
    WHERE u.role = 'admin' AND u.disabled_at IS NULL ORDER BY d.name, u.full_name`,
);
route(adminRoutes, { method: "post", path: "/staff", tag: "Superadmin", access: "superadmin", summary: "Create a district admin", body: createStaffSchema, status: 201 }, async ({ body }) => {
  const [district] = await sql`SELECT 1 FROM districts WHERE id = ${body.districtId}`;
  if (!district) throw notFound("That district does not exist");
  const [row] = await sql<{ id: string }[]>`
    INSERT INTO users (email, password_hash, full_name, role, district_id)
    VALUES (${body.email}, ${await hashPassword(body.password)}, ${body.fullName}, 'admin', ${body.districtId})
    ON CONFLICT (email) DO NOTHING RETURNING id`;
  if (!row) throw conflict("An account with that email already exists");
  return row;
});
route(adminRoutes, { method: "delete", path: "/staff/:id", tag: "Superadmin", access: "superadmin", summary: "Disable a district admin", params: idParam }, async ({ params }) => {
  // Disabled, not deleted: their name must stay on the audit trail.
  const done = await sql`UPDATE users SET disabled_at = now() WHERE id = ${params.id} AND role = 'admin' AND disabled_at IS NULL`;
  if (done.count === 0) throw notFound();
});
