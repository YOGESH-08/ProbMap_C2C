import { rm } from "node:fs/promises";
import postgres from "postgres";

/** A fresh database each run. The name check stops a wrong URL from ever dropping real data. */
export default async function setup() {
  const url = new URL(process.env.TEST_DATABASE_URL ?? "postgres://fixmyjilla:fixmyjilla@localhost:5433/fixmyjilla_test");
  const name = url.pathname.slice(1);
  if (!name.endsWith("_test")) throw new Error(`refusing to recreate database "${name}"`);
  url.pathname = "/postgres";
  const admin = postgres(url.toString(), { onnotice: () => {} });
  await admin.unsafe(`DROP DATABASE IF EXISTS "${name}" WITH (FORCE)`);
  await admin.unsafe(`CREATE DATABASE "${name}"`);
  await admin.end();
  return () => rm("./.test-uploads", { recursive: true, force: true });
}
