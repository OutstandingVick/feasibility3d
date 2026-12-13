import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { findFeature, formatAdminArea, labelPoint, type BoundaryCollection } from "../../lib/boundaries";

const load = (f: string) =>
  JSON.parse(readFileSync(path.join(__dirname, "../../public/geo", f), "utf8")) as BoundaryCollection;
const states = load("nga-states.geojson");
const lgas = load("nga-lgas.geojson");

describe("admin boundaries", () => {
  it("finds the state and LGA for known towns", () => {
    // Yenagoa, Bayelsa
    expect(findFeature(states, 6.264, 4.925)?.properties.name).toBe("Bayelsa");
    expect(findFeature(lgas, 6.264, 4.925)?.properties.name).toBe("Yenagoa");
    // Port Harcourt, Rivers
    expect(findFeature(states, 7.0, 4.8)?.properties.name).toBe("Rivers");
  });

  it("returns null outside every polygon (open sea)", () => {
    expect(findFeature(states, 5.5, 3.6)).toBeNull();
  });

  it("places each state label inside the state", () => {
    for (const f of states.features) {
      const [lon, lat] = labelPoint(f);
      expect(lon).toBeGreaterThan(4.4);
      expect(lat).toBeGreaterThan(3.4);
    }
  });

  it("formats state and LGA", () => {
    expect(formatAdminArea({ state: "Bayelsa", lga: "Yenagoa" })).toBe("Bayelsa · Yenagoa LGA");
    expect(formatAdminArea({ state: null, lga: null })).toBe("Outside mapped area");
  });
});
