import { describe, expect, it } from "vitest";
import { estimateSatelliteVolume } from "../../lib/quantify/satellite";

describe("satellite area → volume (screening)", () => {
  it("default rainbow–metallic mix: 0.81 km² × 0.3–50 µm", () => {
    // 810,000 m² × 0.3e-6 = 0.243 m³; × 50e-6 = 40.5 m³; best = √(0.243 × 40.5) ≈ 3.137 m³
    const r = estimateSatelliteVolume({ area_km2: 0.81 });
    expect(r.screening).toBe(true);
    expect(r.appearance).toBe("rainbow_metallic");
    expect(r.low_m3).toBeCloseTo(0.243, 10);
    expect(r.high_m3).toBeCloseTo(40.5, 10);
    expect(r.best_m3).toBeCloseTo(3.137117, 5);
  });

  it("a single assumed class uses that class's band (2 km² sheen)", () => {
    // 2e6 m² × 0.04e-6 = 0.08 m³; × 0.3e-6 = 0.6 m³
    const r = estimateSatelliteVolume({ area_km2: 2, appearance: "sheen" });
    expect(r.low_m3).toBeCloseTo(0.08, 10);
    expect(r.high_m3).toBeCloseTo(0.6, 10);
  });

  it("negative or zero area gives zero", () => {
    expect(estimateSatelliteVolume({ area_km2: -1 }).best_m3).toBe(0);
  });
});
