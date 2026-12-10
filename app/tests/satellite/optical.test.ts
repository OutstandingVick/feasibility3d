import { describe, expect, it } from "vitest";
import {
  detectOpticalChange, ndvi, nbr, sclValid, sclValidFraction, meanAotValid,
  type OpticalImage,
} from "../../lib/engine/satellite/optical";
import type { BBox } from "../../lib/engine/satellite/geo";

describe("optical indices", () => {
  it("compute NDVI", () => {
    const red = new Float32Array([0.1, 0.3]);
    const nir = new Float32Array([0.5, 0.15]);
    const v = ndvi(red, nir);
    expect(v[0]).toBeCloseTo(0.667, 3);
    expect(v[1]).toBeCloseTo(-0.333, 3);
  });

  it("compute NBR", () => {
    const nir = new Float32Array([0.5, 0.15]);
    const swir = new Float32Array([0.2, 0.4]);
    const v = nbr(nir, swir);
    expect(v[0]).toBeCloseTo(0.4286, 3);
    expect(v[1]).toBeCloseTo(-0.4545, 3);
  });

  it("return NaN when the denominator is ~0", () => {
    const z = new Float32Array([0]);
    expect(Number.isNaN(ndvi(z, z)[0])).toBe(true);
    expect(Number.isNaN(nbr(z, z)[0])).toBe(true);
  });

  it("mask cloud / shadow / no-data SCL classes", () => {
    const scl = Uint8Array.from([4, 9, 3, 8, 10, 0, 1, 6]);
    expect([...sclValid(scl)]).toEqual([1, 0, 0, 0, 0, 0, 0, 1]);
  });

  it("measures the valid (non-cloud) pixel fraction", () => {
    // 5 usable of 8 pixels → 62.5%
    const scl = Uint8Array.from([4, 5, 6, 7, 2, 9, 3, 10]);
    expect(sclValidFraction(scl)).toBeCloseTo(0.625);
    expect(sclValidFraction(new Uint8Array([4, 4, 4, 4]))).toBe(1);
    expect(sclValidFraction(new Uint8Array([8, 9, 10, 3]))).toBe(0);
    expect(sclValidFraction(new Uint8Array([]))).toBe(0);
  });

  it("averages AOT over non-cloud pixels only", () => {
    const scl = Uint8Array.from([4, 4, 9, 4]);
    const aot = Float32Array.from([0.2, 0.4, 0.9, 0.6]);
    expect(meanAotValid(scl, aot)).toBeCloseTo(0.4);
    expect(Number.isNaN(meanAotValid(new Uint8Array([9, 8]), Float32Array.from([0.1, 0.2])))).toBe(true);
  });
});

describe("detectOpticalChange", () => {
  const W = 20, H = 20;
  const bbox: BBox = [6.9, 4.4, 6.92, 4.42];
  const point = { lat: 4.42, lon: 6.9 };

  function cleanImg(): OpticalImage {
    return {
      width: W, height: H, bbox: [...bbox], resolutionM: 10,
      blue: new Float32Array(W * H).fill(0.06),
      green: new Float32Array(W * H).fill(0.12),
      red: new Float32Array(W * H).fill(0.1),
      nir: new Float32Array(W * H).fill(0.5),
      swir: new Float32Array(W * H).fill(0.2),
      scl: new Uint8Array(W * H).fill(4),
    };
  }
  // defoliate / burn a rectangle: red & SWIR up, NIR down
  function burn(img: OpticalImage, x0: number, y0: number, x1: number, y1: number, clouded = false) {
    for (let y = y0; y < y1; y++) for (let x = x0; x < x1; x++) {
      const i = y * W + x;
      img.red[i] = 0.3; img.nir[i] = 0.15; img.swir[i] = 0.4;
      if (clouded) img.scl[i] = 9;
    }
  }

  it("flags a burned patch with area, centroid, distance and bearing", () => {
    const before = cleanImg();
    const after = cleanImg();
    burn(after, 8, 8, 12, 12); // 4x4 = 16 px
    const r = detectOpticalChange(before, after, { point });
    expect(r.regions).toHaveLength(1);
    expect(r.regions[0].pixels).toBe(16);
    expect(r.regions[0].areaKm2).toBeGreaterThan(0.15);
    expect(r.regions[0].areaKm2).toBeLessThan(0.22);
    expect(r.regions[0].distanceKm).toBeGreaterThan(0);
    expect(r.regions[0].bearingDeg).toBeGreaterThanOrEqual(0);
    expect(r.regions[0].bearingDeg).toBeLessThan(360);
    expect(r.mask[10 * W + 10]).toBe(1);
  });

  it("ignores unchanged vegetation", () => {
    const r = detectOpticalChange(cleanImg(), cleanImg(), { point });
    expect(r.regions).toHaveLength(0);
  });

  it("ignores pixels clouded in either scene", () => {
    const before = cleanImg();
    const after = cleanImg();
    burn(after, 8, 8, 12, 12, true); // burned but cloud-covered
    expect(detectOpticalChange(before, after, { point }).regions).toHaveLength(0);
  });

  it("drops regions below the minimum area", () => {
    const before = cleanImg();
    const after = cleanImg();
    burn(after, 10, 10, 11, 11); // single pixel
    expect(detectOpticalChange(before, after, { point }).regions).toHaveLength(0);
    expect(detectOpticalChange(before, after, { point, minAreaKm2: 0.001 }).regions).toHaveLength(1);
  });
});
