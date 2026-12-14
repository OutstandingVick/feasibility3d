import { describe, expect, it } from "vitest";
import { estimateWaterVolume } from "../../lib/quantify/water";

describe("field method — water (Bonn code)", () => {
  it("1 km² of rainbow: 0.3–5 µm → 0.3–5 m³, best √(0.3·5) ≈ 1.2247 m³", () => {
    // 1e6 m² × 0.3e-6 m = 0.3 m³; × 5e-6 m = 5 m³
    const r = estimateWaterVolume([{ appearance: "rainbow", area: 1, unit: "km2" }]);
    expect(r.low_m3).toBeCloseTo(0.3, 10);
    expect(r.high_m3).toBeCloseTo(5, 10);
    expect(r.best_m3).toBeCloseTo(1.224745, 5);
    expect(r.best_bbl).toBeCloseTo(1.224745 * 6.28981, 4);
    expect(r.upper_uncertain).toBe(false);
  });

  it("sums classes: 10,000 m² metallic + 2,000 m² discontinuous true colour", () => {
    // low  = 10000·5e-6 + 2000·50e-6  = 0.05 + 0.10 = 0.15 m³
    // high = 10000·50e-6 + 2000·200e-6 = 0.50 + 0.40 = 0.90 m³
    const r = estimateWaterVolume([
      { appearance: "metallic", area: 10000, unit: "m2" },
      { appearance: "discontinuous_true_colour", area: 2000, unit: "m2" },
    ]);
    expect(r.low_m3).toBeCloseTo(0.15, 10);
    expect(r.high_m3).toBeCloseTo(0.9, 10);
    expect(r.best_m3).toBeCloseTo(Math.sqrt(0.15 * 0.9), 10);
    expect(r.total_area_m2).toBe(12000);
  });

  it("flags the uncertain upper bound for continuous true colour", () => {
    // 1000 m² × 200 µm = 0.2 m³ low, × 2000 µm = 2 m³ high
    const r = estimateWaterVolume([{ appearance: "continuous_true_colour", area: 1000, unit: "m2" }]);
    expect(r.low_m3).toBeCloseTo(0.2, 10);
    expect(r.high_m3).toBeCloseTo(2, 10);
    expect(r.upper_uncertain).toBe(true);
  });

  it("ignores empty or zero areas", () => {
    const r = estimateWaterVolume([{ appearance: "sheen", area: 0, unit: "m2" }]);
    expect(r.best_m3).toBe(0);
    expect(r.total_area_m2).toBe(0);
  });
});
