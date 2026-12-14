/** SPL-0001's test answer key: hidden from the analyser, revealed only after, never hashed. */
import { Pool, type PoolClient } from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { initSchema } from "../../lib/server/db";
import { seedDemoSpills } from "../../lib/demo/seed";
import { answerKey, ANSWER_KEY_LABEL } from "../../lib/server/answerKey";
import { analyze, blindScenario } from "../../lib/engine/report";
import { readingsCsv, scenario } from "../../lib/engine/load";
import { spillHashes } from "../../lib/server/hashes";

const DATABASE_URL = process.env.DATABASE_URL ?? "postgres://postgres:postgres@localhost:5435/feasibility3d_test";
process.env.DATABASE_URL = DATABASE_URL;
const pool = new Pool({ connectionString: DATABASE_URL, max: 4 });
let client: PoolClient;

beforeAll(async () => {
  await initSchema();
  client = await pool.connect();
  await client.query("TRUNCATE audit_log, field_entries, spills RESTART IDENTITY");
  await seedDemoSpills();
});
afterAll(async () => {
  client.release();
  await pool.end();
});

describe("test answer key", () => {
  it("the analyser never receives the truth", () => {
    const blind = blindScenario(scenario) as unknown as Record<string, Record<string, unknown>>;
    expect(blind.ground_truth).toBeUndefined();
    expect(blind.leak).toBeUndefined();
    expect(blind.timeline.leak_start).toBeUndefined();
    // Blind or not, the analysis (and its hash) is the same: the engine never used the truth.
    expect(analyze(readingsCsv, blindScenario(scenario)).report.report_hash).toBe(
      "sha256:39448a21bb2e1eb898bc8b70d8683dffb23d6fbd18b4d2faf77906a469f7a92e",
    );
  });

  it("SPL-0001: true vs estimated location, volume, hole and timing", async () => {
    const k = await answerKey(client, "SPL-0001");
    expect(k?.label).toBe(ANSWER_KEY_LABEL);
    expect(k?.location).toMatchObject({ true_m: 13400, estimated_m: 13390.2 });
    expect(k?.location.difference_m).toBe(10);
    expect(k?.volume.true_m3).toBe(4580.4);
    expect(k?.volume.estimated_m3).toBe(4591.6);
    expect(k?.volume.difference_pct).toBeCloseTo(0.24, 2);
    expect(k?.hole.true_mm).toBe(25);
    expect(k?.timing.true_start).toBe("2026-11-03T14:00:00Z");
    expect(k?.timing.detection_delay_min).toBe(5);
  });

  it("only simulated tests have one", async () => {
    for (const id of ["SPL-0002", "SPL-0003", "SPL-0004", "SPL-0005", "SPL-9999"]) expect(await answerKey(client, id), id).toBeNull();
  });

  it("is not part of the hashes", async () => {
    expect(await spillHashes(client, "SPL-0001")).toEqual({
      analysis_hash: "sha256:39448a21bb2e1eb898bc8b70d8683dffb23d6fbd18b4d2faf77906a469f7a92e", report_hash: null, field_entries: 0,
    });
  });
});
