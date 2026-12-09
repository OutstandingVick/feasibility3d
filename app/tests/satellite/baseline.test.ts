import { describe, expect, it } from "vitest";
import { medianDb } from "../../lib/engine/satellite/baseline";

describe("medianDb (temporal baseline median)", () => {
  it("takes the per-pixel median across scenes, ignoring NaN", () => {
    const a = new Float32Array([-20, -18, NaN, -30]);
    const b = new Float32Array([-16, -22, -12, -28]);
    const c = new Float32Array([-18, -20, -14, NaN]);
    const out = medianDb([a, b, c]);
    expect(out[0]).toBe(-18); // median of -20,-16,-18
    expect(out[1]).toBe(-20); // median of -18,-22,-20
    expect(out[2]).toBe(-13); // two values: (-12 + -14)/2
    expect(out[3]).toBe(-29); // two values: (-30 + -28)/2
  });

  it("returns NaN where no scene has data", () => {
    const a = new Float32Array([NaN, -18]);
    const b = new Float32Array([NaN, NaN]);
    const out = medianDb([a, b]);
    expect(Number.isNaN(out[0])).toBe(true);
    expect(out[1]).toBe(-18);
  });

  it("returns an empty/NaN array for an empty input list", () => {
    expect(medianDb([]).length).toBe(0);
  });
});
