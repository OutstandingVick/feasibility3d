/** Both spill hashes (analysis; report = analysis + field entries) and Verify for each. */
import { Pool, type PoolClient } from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createFieldEntry, deleteFieldEntry, initSchema, saveAnalysis } from "../../lib/server/db";
import { spillHashes, verifySpill } from "../../lib/server/hashes";
import { analyze } from "../../lib/engine/report";
import { readingsCsv, scenario } from "../../lib/engine/load";
import { reportHash } from "../../lib/quantify/reportSection";

const DATABASE_URL = process.env.DATABASE_URL ?? "postgres://postgres:postgres@localhost:5435/feasibility3d_test";
process.env.DATABASE_URL = DATABASE_URL;
const pool = new Pool({ connectionString: DATABASE_URL, max: 4 });
let client: PoolClient;
const ANALYSIS = "sha256:39448a21bb2e1eb898bc8b70d8683dffb23d6fbd18b4d2faf77906a469f7a92e";

beforeAll(async () => {
  await initSchema();
  client = await pool.connect();
  await client.query("TRUNCATE audit_log, field_entries, spills RESTART IDENTITY");
  await saveAnalysis(client, analyze(readingsCsv, scenario), "tester");
});

afterAll(async () => {
  client.release();
  await pool.end();
});

describe("spill hashes", () => {
  it("no field entries: only the analysis hash (SPL-0001 unchanged), and it verifies", async () => {
    expect(await spillHashes(client, "SPL-0001")).toEqual({ analysis_hash: ANALYSIS, report_hash: null, field_entries: 0 });
    expect(await verifySpill(client, "SPL-0001")).toEqual({ analysis: { hash: ANALYSIS, ok: true }, report: null });
  });

  it("with entries: report hash equals what the PDF prints, and both verify", async () => {
    await createFieldEntry(client, "SPL-0001", { id: "hash-sat-0001", kind: "satellite", payload: { area_km2: 0.81 } }, "inspector");
    const h = await spillHashes(client, "SPL-0001");
    const entries = (await client.query("SELECT * FROM field_entries")).rows.map((r) => ({ ...r, payload: JSON.parse(r.payload_json) }));
    expect(h?.analysis_hash).toBe(ANALYSIS);
    expect(h?.field_entries).toBe(1);
    expect(h?.report_hash).toBe(reportHash(ANALYSIS, entries));
    expect(h?.report_hash).not.toBe(ANALYSIS);
    const v = await verifySpill(client, "SPL-0001");
    expect(v?.analysis.ok).toBe(true);
    expect(v?.report).toMatchObject({ hash: h?.report_hash, ok: true, field_entries: 1, tampered_entries: [] });
  });

  it("an edited entry fails the report check but not the analysis check", async () => {
    await client.query(`UPDATE field_entries SET payload_json = '{"area_km2":9}' WHERE id = 'hash-sat-0001'`);
    const v = await verifySpill(client, "SPL-0001");
    expect(v?.analysis.ok).toBe(true);
    expect(v?.report?.ok).toBe(false);
    expect(v?.report?.tampered_entries).toEqual(["hash-sat-0001"]);
  });

  it("an edited analysis fails the analysis check (and so the report check)", async () => {
    await client.query(`UPDATE field_entries SET payload_json = '{"area_km2":0.81}' WHERE id = 'hash-sat-0001'`);
    const row = (await client.query("SELECT analysis_json FROM spills WHERE id = 'SPL-0001'")).rows[0];
    const a = JSON.parse(row.analysis_json);
    a.quantification.volume_m3 = 1;
    await client.query("UPDATE spills SET analysis_json = $1 WHERE id = 'SPL-0001'", [JSON.stringify(a)]);
    const v = await verifySpill(client, "SPL-0001");
    expect(v?.analysis.ok).toBe(false);
    expect(v?.report?.ok).toBe(false);
  });

  it("after the only entry is deleted, it is back to the analysis hash only", async () => {
    await deleteFieldEntry(client, "SPL-0001", "hash-sat-0001", "test cleanup", "tester");
    expect((await spillHashes(client, "SPL-0001"))?.report_hash).toBeNull();
  });
});
