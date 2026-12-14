/**
 * Seed the demo database: ensure the schema, reset the demo tables, then
 * record the demo spills — SPL-0001 (the bundled simulated test, unchanged)
 * and SPL-0002…0005 from NOSDRA records (see lib/demo/spills.ts).
 *
 *   DATABASE_URL=... tsx scripts/seed-demo.ts
 */
import { existsSync } from "node:fs";
import path from "node:path";
import { seedDemoSpills } from "../lib/demo/seed";
import { ensureSchema, withClient } from "../lib/server/db";

const envFile = path.join(path.resolve(import.meta.dirname, ".."), ".env.local");
if (existsSync(envFile)) process.loadEnvFile(envFile);

async function resetDemoData() {
  await withClient(async (client) => {
    await client.query(
      "TRUNCATE spills, evidence, audit_log, contacts, written_reports, report_templates, field_entries RESTART IDENTITY",
    );
  });
}

async function main() {
  await ensureSchema();
  await resetDemoData();
  for (const line of await seedDemoSpills()) console.log(line);
}

main().catch((e) => {
  console.error("seed failed:", e instanceof Error ? e.message : e);
  process.exit(1);
});
