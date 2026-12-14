/**
 * Reconstruction simulator: a TypeScript port of engine/build_scenario.py and
 * engine/generate.py, parameterised so a real reported spill can be modelled
 * on a pipeline of its own size. Steady-state physics (Darcy–Weisbach with a
 * Swamee–Jain friction factor, a pump curve at the inlet, fixed terminal
 * pressure at the outlet, an orifice leak) give the flows during the leak;
 * the sensor feed is then one reading per minute: normal → leak → shut-in.
 *
 * Deterministic: a fixed-seed PRNG, so the same parameters always give the
 * same readings (and therefore the same analysis hash).
 */
import type { Scenario } from "./types";

export interface ReconstructionParams {
  name: string;
  pipelineId: string;
  type: "trunk_line" | "flow_line";
  terrain: "water" | "land";
  lengthM: number;
  diameterM: number;
  flowM3s: number;
  pInBar: number;
  pShutoffBar: number;
  holeMm: number;
  leakKm: number;
  /** Route [lon, lat] points; the leak point should lie on it. */
  route: [number, number][];
  routeNote: string;
  dataStart: string;
  leakStart: string;
  shutIn: string;
  dataEnd: string;
  noise: { pressure_bar_sd: number; flow_m3s_sd: number };
  seed: number;
}

const EPS = 4.5e-5;
const RHO = 850;
const MU = 0.01;
const CD = 0.61;
const BBL = 0.158987;
const ONSET_MIN = 2;
const SHUT_MIN = 10;
const STATIC_BAR = 2;
const DEMAND_SWING = 0.005;

const r = (x: number, d: number) => Math.round(x * 10 ** d) / 10 ** d;

function physics(p: ReconstructionParams) {
  const area = (Math.PI * p.diameterM ** 2) / 4;
  const pIn = p.pInBar * 1e5;
  const pShut = p.pShutoffBar * 1e5;
  const kPump = (pShut - pIn) / p.flowM3s ** 2;
  const ff = (q: number) => {
    const re = (RHO * (q / area) * p.diameterM) / MU;
    return 0.25 / Math.log10(EPS / (3.7 * p.diameterM) + 5.74 / re ** 0.9) ** 2;
  };
  const dp = (q: number, len: number) => (q <= 0 ? 0 : ff(q) * (len / p.diameterM) * RHO * (q / area) ** 2 / 2);
  const pOut = pIn - dp(p.flowM3s, p.lengthM);
  const x = p.leakKm * 1000;
  const hole = (Math.PI * (p.holeMm / 1000) ** 2) / 4;
  const state = (qIn: number) => {
    const pi = pShut - kPump * qIn ** 2;
    const pl = pi - dp(qIn, x);
    const ql = CD * hole * Math.sqrt((2 * Math.max(pl, 0)) / RHO);
    const qo = qIn - ql;
    return { err: pl - dp(qo, p.lengthM - x) - pOut, pi, pl, ql, qo };
  };
  let lo = p.flowM3s;
  let hi = p.flowM3s * 1.5;
  for (let i = 0; i < 200; i++) {
    const mid = (lo + hi) / 2;
    if (state(mid).err > 0) lo = mid;
    else hi = mid;
  }
  const qIn = (lo + hi) / 2;
  const s = state(qIn);
  return { pOut, leak: { q_in: qIn, q_out: s.qo, q_leak: s.ql, p_in: s.pi, p_leak: s.pl } };
}

/** Coordinate at distance x along the route (by segment-length share). */
function pointAt(route: [number, number][], x: number, length: number): [number, number] {
  const segs = route.slice(1).map((b, i) => Math.hypot(b[0] - route[i][0], b[1] - route[i][1]));
  let target = (x / length) * segs.reduce((a, b) => a + b, 0);
  for (let i = 0; i < segs.length; i++) {
    if (target <= segs[i]) {
      const f = target / segs[i];
      const [a, b] = [route[i], route[i + 1]];
      return [r(a[0] + f * (b[0] - a[0]), 5), r(a[1] + f * (b[1] - a[1]), 5)];
    }
    target -= segs[i];
  }
  return route[route.length - 1];
}

export function buildScenario(p: ReconstructionParams): Scenario & Record<string, unknown> {
  const { pOut, leak } = physics(p);
  const hours = (Date.parse(p.shutIn) - Date.parse(p.leakStart)) / 3.6e6;
  const vol = leak.q_leak * hours * 3600;
  const bar = (pa: number) => r(pa / 1e5, 3);
  return {
    name: p.name,
    method_version: "feasibility3d-method v0.1",
    pipeline: {
      id: p.pipelineId,
      type: p.type,
      note: "Reconstruction: line size and operating point assumed; see the scenario name.",
      length_m: p.lengthM,
      inner_diameter_m: p.diameterM,
      roughness_m: EPS,
      terrain_at_leak: p.terrain,
      route_lonlat: p.route,
      route_note: p.routeNote,
    },
    fluid: { name: "crude oil", density_kg_m3: RHO, viscosity_pa_s: MU },
    sensors: {
      inlet: { distance_m: 0, measures: ["pressure_bar", "flow_m3s"] },
      outlet: { distance_m: p.lengthM, measures: ["pressure_bar", "flow_m3s"] },
      sample_interval_s: 60,
      noise: p.noise,
    },
    normal_operation: {
      flow_m3s: p.flowM3s,
      flow_bbl_day: Math.round((p.flowM3s * 86400) / BBL),
      p_in_bar: p.pInBar,
      p_out_bar: bar(pOut),
      pump_shutoff_bar: p.pShutoffBar,
    },
    timeline: { data_start: p.dataStart, leak_start: p.leakStart, shut_in_after_jiv: p.shutIn, data_end: p.dataEnd },
    leak: {
      location_m: p.leakKm * 1000,
      location_lonlat: pointAt(p.route, p.leakKm * 1000, p.lengthM),
      hole_diameter_m: p.holeMm / 1000,
      discharge_coefficient: CD,
    },
    ground_truth: {
      during_leak: {
        q_in_m3s: r(leak.q_in, 5),
        q_out_m3s: r(leak.q_out, 5),
        q_leak_m3s: r(leak.q_leak, 5),
        p_in_bar: bar(leak.p_in),
        p_out_bar: bar(pOut),
        p_at_leak_bar: bar(leak.p_leak),
      },
      duration_hours: r(hours, 2),
      volume_released_m3: r(vol, 1),
      volume_released_bbl: Math.round(vol / BBL),
    },
  } as unknown as Scenario & Record<string, unknown>;
}

/** Small deterministic PRNG (mulberry32) with Box–Muller normals. */
function rng(seed: number) {
  let a = seed >>> 0;
  const u = () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  return (sd: number) => sd * Math.sqrt(-2 * Math.log(u() || 1e-12)) * Math.cos(2 * Math.PI * u());
}

const iso = (ms: number) => new Date(ms).toISOString().replace(/\.\d{3}Z$/, "Z");

/** One reading per minute: normal (with a small daily demand swing) → leak → shut-in. */
export function generateReadings(p: ReconstructionParams): string {
  const { pOut, leak } = physics(p);
  const gauss = rng(p.seed);
  const t0 = Date.parse(p.dataStart);
  const tLeak = Date.parse(p.leakStart);
  const tShut = Date.parse(p.shutIn);
  const normal = [p.pInBar, pOut / 1e5, p.flowM3s, p.flowM3s];
  const leaking = [leak.p_in / 1e5, pOut / 1e5, leak.q_in, leak.q_out];
  const stat = [STATIC_BAR, STATIC_BAR, 0, 0];
  const blend = (a: number[], b: number[], f: number) => a.map((v, i) => v + (b[i] - v) * Math.min(Math.max(f, 0), 1));
  const lines = ["timestamp,p_in_bar,p_out_bar,q_in_m3s,q_out_m3s"];
  for (let t = t0; t <= Date.parse(p.dataEnd); t += 60_000) {
    let s: number[];
    if (t < tLeak) {
      const k = 1 + DEMAND_SWING * Math.sin((2 * Math.PI * (t - t0)) / 3.6e6 / 24);
      s = [normal[0], normal[1], normal[2] * k, normal[3] * k];
    } else if (t < tShut) s = blend(normal, leaking, (t - tLeak) / 60_000 / ONSET_MIN);
    else s = blend(leaking, stat, (t - tShut) / 60_000 / SHUT_MIN);
    const v = s.map((x, i) =>
      i < 2 ? x + gauss(p.noise.pressure_bar_sd) : x === 0 ? 0 : Math.max(x + gauss(p.noise.flow_m3s_sd), 0),
    );
    lines.push(`${iso(t)},${v[0].toFixed(3)},${v[1].toFixed(3)},${v[2].toFixed(5)},${v[3].toFixed(5)}`);
  }
  return lines.join("\n") + "\n";
}
