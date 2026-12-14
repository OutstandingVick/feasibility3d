/**
 * Reconstruction parameters for the demo spills modelled from NOSDRA records.
 * NOSDRA reports the volume, place and dates, not the line's operating data,
 * so the line size, operating point and timing below are assumptions chosen
 * to be plausible for the facility; the hole size is sized so the engine's
 * estimate lands near the stated target. See scenario names for the caveats.
 */
import type { ReconstructionParams } from "../engine/simulate";

/** A straight route of `lengthKm` passing through `point` at `leakKm`, on a compass bearing. */
function lineThrough(point: [number, number], lengthKm: number, leakKm: number, bearingDeg: number): [number, number][] {
  const kmPerDegLat = 110.574;
  const kmPerDegLon = 111.32 * Math.cos((point[1] * Math.PI) / 180);
  const b = (bearingDeg * Math.PI) / 180;
  const at = (km: number): [number, number] => [
    +(point[0] + ((km - leakKm) * Math.sin(b)) / kmPerDegLon).toFixed(5),
    +(point[1] + ((km - leakKm) * Math.cos(b)) / kmPerDegLat).toFixed(5),
  ];
  return [at(0), at(lengthKm)];
}

/** SPL-0003 — NOSDRA 475249: target simulated volume ≈ 14 m³. */
export const DIEBU_CREEK: ReconstructionParams = {
  name: "Reconstruction of NOSDRA 475249 — 10\" Diebu Creek–Nun River Delivery Line (assumed 10\" × 20 km, leak at KM 12)",
  pipelineId: "SPDC-DCNR-10",
  type: "trunk_line",
  terrain: "water", // swamp: modelled with the water spreading model
  lengthM: 20_000,
  diameterM: 0.254,
  flowM3s: 0.04,
  pInBar: 40,
  pShutoffBar: 48,
  holeMm: 6.52,
  leakKm: 12,
  route: lineThrough([6.10277, 4.7523], 20, 12, 200),
  routeNote: "Assumed straight 20 km route through the NOSDRA coordinates. Not the real asset alignment.",
  dataStart: "2026-08-21T00:00:00Z",
  leakStart: "2026-08-23T05:00:00Z",
  shutIn: "2026-08-23T07:00:00Z",
  dataEnd: "2026-08-23T18:00:00Z",
  noise: { pressure_bar_sd: 0.01, flow_m3s_sd: 0.0002 },
  seed: 475249,
};

/** SPL-0005 — NOSDRA 466367: 24" × 30 km, leak at KM 18, target ≈ 392 m³. */
export const TRANS_RAMOS: ReconstructionParams = {
  name: "Reconstruction of NOSDRA 466367 — 24\" Trans Ramos pipeline at Odimodi (assumed 24\" × 30 km, leak at KM 18)",
  pipelineId: "REN-TRP-24",
  type: "trunk_line",
  terrain: "water",
  lengthM: 30_000,
  diameterM: 0.5842,
  flowM3s: 0.35,
  pInBar: 60,
  pShutoffBar: 72,
  holeMm: 18.14,
  leakKm: 18,
  route: lineThrough([5.3683667, 5.2999944], 30, 18, 120),
  routeNote: "Assumed straight 30 km route through the NOSDRA coordinates. Not the real asset alignment.",
  dataStart: "2026-04-19T00:00:00Z",
  leakStart: "2026-04-21T03:00:00Z",
  shutIn: "2026-04-21T09:00:00Z",
  dataEnd: "2026-04-21T20:00:00Z",
  noise: { pressure_bar_sd: 0.02, flow_m3s_sd: 0.001 },
  seed: 466367,
};
