import { describe, expect, it } from "vitest";
import { estimateFlowlineLoss, netOilRate } from "../../lib/quantify/flowline";

describe("flowline (well → manifold) rate drop", () => {
  it("1,200 bbl/d gross at 40 % WC, 900 bbl/d after, over 12 h", () => {
    // pre net = 1200 × 0.6 = 720; post net = 900 × 0.6 = 540; drop 180 bbl/d × 0.5 d = 90 bbl
    const r = estimateFlowlineLoss({
      gross_rate_bbl_d: 1200,
      water_cut_pct: 40,
      gross_rate_after_bbl_d: 900,
      leak_start: "2026-11-03T06:00:00Z",
      leak_stop: "2026-11-03T18:00:00Z",
    });
    if ("fallback" in r) throw new Error("expected an estimate");
    expect(r.duration_h).toBe(12);
    expect(r.pre_net_bbl_d).toBeCloseTo(720, 10);
    expect(r.post_net_bbl_d).toBeCloseTo(540, 10);
    expect(r.best_bbl).toBeCloseTo(90, 6);
    expect(r.low_bbl).toBeCloseTo(67.5, 6); // −25 %
    expect(r.high_bbl).toBeCloseTo(112.5, 6); // +25 %
    expect(r.best_m3).toBeCloseTo(90 / 6.28981, 6);
  });

  it("uses the post-leak water cut when given", () => {
    // pre = 1000 × 0.5 = 500; post = 800 × 0.6 = 320; drop 180 × 1 d = 180 bbl
    const r = estimateFlowlineLoss({
      gross_rate_bbl_d: 1000,
      water_cut_pct: 50,
      gross_rate_after_bbl_d: 800,
      water_cut_after_pct: 60,
      leak_start: "2026-11-03T00:00:00Z",
      leak_stop: "2026-11-04T00:00:00Z",
    });
    if ("fallback" in r) throw new Error("expected an estimate");
    expect(r.best_bbl).toBeCloseTo(180, 6);
  });

  it("without a post-leak rate, falls back to meters if present, else the field method", () => {
    const base = { gross_rate_bbl_d: 1000, water_cut_pct: 30, leak_start: "2026-11-03T00:00:00Z", leak_stop: "2026-11-03T01:00:00Z" };
    expect(estimateFlowlineLoss({ ...base, has_meters: true })).toMatchObject({ fallback: "meter_mass_balance" });
    expect(estimateFlowlineLoss(base)).toMatchObject({ fallback: "field" });
  });

  it("rejects a stop time before the start", () => {
    expect(() =>
      estimateFlowlineLoss({ gross_rate_bbl_d: 1, water_cut_pct: 0, gross_rate_after_bbl_d: 0, leak_start: "2026-11-03T02:00:00Z", leak_stop: "2026-11-03T01:00:00Z" }),
    ).toThrow();
  });

  it("clamps water cut to 0–100 %", () => {
    expect(netOilRate(100, 150)).toBe(0);
    expect(netOilRate(100, -5)).toBe(100);
  });
});
