import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { containsPoint, findFeature, formatAdminArea, labelPoint, type BoundaryCollection } from "../../lib/boundaries";

const load = (f: string) =>
  JSON.parse(readFileSync(path.join(__dirname, "../../public/geo", f), "utf8")) as BoundaryCollection;
const states = load("nga-states.geojson");
const lgas = load("nga-lgas.geojson");

describe("admin boundaries", () => {
  it("has LGAs for Bayelsa, Rivers and Delta", () => {
    expect(lgas.features.length).toBeGreaterThan(300);
    expect(findFeature(states, 6.264, 4.925)?.properties.name).toBe("Bayelsa");
    expect(findFeature(states, 5.75, 5.52)?.properties.name).toBe("Delta");
    expect(findFeature(lgas, 5.75, 5.52)).not.toBeNull();
    expect(findFeature(lgas, 7.0, 4.8)).not.toBeNull();
  });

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
      expect(containsPoint(f, lon, lat)).toBe(true);
    }
  });

  it("formats state and LGA", () => {
    expect(formatAdminArea({ state: "Bayelsa", lga: "Yenagoa" })).toBe("Bayelsa · Yenagoa LGA");
    expect(formatAdminArea({ state: null, lga: null })).toBe("Outside mapped area");
  });
});
