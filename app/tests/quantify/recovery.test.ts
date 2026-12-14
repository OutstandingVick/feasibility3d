import { describe, expect, it } from "vitest";
import { summariseRecovery } from "../../lib/quantify/recovery";

describe("recovered vs remaining", () => {
  it("28,880 bbl spilled, 5,000 + 2,220 bbl recovered → 7,220 / 21,660, 25 %", () => {
    const r = summariseRecovery(28880, [
      { recovered_bbl: 5000, start_date: "2026-11-06", method: "skimming" },
      { recovered_bbl: 2220, start_date: "2026-11-08", end_date: "2026-11-10", method: "vacuum_truck" },
    ]);
    expect(r.recovered_bbl).toBe(7220);
    expect(r.remaining_bbl).toBe(21660);
    expect(r.recovered_pct).toBeCloseTo(25, 10);
    expect(r.over_recovered).toBe(false);
  });

  it("caps remaining at 0 and flags over-recovery", () => {
    const r = summariseRecovery(100, [{ recovered_bbl: 120, start_date: "2026-11-06", method: "sorbents" }]);
    expect(r.remaining_bbl).toBe(0);
    expect(r.recovered_pct).toBe(100);
    expect(r.over_recovered).toBe(true);
  });

  it("no spill volume → 0 %", () => {
    expect(summariseRecovery(0, []).recovered_pct).toBe(0);
  });
});
