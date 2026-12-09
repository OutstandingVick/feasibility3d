import { describe, expect, it } from "vitest";
import {
  close, compass, confidenceOf, dropSmallRegions, fillHoles, hysteresis, rankScore, MIN_DB, waterBackground, detectSlicks, elongationOf, label, medianFilter, open, toDb,
  type Grid,
} from "../../lib/engine/satellite/detect";
import { seenInScenes } from "../../lib/engine/satellite/persist";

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

describe("segmentation helpers", () => {
  it("background median ignores a large dark slick", () => {
    const g = scene({ slickDb: -30 });
    const db = toDb(g.data);
    const water = new Uint8Array(db.length).fill(1);
    const bg = waterBackground(db, water, W, H, 201, 4);
    expect(bg[150 * W + 150]).toBeGreaterThan(-19.5); // sea is -18 (+ speckle bias)
    expect(bg[150 * W + 150]).toBeLessThan(-16.5);
  });

  it("hysteresis grows only from seeds", () => {
    const grow = new Uint8Array([1, 1, 1, 0, 1, 1]);
    const seed = new Uint8Array([1, 0, 0, 0, 0, 0]);
    expect([...hysteresis(seed, grow, 6, 1)]).toEqual([1, 1, 1, 0, 0, 0]);
  });

  it("fills enclosed holes but not open bays", () => {
    // 5x5 ring with a hole in the middle; image border region stays empty
    const L = new Int32Array(49);
    for (let y = 1; y <= 5; y++) for (let x = 1; x <= 5; x++) if (y === 1 || y === 5 || x === 1 || x === 5) L[y * 7 + x] = 1;
    const f = fillHoles(L, 7, 7);
    expect(f[3 * 7 + 3]).toBe(1);
    expect(f[0]).toBe(0);
  });

  it("hysteresis growth stops at maxDist from the seed", () => {
    const grow = new Uint8Array(20).fill(1);
    const seed = new Uint8Array(20); seed[0] = 1;
    expect(hysteresis(seed, grow, 20, 1, 5).reduce((a, b) => a + b, 0)).toBe(6); // pixels 0..5
  });

  it("drops seed regions smaller than the minimum", () => {
    const m = new Uint8Array(30); m[0] = 1; for (let i = 10; i < 22; i++) m[i] = 1;
    expect([...dropSmallRegions(m, 30, 1, 10)].reduce((a, b) => a + b, 0)).toBe(12);
  });

  it("rank score follows confidence × contrast × sqrt(area) × min(elong,4)/4", () => {
    expect(rankScore({ confidence: 0.5, contrastDb: 4, areaKm2: 4, elongation: 8 })).toBeCloseTo(4);
    expect(rankScore({ confidence: 0.5, contrastDb: 4, areaKm2: 4, elongation: 2 })).toBeCloseTo(2);
  });

  it("links slicks from different scenes within 3 km", () => {
    const at = (scene: string, lat: number, lon: number) => ({ scene, centroid: { lat, lon } });
    const n = seenInScenes([at("a", 3, 6), at("b", 3.02, 6), at("c", 3.04, 6), at("b", 3.5, 6), at("a", 3.001, 6)]);
    // a/b/c chain within ~2.2 km steps → 3 scenes; the far one alone
    expect(n).toEqual([3, 3, 3, 1, 3]);
  });

  it("does not link slicks with a rank score below 1.0", () => {
    const at = (scene: string, lat: number, score: number) => ({ scene, centroid: { lat, lon: 6 }, score });
    expect(seenInScenes([at("a", 3, 2), at("b", 3.01, 0.5), at("c", 3.02, 1.5)])).toEqual([2, 1, 2]);
  });

  it("compass names", () => {
    expect([0, 44, 46, 90, 180, 225, 315, 359].map(compass)).toEqual(["N", "NE", "NE", "E", "S", "SW", "NW", "N"]);
  });
});

describe("detectSlicks on a synthetic scene", () => {
  it("finds the fake dark slick with sensible stats", () => {
    const d = detectSlicks(scene());
    expect(d.flags).toEqual([]);
    expect(d.darkFraction).toBeGreaterThan(0);
    expect(d.darkFraction).toBeLessThan(0.1);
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
    // Cut the slick into three pieces with 50 m (5 px) gaps of clean sea,
    // within MERGE_GAP_M. Smoothing is set to radius 1 so the test isolates
    // merging from the smoothing close.
    const g = scene({ seed: 3 });
    const sea = scene({ slick: false, seed: 3 });
    for (const gx of [128, 172]) for (let y = 0; y < H; y++) for (let x = gx; x < gx + 5; x++) g.data[y * W + x] = sea.data[y * W + x];
    // small minimum area so the end pieces are counted, not dropped
    expect(detectSlicks(g, { mergeGapM: 0, minAreaKm2: 0.005, smoothCloseRadius: 1 }).slicks.length).toBe(3);
    const merged = detectSlicks(g, { minAreaKm2: 0.005, smoothCloseRadius: 1 });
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

  it("fills a slick solidly when its interior is lighter than its rim", () => {
    // A big slick (well over the old 51 px window) whose core is only 2 dB
    // darker than the sea: hysteresis grows from the dark rim into it, and
    // hole filling closes anything left.
    const g = scene({ slick: false, seed: 5 });
    const r = rng(99);
    for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
      const e = ((x - 150) / 110) ** 2 + ((y - 150) / 45) ** 2;
      if (e > 1) continue;
      const dbv = e > 0.75 ? -26 : -20; // dark rim, faint core
      g.data[y * W + x] = 10 ** (dbv / 10) * (0.6 + 0.8 * r());
    }
    const d = detectSlicks(g);
    expect(d.slicks).toHaveLength(1);
    let inside = 0, hit = 0;
    for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
      if (((x - 150) / 105) ** 2 + ((y - 150) / 40) ** 2 > 1) continue;
      inside++; if (d.labels[y * W + x]) hit++;
    }
    expect(hit / inside).toBeGreaterThan(0.97);
  });

  it("reports orientation, length and width of the slick", () => {
    const s = detectSlicks(scene()).slicks[0];
    // ellipse is 800 m E–W by 160 m N–S
    expect(Math.abs(s.orientationDeg - 90)).toBeLessThan(5);
    expect(s.lengthKm).toBeGreaterThan(0.7);
    expect(s.lengthKm).toBeLessThan(0.9);
    expect(s.widthKm).toBeGreaterThan(0.12);
    expect(s.widthKm).toBeLessThan(0.22);
  });

  it("penalises confidence by the scene's dark fraction", () => {
    const d = detectSlicks(scene());
    const s = d.slicks[0];
    expect(s.confidence).toBeCloseTo(confidenceOf(s.contrastDb, s.areaKm2, s.elongation, false) * (1 - d.darkFraction), 1);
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

describe("change detection (temporal baseline)", () => {
  /** Baseline dB grid: sea at -18 dB, optionally a persistent dark patch. */
  function baselineDb({ persistent = false, seaDb = -18, patchDb = -26 } = {}): Float32Array {
    const db = new Float32Array(W * H).fill(seaDb);
    if (persistent) {
      for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
        if (((x - 150) / 40) ** 2 + ((y - 150) / 8) ** 2 <= 1) db[y * W + x] = patchDb;
      }
    }
    return db;
  }

  it("drops a persistent dark feature that is already in the baseline", () => {
    const g = scene(); // transient slick at -26 dB
    g.baselineDb = baselineDb({ persistent: true }); // that same patch is dark historically
    expect(detectSlicks(g).slicks).toHaveLength(0);
  });

  it("keeps a transient slick that is absent from the baseline", () => {
    const g = scene();
    g.baselineDb = baselineDb({ persistent: false }); // clean historical sea
    const d = detectSlicks(g);
    expect(d.slicks).toHaveLength(1);
    expect(d.anomaly).toBeDefined();
    // ~8 dB darker than the baseline (-18) at the slick centre
    expect(d.anomaly![150 * W + 150]).toBeLessThan(-3);
  });

  it("ignores change detection when no baseline is supplied", () => {
    expect(detectSlicks(scene()).slicks).toHaveLength(1);
  });

  it("applies a configurable baseline drop threshold", () => {
    // Slick is only ~8 dB darker than the baseline; a 10 dB threshold drops it.
    const g = scene();
    g.baselineDb = baselineDb({ persistent: false });
    expect(detectSlicks(g, { baselineDropDb: 10 }).slicks).toHaveLength(0);
    expect(detectSlicks(g, { baselineDropDb: 3 }).slicks).toHaveLength(1);
  });
});
