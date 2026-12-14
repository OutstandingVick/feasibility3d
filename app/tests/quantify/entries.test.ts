import { describe, expect, it } from "vitest";
import { validateEntry } from "../../lib/quantify/entries";

describe("field entry validation", () => {
  it("accepts a valid entry of each kind", () => {
    expect(validateEntry("water", { areas: [{ appearance: "metallic", area: 10000, unit: "m2" }] })).toBeNull();
    expect(validateEntry("land", { area_m2: 400, soil: "clay_swamp_mud", depth_m: 0.1 })).toBeNull();
    expect(validateEntry("satellite", { area_km2: 0.81, appearance: "rainbow_metallic" })).toBeNull();
    expect(
      validateEntry("flowline", { gross_rate_bbl_d: 1000, water_cut_pct: 20, leak_start: "2026-11-03T00:00:00Z", leak_stop: "2026-11-03T06:00:00Z" }),
    ).toBeNull();
    expect(validateEntry("recovery", { recovered_bbl: 7220, start_date: "2026-11-06", method: "skimming" })).toBeNull();
  });

  it("rejects bad input", () => {
    expect(validateEntry("lava", {})).toMatch(/kind/);
    expect(validateEntry("water", { areas: [] })).toMatch(/areas/);
    expect(validateEntry("water", { areas: [{ appearance: "glitter", area: 1, unit: "m2" }] })).toMatch(/appearance/);
    expect(validateEntry("land", { area_m2: 0, soil: "clay_swamp_mud" })).toMatch(/area_m2/);
    expect(validateEntry("land", { area_m2: 5, soil: "lava" })).toMatch(/soil/);
    expect(validateEntry("satellite", { area_km2: -1 })).toMatch(/area_km2/);
    expect(
      validateEntry("flowline", { gross_rate_bbl_d: 1, water_cut_pct: 120, leak_start: "2026-11-03", leak_stop: "2026-11-04" }),
    ).toMatch(/water cut/);
    expect(
      validateEntry("flowline", { gross_rate_bbl_d: 1, water_cut_pct: 10, leak_start: "2026-11-04", leak_stop: "2026-11-03" }),
    ).toMatch(/after/);
    expect(validateEntry("recovery", { recovered_bbl: 5, start_date: "nope", method: "skimming" })).toMatch(/date/);
    expect(validateEntry("recovery", { recovered_bbl: 5, start_date: "2026-11-06", method: "magic" })).toMatch(/method/);
  });
});
