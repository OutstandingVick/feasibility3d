/**
 * Ports of the DB-layer tests from the Python engine (test_db.py): status
 * workflow, audit-chain tamper detection, and idempotent analysis saving.
 */
import { Pool, type PoolClient } from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { initSchema, log, saveAnalysis, setStatus, verifyAuditChain } from "../../lib/server/db";

const DATABASE_URL =
  process.env.DATABASE_URL ?? "postgres://postgres:postgres@localhost:5435/feasibility3d";
process.env.DATABASE_URL = DATABASE_URL;

const pool = new Pool({ connectionString: DATABASE_URL, max: 8 });

let client: PoolClient;

beforeAll(async () => {
  await initSchema();
  client = await pool.connect();
  await client.query("TRUNCATE audit_log, field_entries, spills RESTART IDENTITY");
});

afterAll(async () => {
  client.release();
  await pool.end();
});

describe("db layer (Postgres)", () => {
  it("status workflow advances detected -> jiv -> cleanup -> closed", async () => {
    // Insert a detected spill directly, then walk the transitions.
    await client.query(
      `INSERT INTO spills (id, pipeline_id, status, report_hash, created_at, updated_at)
       VALUES ('SPL-0001','BYS-TL-01','detected','sha256:seed', now(), now())
       ON CONFLICT (id) DO UPDATE SET status='detected'`,
    );
    await client.query("TRUNCATE audit_log");

    await setStatus(client, "SPL-0001", "jiv", "tester", "JIV done");
    await setStatus(client, "SPL-0001", "cleanup", "tester");
    await setStatus(client, "SPL-0001", "closed", "tester");
    const { rows } = await client.query("SELECT status FROM spills WHERE id = 'SPL-0001'");
    expect(rows[0].status).toBe("closed");
    expect((await verifyAuditChain(client)).ok).toBe(true);
  });

  it("rejects an invalid (skipped) transition", async () => {
    await client.query("TRUNCATE audit_log");
    await client.query("UPDATE spills SET status='detected' WHERE id='SPL-0001'");
    await expect(setStatus(client, "SPL-0001", "cleanup", "tester")).rejects.toThrow(
      /invalid transition/,
    );
  });

  it("detects tampering in the audit chain", async () => {
    await client.query("TRUNCATE audit_log");
    await log(client, "SPL-0001", "spill_recorded", "tester", { pipeline_id: "BYS-TL-01" });
    await log(client, "SPL-0001", "evidence_added", "tester", {
      sha256: "abc",
      filename: "photo.png",
    });

    // Tamper with the first entry's detail.
    const first = await client.query("SELECT id FROM audit_log ORDER BY id LIMIT 1");
    await client.query("UPDATE audit_log SET detail_json = $1 WHERE id = $2", [
      '{"tampered":true}',
      first.rows[0].id,
    ]);

    const result = await verifyAuditChain(client);
    expect(result.ok).toBe(false);
    expect(result.broken_at).toBe(first.rows[0].id);
  });

  it("saveAnalysis is idempotent on report_hash", async () => {
    await client.query("TRUNCATE audit_log, field_entries, spills RESTART IDENTITY");
    const response = {
      detected: true,
      pipeline_id: "BYS-TL-01",
      leak: { detected_at: null, estimated_start: null, shut_in_at: null, location_lonlat: [6.2, 4.8] },
      quantification: {},
      report: { report_hash: "sha256:abc123", input_hash: "sha256:def" },
    };
    const first = await saveAnalysis(client, response, "tester");
    const second = await saveAnalysis(client, response, "tester");
    expect(first).toBe("SPL-0001");
    expect(second).toBe("SPL-0001");
    const { rows } = await client.query("SELECT id FROM spills");
    expect(rows.length).toBe(1);
  });
});

describe("field entries (first-class, audited)", () => {
  it("creates idempotently, soft-deletes with a reason, and audits both", async () => {
    const { createFieldEntry, deleteFieldEntry, listFieldEntries, fieldEntryHash } = await import("../../lib/server/db");
    await client.query("TRUNCATE audit_log, field_entries, spills RESTART IDENTITY");
    await client.query(
      `INSERT INTO spills (id, pipeline_id, status, report_hash, created_at, updated_at)
       VALUES ('SPL-0001','BYS-TL-01','detected','sha256:seed', now(), now())`,
    );
    const input = { id: "e1-aaaa-bbbb", kind: "satellite", payload: { area_km2: 0.81 } };
    const a = await createFieldEntry(client, "SPL-0001", input, "inspector");
    expect(a.created).toBe(true);
    expect(a.entry.entry_hash).toBe(fieldEntryHash(a.entry));
    // retry of the same offline upload: no duplicate, no second audit row
    const again = await createFieldEntry(client, "SPL-0001", input, "inspector");
    expect(again.created).toBe(false);
    expect(await listFieldEntries(client, "SPL-0001")).toHaveLength(1);

    const del = await deleteFieldEntry(client, "SPL-0001", "e1-aaaa-bbbb", "typed wrong area", "supervisor");
    expect(del?.deleted_by).toBe("supervisor");
    expect(del?.delete_reason).toBe("typed wrong area");
    expect(await listFieldEntries(client, "SPL-0001")).toHaveLength(0);
    const kept = await listFieldEntries(client, "SPL-0001", true);
    expect(kept).toHaveLength(1);
    expect(kept[0].payload).toEqual({ area_km2: 0.81 });
    expect(await deleteFieldEntry(client, "SPL-0001", "missing-id-123", "x", "s")).toBeNull();

    const audit = await client.query("SELECT action, actor, detail_json FROM audit_log ORDER BY id");
    expect(audit.rows.map((r) => r.action)).toEqual(["field_entry_created", "field_entry_deleted"]);
    expect(audit.rows[0].actor).toBe("inspector");
    expect(JSON.parse(audit.rows[0].detail_json).values).toEqual({ area_km2: 0.81 });
    expect(JSON.parse(audit.rows[1].detail_json).reason).toBe("typed wrong area");
    expect((await verifyAuditChain(client)).ok).toBe(true);
  });
});
