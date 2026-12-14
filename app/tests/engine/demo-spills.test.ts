/** The demo's seeded spills: SPL-0001 unchanged, and the four NOSDRA-based spills. */
import { Pool, type PoolClient } from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { initSchema, listFieldEntries } from "../../lib/server/db";
import { seedDemoSpills } from "../../lib/demo/seed";
import { DEMO_SPILLS } from "../../lib/demo/spills";
import { verifySpill } from "../../lib/server/hashes";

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

const spill = async (id: string) => (await client.query("SELECT * FROM spills WHERE id = $1", [id])).rows[0];

describe("demo spills", () => {
  it("seeds SPL-0001…0005 with the right source and status", async () => {
    const rows = (await client.query("SELECT id, source, status FROM spills ORDER BY id")).rows;
    expect(rows).toEqual([
      { id: "SPL-0001", source: "simulated", status: "detected" },
      { id: "SPL-0002", source: "nosdra", status: "jiv" },
      { id: "SPL-0003", source: "reconstruction", status: "cleanup" },
      { id: "SPL-0004", source: "nosdra", status: "cleanup" },
      { id: "SPL-0005", source: "reconstruction", status: "closed" },
    ]);
  });

  it("SPL-0001 is exactly as before", async () => {
    const s = await spill("SPL-0001");
    expect(s.report_hash).toBe("sha256:39448a21bb2e1eb898bc8b70d8683dffb23d6fbd18b4d2faf77906a469f7a92e");
    expect(s.nosdra_json).toBeNull();
    expect(await listFieldEntries(client, "SPL-0001")).toEqual([]);
  });

  it("reconstructions land on the target simulated volumes", async () => {
    expect(Number((await spill("SPL-0003")).volume_m3)).toBeCloseTo(14, 0);
    expect(Math.abs(Number((await spill("SPL-0005")).volume_m3) - 392)).toBeLessThan(2);
  });

  it("field-method spills match their NOSDRA volumes (150 and 704.5 bbl)", async () => {
    expect((await spill("SPL-0002")).volume_bbl).toBe(150);
    expect((await spill("SPL-0004")).volume_bbl).toBe(704);
  });

  it("keeps the NOSDRA records with their IDs", async () => {
    const ids = await Promise.all(["SPL-0002", "SPL-0003", "SPL-0004", "SPL-0005"].map(async (id) => JSON.parse((await spill(id)).nosdra_json).nosdra_id));
    expect(ids).toEqual(["480322", "475249", "478027", "466367"]);
  });

  it("calibrated spills carry the assumptions that reproduce NOSDRA's volume", async () => {
    for (const id of ["SPL-0002", "SPL-0003", "SPL-0004", "SPL-0005"]) {
      const n = JSON.parse((await spill(id)).nosdra_json);
      expect(n.calibration, id).toMatch(/⇒/);
      expect(n.assumptions.length, id).toBeGreaterThan(1);
    }
    expect(JSON.parse((await spill("SPL-0004")).nosdra_json).calibration).toBe(
      "704.5 bbl ⇒ 0.40 m penetration over 7,000 m² of fine sand/silt (40 L/m³)",
    );
  });

  it("every spill verifies; reconstructions re-run on their own readings", async () => {
    for (const id of ["SPL-0001", "SPL-0002", "SPL-0003", "SPL-0004", "SPL-0005"]) {
      const v = await verifySpill(client, id);
      expect(v?.analysis.ok, id).toBe(true);
      if (v?.report) expect(v.report.ok, id).toBe(true);
    }
    expect((await verifySpill(client, "SPL-0003"))?.analysis.rerun).toBe(true);
    expect((await verifySpill(client, "SPL-0002"))?.analysis.rerun).toBeNull();
  });

  it("reconstructions are deterministic (same readings, same hash)", () => {
    const d = DEMO_SPILLS.find((s) => s.expectedId === "SPL-0005")!;
    expect(d.analysis().report.report_hash).toBe(d.analysis().report.report_hash);
  });
});
