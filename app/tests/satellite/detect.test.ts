import { describe, expect, it } from "vitest";
import {
  close, confidenceOf, MIN_DB, detectSlicks, elongationOf, label, medianFilter, open, toDb,
  type Grid,
} from "../../lib/engine/satellite/detect";

/** Deterministic PRNG so the speckle is reproducible. */
function rng(seed: number) {
  return () => ((seed = (seed * 1664525 + 1013904223) >>> 0) / 2 ** 32);
}

// 300x300 px at ~10 m near the Niger Delta coast.
const W = 300, H = 300, LAT = 4.5, LON = 7.0;
const dLat = (W * 10) / 110574, dLon = (H * 10) / (111320 * Math.cos((LAT * Math.PI) / 180));
const BBOX: Grid["bbox"] = [LON, LAT, LON + dLon, LAT + dLat];

/** Sea at `seaDb` with multiplicative speckle; optional slick ellipse and land strip. */
function scene({ seaDb = -18, slickDb = -26, slick = true, landCols = 0, seed = 1 } = {}): Grid {
  const r = rng(seed);
  const data = new Float32Array(W * H);
  for (let y = 0; y < H; y++) {
    for (let x = 0; x < W; x++) {
      let dbv = seaDb;
      // elongated slick: 80 x 16 px (800 m x 160 m ≈ 0.1 km²) centred at (150,150)
      if (slick && ((x - 150) / 40) ** 2 + ((y - 150) / 8) ** 2 <= 1) dbv = slickDb;
      if (x < landCols) dbv = -6; // land on the west edge
      const speckle = 0.6 + 0.8 * r(); // multiplicative, mean 1
      data[y * W + x] = 10 ** (dbv / 10) * speckle;
    }
  }
  return { width: W, height: H, data, bbox: BBOX };
}

describe("building blocks", () => {
  it("toDb converts linear, floors zero backscatter and keeps no-data as NaN", () => {
    const out = toDb(new Float32Array([1, 0.1, 0, NaN]));
    expect(out[0]).toBeCloseTo(0);
    expect(out[1]).toBeCloseTo(-10);
    expect(out[2]).toBe(MIN_DB); // below the noise floor is very dark, not missing
    expect(Number.isNaN(out[3])).toBe(true);
  });

  it("median filter removes a single bright speckle", () => {
    const src = new Float32Array(25).fill(-20);
    src[12] = 10;
    expect(medianFilter(src, 5, 5, 5)[12]).toBe(-20);
  });

  it("open removes isolated pixels, close fills one-pixel holes", () => {
    const m = new Uint8Array(49);
    m[24] = 1;
    expect(open(m, 7, 7, 1).some(Boolean)).toBe(false);
    const block = new Uint8Array(49).fill(1);
    block[24] = 0;
    expect(close(block, 7, 7, 1)[24]).toBe(1);
  });

  it("labels 8-connected components", () => {
    // two diagonal pixels = one blob; a separate pixel = another
    const m = new Uint8Array([1, 0, 0, 0, 1, 0, 0, 0, 0, 0, 0, 1].concat(Array(4).fill(0)));
    expect(label(m, 4, 4).count).toBe(2);
  });

  it("elongation is ~1 for a square and large for a line", () => {
    const sq = { xs: [] as number[], ys: [] as number[] };
    const ln = { xs: [] as number[], ys: [] as number[] };
    for (let i = 0; i < 10; i++) for (let j = 0; j < 10; j++) { sq.xs.push(i); sq.ys.push(j); }
    for (let i = 0; i < 40; i++) { ln.xs.push(i); ln.ys.push(0); ln.xs.push(i); ln.ys.push(1); }
    expect(elongationOf(sq.xs, sq.ys)).toBeCloseTo(1, 1);
    expect(elongationOf(ln.xs, ln.ys)).toBeGreaterThan(10);
  });

  it("confidence rises with contrast and is capped at 0.5 in low wind", () => {
    expect(confidenceOf(8, 1, 3, false)).toBeGreaterThan(confidenceOf(3, 1, 3, false));
    expect(confidenceOf(8, 5, 5, false)).toBeGreaterThan(0.5);
    expect(confidenceOf(8, 5, 5, true)).toBe(0.5);
    expect(confidenceOf(1, 0.05, 1, true)).toBe(confidenceOf(1, 0.05, 1, false)); // below the cap: unchanged
  });
});

describe("detectSlicks on a synthetic scene", () => {
  it("finds the fake dark slick with sensible stats", () => {
    const d = detectSlicks(scene());
    expect(d.flags).toEqual([]);
    expect(d.slicks).toHaveLength(1);
    const s = d.slicks[0];
    // true area of the ellipse: π·40·8 px × 100 m² ≈ 0.1005 km²
    expect(s.areaKm2).toBeGreaterThan(0.07);
    expect(s.areaKm2).toBeLessThan(0.13);
    const cLat = BBOX[3] - 150.5 * (dLat / H), cLon = BBOX[0] + 150.5 * (dLon / W);
    expect(s.centroid.lat).toBeCloseTo(cLat, 3);
    expect(s.centroid.lon).toBeCloseTo(cLon, 3);
    expect(s.contrastDb).toBeGreaterThan(3);
    expect(s.elongation).toBeGreaterThan(3);
    expect(s.confidence).toBeGreaterThan(0.4);
    expect(s.confidence).toBeLessThanOrEqual(1);
    expect(s.polygon.length).toBeGreaterThan(3);
    expect(s.polygon[0]).toEqual(s.polygon[s.polygon.length - 1]);
    expect(d.labels[150 * W + 150]).toBe(1);
  });

  it("finds nothing in clean sea", () => {
    expect(detectSlicks(scene({ slick: false })).slicks).toHaveLength(0);
  });

  it("drops blobs smaller than the minimum area", () => {
    expect(detectSlicks(scene(), { minAreaKm2: 0.5 }).slicks).toHaveLength(0);
  });

  it("ignores dark water within 100 m of land", () => {
    // Land up to x=105; slick spans x=110..190, so its west end (<100 m from land) is cut.
    const near = detectSlicks(scene({ landCols: 105 }));
    const far = detectSlicks(scene());
    expect(near.slicks).toHaveLength(1);
    expect(near.slicks[0].areaKm2).toBeLessThan(far.slicks[0].areaKm2);
    for (let y = 0; y < H; y++) for (let x = 0; x < 115; x++) expect(near.labels[y * W + x]).toBe(0);
  });

  it("still finds a slick whose core is below the noise floor (zeros)", () => {
    const g = scene();
    for (let y = 146; y <= 154; y++) for (let x = 125; x <= 175; x++) g.data[y * W + x] = 0;
    const d = detectSlicks(g);
    expect(d.slicks).toHaveLength(1);
    expect(d.labels[150 * W + 150]).toBe(1);
  });

  it("merges fragments within 50 m into one slick", () => {
    // Cut the slick into three pieces with 50 m (5 px) gaps of clean sea:
    // too wide for the 3x3 close, within MERGE_GAP_M (50 m).
    const g = scene({ seed: 3 });
    const sea = scene({ slick: false, seed: 3 });
    for (const gx of [128, 172]) for (let y = 0; y < H; y++) for (let x = gx; x < gx + 5; x++) g.data[y * W + x] = sea.data[y * W + x];
    // small minimum area so the end pieces are counted, not dropped
    expect(detectSlicks(g, { mergeGapM: 0, minAreaKm2: 0.005 }).slicks.length).toBe(3);
    const merged = detectSlicks(g, { minAreaKm2: 0.005 });
    expect(merged.slicks).toHaveLength(1);
    // area counts only the dark pixels, not the gaps
    expect(merged.slicks[0].areaKm2).toBeLessThan(detectSlicks(scene({ seed: 3 })).slicks[0].areaKm2 + 0.001);
  });

  it("keeps fragments further apart than 50 m separate", () => {
    const g = scene({ seed: 4 });
    const sea = scene({ slick: false, seed: 4 });
    for (let y = 0; y < H; y++) for (let x = 140; x < 160; x++) g.data[y * W + x] = sea.data[y * W + x]; // 200 m gap
    expect(detectSlicks(g, { minAreaKm2: 0.02 }).slicks).toHaveLength(2);
  });

  it("flags low wind but still reports candidates, capped and marked", () => {
    const d = detectSlicks(scene({ seaDb: -24, slickDb: -32 }));
    expect(d.flags).toContain("low wind, unreliable");
    expect(d.slicks.length).toBeGreaterThan(0);
    for (const s of d.slicks) {
      expect(s.confidence).toBeLessThanOrEqual(0.5);
      expect(s.flags).toContain("low wind");
    }
  });
});
