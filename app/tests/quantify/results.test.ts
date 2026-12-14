import { describe, expect, it } from "vitest";
import { methodResults } from "../../lib/quantify/results";
import { reconcile } from "../../lib/quantify/reconcile";
import type { AnalyzeResponse } from "../../lib/types";

const analysis = {
  quantification: { volume_m3: 4591.6, volume_range_m3: [4352.8, 4830.4], uncertainty_pct: 5.2 },
} as unknown as AnalyzeResponse;

describe("method results from analysis + field data", () => {
  it("lists the meter result and each stored measurement, then reconciles to the meter", () => {
    const out = methodResults(analysis, {
      measurements: [
        { id: "w", kind: "water", recorded_at: "", areas: [{ appearance: "rainbow", area: 1, unit: "km2" }] },
        { id: "s", kind: "satellite", recorded_at: "", input: { area_km2: 0.81 } },
        // land without depth gives no volume and is left out of the list
        { id: "l", kind: "land", recorded_at: "", input: { area_m2: 1000, soil: "clay_swamp_mud" } },
      ],
      recovery: [],
    });
    expect(out.map((r) => r.id)).toEqual(["meter_mass_balance", "field_water_bonn", "satellite_area"]);
    expect(out[0].range.best_m3).toBe(4591.6);
    expect(out[0].range.low_m3).toBe(4352.8);
    expect(out[1].measurementId).toBe("w");
    const rec = reconcile(out);
    expect(rec.combined?.id).toBe("meter_mass_balance");
    expect(rec.disagree).toBe(true);
  });

  it("a flowline with no post-leak rate is not listed (it points to another method)", () => {
    const out = methodResults(null, {
      measurements: [
        {
          id: "f",
          kind: "flowline",
          recorded_at: "",
          input: { gross_rate_bbl_d: 1000, water_cut_pct: 20, leak_start: "2026-11-03T00:00:00Z", leak_stop: "2026-11-03T06:00:00Z" },
        },
      ],
      recovery: [],
    });
    expect(out).toEqual([]);
  });
});
