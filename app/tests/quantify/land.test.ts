import { describe, expect, it } from "vitest";
import { estimateLandVolume } from "../../lib/quantify/land";

describe("field method — land (soil retention)", () => {
  it("measured depth: 500 m² × 0.2 m of medium sand (25 L/m³)", () => {
    // soil = 100 m³; best = 100 × 0.025 = 2.5 m³; ±30 % → 1.75 / 3.25
    const r = estimateLandVolume({ area_m2: 500, soil: "medium_sand", depth_m: 0.2 });
    expect(r.retention_l_per_m3).toBe(25);
    expect(r.volume?.best_m3).toBeCloseTo(2.5, 10);
    expect(r.volume?.low_m3).toBeCloseTo(1.75, 10);
    expect(r.volume?.high_m3).toBeCloseTo(3.25, 10);
    expect(r.implied_depth_m).toBeNull();
  });

  it("no depth: implied penetration from a reported 6 m³ over 1,000 m² of clay (60 L/m³)", () => {
    // best = 6 / (1000 × 0.06) = 0.1 m; high = 6 / (1000 × 0.042) ≈ 0.142857; low = 6 / (1000 × 0.078) ≈ 0.076923
    const r = estimateLandVolume({ area_m2: 1000, soil: "clay_swamp_mud", reported_volume_m3: 6 });
    expect(r.volume).toBeNull();
    expect(r.implied_depth_m?.best).toBeCloseTo(0.1, 10);
    expect(r.implied_depth_m?.high).toBeCloseTo(0.142857, 5);
    expect(r.implied_depth_m?.low).toBeCloseTo(0.076923, 5);
  });

  it("an edited retention value overrides the soil default", () => {
    // 100 m² × 0.1 m × 50 L/m³ = 10 m³ soil × 0.05 = 0.5 m³
    const r = estimateLandVolume({ area_m2: 100, soil: "gravel", depth_m: 0.1, retention_l_per_m3: 50 });
    expect(r.retention_l_per_m3).toBe(50);
    expect(r.volume?.best_m3).toBeCloseTo(0.5, 10);
  });
});
