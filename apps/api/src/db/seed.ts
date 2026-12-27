import { readFile, readdir } from "node:fs/promises";
import path from "node:path";
import { slaHours, type Category, type Severity, type Status } from "@fixmyjilla/shared";
import { hashPassword } from "../lib/auth.ts";
import { sql } from "../lib/db.ts";
import { log } from "../lib/log.ts";
import { savePhoto } from "../lib/photos.ts";
import { point } from "../modules/issues.sql.ts";
import { refreshPriority } from "../modules/issues.service.ts";
import { demoAccounts } from "./demo.ts";

/** Approximate centres of Chennai zones. Reports are assigned to the nearest one. */
const DISTRICTS: [string, number, number][] = [
  ["Adyar", 13.0063, 80.2574],
  ["Ambattur", 13.1143, 80.1548],
  ["Anna Nagar", 13.085, 80.2101],
  ["Kodambakkam", 13.0521, 80.2255],
  ["Perungudi", 12.9654, 80.2461],
  ["Royapuram", 13.1137, 80.2954],
  ["Teynampet", 13.0405, 80.2503],
  ["Velachery", 12.9815, 80.218],
];

export async function seedDistricts() {
  for (const [name, lat, lng] of DISTRICTS) {
    await sql`INSERT INTO districts (name, center) VALUES (${name}, ${point(lat, lng)}) ON CONFLICT (name) DO NOTHING`;
  }
}

const COPY: Record<string, [string, string][]> = {
  pothole: [
    ["Deep pothole in the left lane", "Two-wheelers swerve into traffic to avoid it. It fills with water after rain and cannot be seen."],
    ["Pothole outside the school gate", "It has grown since the last rain. Children step around it into the road every morning."],
    ["Row of potholes near the bus stop", "Four or five in a line. Buses brake hard here and passengers have to stand in the road."],
  ],
  road_damage: [
    ["Road surface broken after pipe work", "The trench was filled with loose gravel and never resurfaced. The edge is sharp enough to burst a tyre."],
    ["Large cracks across the junction", "The surface is breaking up across the full width of the junction."],
  ],
  road_sign: [
    ["Stop sign bent and unreadable", "Drivers coming from the side street do not stop. There were two near misses this week."],
    ["Direction sign knocked over", "The sign is lying on the footpath and blocks wheelchairs and prams."],
  ],
  garbage: [
    ["Garbage piled beside the market", "It has not been collected for over a week. Stray dogs have torn the bags open."],
    ["Waste dumped on the footpath", "People have to walk on the road to get past. The smell reaches the clinic next door."],
    ["Overflowing bin at the corner", "The bin is full and rubbish is spreading across the street."],
  ],
  vandalism: [
    ["Graffiti on the community hall", "The front wall was painted over last week and has been sprayed again."],
    ["Bus shelter wall defaced", "The route map can no longer be read."],
  ],
};
const PEOPLE = ["Asha Raman", "Karthik Subramanian", "Meera Nair", "Imran Sheikh", "Divya Lakshmi", "Joseph Mathew", "Priya Venkat", "Arun Prakash", "Fathima Begum", "Suresh Babu"];

/** Small seeded generator, so every install shows the same demo city. */
function random(seed: number) {
  return () => {
    seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 2 ** 32;
  };
}

export async function seedDemo() {
  const [any] = await sql`SELECT 1 FROM users LIMIT 1`;
  if (any) return;
  const dir = process.env.SEED_DIR ?? path.join(import.meta.dirname, "../../seed");
  const photos = new Map<Category, Buffer[]>();
  for (const file of (await readdir(dir)).filter((f) => /\.(jpg|webp)$/.test(f)).sort()) {
    const category = file.replace(/-\d+\.\w+$/, "") as Category;
    photos.set(category, [...(photos.get(category) ?? []), await readFile(path.join(dir, file))]);
  }
  const rnd = random(7);
  const pick = <T>(xs: readonly T[]) => xs[Math.floor(rnd() * xs.length)]!;
  const passwordHash = await hashPassword(demoAccounts[0]!.password);
  const districts = await sql<{ id: number; name: string }[]>`SELECT id, name FROM districts`;
  const adyar = districts.find((d) => d.name === "Adyar")!.id;

  const addUser = async (email: string, name: string, extra: { role?: string; district?: number; volunteer?: string; points?: number } = {}) => {
    const [u] = await sql<{ id: string }[]>`
      INSERT INTO users (email, password_hash, full_name, role, district_id, volunteer_status, points)
      VALUES (${email}, ${passwordHash}, ${name}, ${extra.role ?? "citizen"}, ${extra.district ?? null}, ${extra.volunteer ?? "none"}, ${extra.points ?? 0})
      RETURNING id`;
    return u!.id;
  };
  const demo = await addUser(demoAccounts[0]!.email, "Nila Kumar");
  await addUser(demoAccounts[1]!.email, "Ravi Shankar", { district: adyar, volunteer: "approved", points: 40 });
  const admin = await addUser(demoAccounts[2]!.email, "Lakshmi Iyer", { role: "admin", district: adyar });
  await addUser(demoAccounts[3]!.email, "Anand Krishnan", { role: "superadmin" });
  const citizens = [demo];
  for (const [i, name] of PEOPLE.entries()) {
    const volunteer = i < 3 ? "approved" : i < 5 ? "pending" : "none";
    const district = i < 5 ? (i % 2 ? adyar : pick(districts).id) : undefined;
    citizens.push(await addUser(`resident${i + 1}@demo.fixmyjilla.test`, name, { volunteer, district, points: i < 3 ? 70 - i * 20 : 0 }));
  }

  const HOUR = 3_600_000;
  const categories = Object.keys(COPY) as Category[];
  const ids: string[] = [];
  for (let n = 0; n < 150; n++) {
    // Weighted so some districts have enough history for a scorecard and others do not.
    const [name, clat, clng] = DISTRICTS[Math.floor(rnd() ** 1.7 * DISTRICTS.length)]!;
    const district = districts.find((d) => d.name === name)!.id;
    const category = n % 3 === 0 ? "garbage" : pick(categories);
    const severity: Severity = pick(["low", "medium", "medium", "high"]);
    const clustered = category === "garbage" && rnd() < 0.6;
    const spread = clustered ? 0.0035 : 0.022;
    const [lat, lng] = [clat + (rnd() - 0.5) * spread + (clustered ? 0.004 : 0), Math.min(clng + (rnd() - 0.5) * spread, 80.268)];
    const ageH = 3 + rnd() ** 1.5 * 24 * 45;
    const created = new Date(Date.now() - ageH * HOUR);
    const target = slaHours(category, severity);
    const fixH = target * (0.2 + rnd() * 1.1);
    const status: Status = fixH < ageH && rnd() < 0.85 ? "resolved" : pick(["reported", "reported", "acknowledged", "in_progress"]);
    const [title, description] = pick(COPY[category]!);
    const { key } = await savePhoto(pick(photos.get(category)!));
    const reporter = pick(citizens);
    const [row] = await sql<{ id: string }[]>`
      INSERT INTO issues (title, description, category, severity, status, location, district_id, photo_key, reporter_id, created_at, due_at, resolved_at, client_request_id)
      VALUES (${title}, ${description}, ${category}, ${severity}, ${status}, ${point(lat, lng)}, ${district}, ${key}, ${reporter}, ${created},
              ${new Date(+created + target * HOUR)}, ${status === "resolved" ? new Date(+created + fixH * HOUR) : null}, gen_random_uuid())
      RETURNING id`;
    const id = row!.id;
    ids.push(id);
    await sql`INSERT INTO issue_events (issue_id, actor_id, type, to_status, created_at) VALUES (${id}, ${reporter}, 'created', 'reported', ${created})`;
    if (status !== "reported") {
      const when = new Date(+created + Math.min(fixH, ageH) * 0.9 * HOUR);
      await sql`INSERT INTO issue_events (issue_id, actor_id, type, from_status, to_status, created_at) VALUES (${id}, ${admin}, 'status', 'reported', ${status}, ${when})`;
    }
    const backers = citizens.filter((c) => c !== reporter && rnd() < rnd() * 0.75);
    for (const c of backers) await sql`INSERT INTO supports (issue_id, user_id) VALUES (${id}, ${c})`;
    await sql`UPDATE issues SET supporters = ${backers.length} WHERE id = ${id}`;
  }
  await refreshPriority(ids);
  log.info({ issues: ids.length }, "demo data loaded");
}
