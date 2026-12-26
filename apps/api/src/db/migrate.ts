import { readFile, readdir } from "node:fs/promises";
import path from "node:path";
import { sql } from "../lib/db.ts";
import { log } from "../lib/log.ts";

/** Applies each .sql file once, in order. The advisory lock makes concurrent deploys safe. */
export async function migrate(dir = process.env.MIGRATIONS_DIR ?? path.join(import.meta.dirname, "migrations")) {
  await sql.begin(async (tx) => {
    await tx`SELECT pg_advisory_xact_lock(727001)`;
    await tx`CREATE TABLE IF NOT EXISTS migrations (name text PRIMARY KEY, applied_at timestamptz DEFAULT now())`;
    const applied = new Set((await tx<{ name: string }[]>`SELECT name FROM migrations`).map((r) => r.name));
    for (const name of (await readdir(dir)).filter((f) => f.endsWith(".sql")).sort()) {
      if (applied.has(name)) continue;
      await tx.unsafe(await readFile(path.join(dir, name), "utf8"));
      await tx`INSERT INTO migrations (name) VALUES (${name})`;
      log.info({ name }, "migration applied");
    }
  });
}
