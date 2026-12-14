import { describe, expect, it } from "vitest";
import { toRange } from "../../lib/quantify/common";
import { reconcile } from "../../lib/quantify/reconcile";

const r = (best: number) => toRange(best * 0.9, best, best * 1.1);

describe("reconciled estimate", () => {
  it("picks the meter mass balance (high) over field (medium) and satellite (low)", () => {
    const out = reconcile([
      { id: "satellite_area", range: r(3) },
      { id: "field_water_bonn", range: r(4000) },
      { id: "meter_mass_balance", range: r(4591.6) },
    ]);
    expect(out.combined?.id).toBe("meter_mass_balance");
    expect(out.combined?.confidence).toBe("high");
  });

  it("flags disagreement above 50 % (satellite at 3 m³ vs 4,591.6 m³)", () => {
    const out = reconcile([
      { id: "meter_mass_balance", range: r(4591.6) },
      { id: "satellite_area", range: r(3) },
    ]);
    // |3 − 4591.6| / 4591.6 ≈ 0.99935
    expect(out.max_deviation).toBeCloseTo(0.99935, 4);
    expect(out.disagree).toBe(true);
  });

  it("does not flag 40 % apart (100 vs 140)", () => {
    const out = reconcile([
      { id: "meter_mass_balance", range: r(100) },
      { id: "field_land_soil", range: r(140) },
    ]);
    expect(out.max_deviation).toBeCloseTo(0.4, 10);
    expect(out.disagree).toBe(false);
  });

  it("with only field methods, the first medium-confidence one is combined", () => {
    const out = reconcile([
      { id: "field_land_soil", range: r(10) },
      { id: "field_water_bonn", range: r(12) },
    ]);
    expect(out.combined?.id).toBe("field_land_soil");
  });

  it("ignores empty results and handles none", () => {
    expect(reconcile([{ id: "satellite_area", range: r(0) }]).combined).toBeNull();
    expect(reconcile([]).disagree).toBe(false);
  });
});
