import { closeConnections } from "./app.ts";
import { config } from "./config.ts";
import { migrate } from "./db/migrate.ts";
import { seedDemo, seedDistricts } from "./db/seed.ts";

/** One-shot container: bring the schema up to date, then load demo data if asked to. */
await migrate();
await seedDistricts();
if (config.DEMO_MODE) await seedDemo();
await closeConnections();
