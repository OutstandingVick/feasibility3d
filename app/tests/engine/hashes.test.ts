/** Both spill hashes (analysis; report = analysis + field entries) and Verify for each. */
import { Pool, type PoolClient } from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  MIGRATIONS, correctFieldEntry, createFieldEntry, deleteFieldEntry, initSchema, listFieldEntries, recordReport, saveAnalysis,
} from "../../lib/server/db";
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
  await saveAnalysis(client, analyze(readingsCsv, scenario), "tester", { readingsCsv, scenario });
});

afterAll(async () => {
  client.release();
  await pool.end();
});

describe("spill hashes", () => {
  it("no field entries: only the analysis hash (SPL-0001 unchanged), and it verifies", async () => {
    expect(await spillHashes(client, "SPL-0001")).toEqual({ analysis_hash: ANALYSIS, report_hash: null, field_entries: 0 });
    expect(await verifySpill(client, "SPL-0001")).toEqual({ analysis: { hash: ANALYSIS, ok: true, rerun: true }, report: null, issued: null });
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

  it("re-runs on the spill's own stored inputs, not the built-in demo scenario", async () => {
    // Fresh spill state; fake another spill's inputs so a demo-scenario re-run would be wrong.
    await client.query("TRUNCATE audit_log, field_entries, spills RESTART IDENTITY");
    await saveAnalysis(client, analyze(readingsCsv, scenario), "tester", { readingsCsv, scenario });
    expect((await verifySpill(client, "SPL-0001"))?.analysis).toEqual({ hash: ANALYSIS, ok: true, rerun: true });
    const other = readingsCsv.split("\n").slice(0, -40).join("\n");
    await client.query("UPDATE spills SET readings_csv = $1", [other]);
    expect((await verifySpill(client, "SPL-0001"))?.analysis).toMatchObject({ ok: false, rerun: false });
    // A spill recorded before inputs were kept: stored-hash check only.
    await client.query("UPDATE spills SET readings_csv = NULL, scenario_json = NULL");
    expect((await verifySpill(client, "SPL-0001"))?.analysis).toEqual({ hash: ANALYSIS, ok: true, rerun: null });
  });

  it("compares against the hash printed on the last issued PDF", async () => {
    const pdf = Buffer.from("%PDF-test");
    await recordReport(client, "spill", { spill_id: "SPL-0001" }, pdf, "tester", await spillHashes(client, "SPL-0001"));
    expect((await verifySpill(client, "SPL-0001"))?.issued).toMatchObject({ report_hash: ANALYSIS, field_entries: 0, matches: true });
    await createFieldEntry(client, "SPL-0001", { id: "issued-sat-01", kind: "satellite", payload: { area_km2: 0.5 } }, "inspector");
    expect((await verifySpill(client, "SPL-0001"))?.issued).toMatchObject({ field_entries: 0, matches: false });
  });

  it("a correction removes the original with a reason and records a linked copy, atomically", async () => {
    const out = await correctFieldEntry(
      client, "SPL-0001", "issued-sat-01", "wrong area typed", { id: "issued-sat-02", kind: "satellite", payload: { area_km2: 0.6 } }, "inspector",
    );
    expect(out?.removed.delete_reason).toBe("wrong area typed");
    expect(out?.entry.replaces).toBe("issued-sat-01");
    const live = await listFieldEntries(client, "SPL-0001");
    expect(live.map((e) => e.id)).toEqual(["issued-sat-02"]);
    const audit = (await client.query("SELECT action, detail_json FROM audit_log WHERE action LIKE 'field_entry_%' ORDER BY id")).rows;
    expect(audit.slice(-2).map((r) => r.action)).toEqual(["field_entry_deleted", "field_entry_created"]);
    // Retrying the same correction (offline replay) is a no-op.
    const again = await correctFieldEntry(
      client, "SPL-0001", "issued-sat-01", "wrong area typed", { id: "issued-sat-02", kind: "satellite", payload: { area_km2: 0.6 } }, "inspector",
    );
    expect(again?.entry.id).toBe("issued-sat-02");
    expect((await listFieldEntries(client, "SPL-0001", true)).length).toBe(2);
    // A correction must keep the kind.
    await expect(
      correctFieldEntry(client, "SPL-0001", "issued-sat-02", "nope", { id: "issued-rec-03", kind: "recovery", payload: {} }, "inspector"),
    ).rejects.toThrow(/same kind/);
  });

  it("entries recorded in the same second keep their recorded order", async () => {
    for (const id of ["order-zz-0001", "order-aa-0002", "order-mm-0003"]) {
      await createFieldEntry(client, "SPL-0001", { id, kind: "satellite", payload: { area_km2: 0.1 } }, "inspector");
    }
    const ids = (await listFieldEntries(client, "SPL-0001")).map((e) => e.id).filter((id) => id.startsWith("order-"));
    expect(ids).toEqual(["order-zz-0001", "order-aa-0002", "order-mm-0003"]);
  });

  it("migrations are recorded once each and re-running applies nothing", async () => {
    expect(await initSchema()).toEqual([]);
    const rows = (await client.query("SELECT version FROM schema_migrations ORDER BY version")).rows.map((r) => r.version);
    expect(rows).toEqual(MIGRATIONS.map((m) => m.version));
  });
});
