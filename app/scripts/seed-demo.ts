/**
 * Seed the demo database: ensure the Postgres schema, then run the bundled
 * deterministic scenario-01 analysis and record it as SPL-0001 (idempotent on
 * report_hash, so re-running never duplicates the spill).
 *
 *   DATABASE_URL=... tsx scripts/seed-demo.ts
 */
import { existsSync } from "node:fs";
import path from "node:path";
import { analyze } from "../lib/engine/report";
import { readingsCsv, scenario } from "../lib/engine/load";
import { ensureSchema, saveAnalysis, withClient } from "../lib/server/db";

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
  const response = analyze(readingsCsv, scenario);
  const spillId = await withClient((client) => saveAnalysis(client, response, "demo-regulator", { readingsCsv, scenario }));
  console.log(spillId ? `seeded ${spillId}` : "no spill detected (unexpected for scenario-01)");
}

main().catch((e) => {
  console.error("seed failed:", e instanceof Error ? e.message : e);
  process.exit(1);
});
