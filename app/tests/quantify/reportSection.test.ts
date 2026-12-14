import { describe, expect, it } from "vitest";
import { quantificationSection, reportHash } from "../../lib/quantify/reportSection";
import type { FieldEntry } from "../../lib/quantify/entries";
import type { AnalyzeResponse } from "../../lib/types";

const analysis = {
  quantification: { volume_m3: 4591.6, volume_range_m3: [4352.8, 4830.4], uncertainty_pct: 5.2 },
} as unknown as AnalyzeResponse;

const entry = (id: string, kind: FieldEntry["kind"], payload: unknown, extra: Partial<FieldEntry> = {}): FieldEntry =>
  ({ id, spill_id: "SPL-0001", kind, payload, created_by: "inspector", created_at: `2026-12-01T10:00:0${id.length % 10}Z`, entry_hash: `sha256:${id}`, ...extra }) as FieldEntry;

const H = "sha256:39448a21bb2e1eb898bc8b70d8683dffb23d6fbd18b4d2faf77906a469f7a92e";

describe("report hash", () => {
  it("is the analysis hash, unchanged, when there are no field entries", () => {
    expect(reportHash(H, [])).toBe(H);
    // only deleted entries: still unchanged
    expect(reportHash(H, [entry("del-entry-1", "satellite", { area_km2: 1 }, { deleted_at: "2026-12-02T00:00:00Z" })])).toBe(H);
  });

  it("changes with any live entry and with its values, and ignores order", () => {
    const a = entry("sat-entry-1", "satellite", { area_km2: 0.81 });
    const b = entry("rec-entry-22", "recovery", { recovered_bbl: 7220, start_date: "2026-11-06", method: "skimming" });
    const h1 = reportHash(H, [a, b]);
    expect(h1).toMatch(/^sha256:[0-9a-f]{64}$/);
    expect(h1).not.toBe(H);
    expect(reportHash(H, [b, a])).toBe(h1);
    expect(reportHash(H, [{ ...a, payload: { area_km2: 0.82 } } as FieldEntry, b])).not.toBe(h1);
    expect(reportHash(H, [a])).not.toBe(h1);
  });
});

describe("PDF quantification section", () => {
  it("meter only: one row, reconciled to the meter, no disagreement, no recovery", () => {
    const q = quantificationSection(analysis, []);
    expect(q.rows).toHaveLength(1);
    expect(q.rows[0]).toMatchObject({ method: "Meter mass balance", confidence: "high", best_m3: 4591.6, inputs: "Inlet/outlet meters, ±5.2%" });
    expect(q.combined?.best_m3).toBe(4591.6);
    expect(q.disagree).toBe(false);
    expect(q.recovery).toBeNull();
  });

  it("lists field inputs, flags disagreement and summarises recovery (hand-checked)", () => {
    const q = quantificationSection(analysis, [
      // 10 000 m² metallic: 5–50 µm → 0.05–0.5 m³, best √(0.05·0.5) = 0.158 m³
      entry("water-entry-1", "water", { areas: [{ appearance: "metallic", area: 10000, unit: "m2" }] }),
      entry("gone-entry-1", "satellite", { area_km2: 9 }, { deleted_at: "2026-12-02T00:00:00Z" }),
      // 28 880 bbl best (4591.6 m³ × 6.28981 = 28 880.6), 7 220 recovered → 25.0 %
      entry("rec-entry-1", "recovery", { recovered_bbl: 7220, start_date: "2026-11-06", method: "skimming" }),
    ]);
    expect(q.rows.map((r) => r.method)).toEqual(["Meter mass balance", "Field — water (Bonn code)"]);
    expect(q.rows[1].inputs).toBe("Metallic 10,000 m²");
    expect(q.rows[1].low_m3).toBeCloseTo(0.05, 6);
    expect(q.rows[1].high_m3).toBeCloseTo(0.5, 6);
    expect(q.rows[1].best_m3).toBeCloseTo(0.1581, 4);
    expect(q.combined?.method).toBe("Meter mass balance");
    expect(q.disagree).toBe(true);
    expect(q.max_deviation_pct).toBe(100);
    expect(q.recovery?.recovered_bbl).toBe(7220);
    expect(q.recovery?.recovered_pct).toBeCloseTo(25.0, 1);
    expect(q.recovery?.remaining_bbl).toBeCloseTo(21660.6, 0);
    expect(q.recovery?.entries[0]).toBe("7,220 bbl · Skimming · 2026-11-06");
  });
});
