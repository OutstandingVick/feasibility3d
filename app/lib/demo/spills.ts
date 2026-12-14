/**
 * The demo's spills, seeded in order. SPL-0001 is the bundled simulated test
 * (unchanged); SPL-0002…0005 come from NOSDRA records (2026), either
 * reconstructed on the meter model or quantified with a field method.
 */
import { analyze, type AnalyzeResponse } from "../engine/report";
import { readingsCsv, scenario } from "../engine/load";
import { buildScenario, generateReadings } from "../engine/simulate";
import type { EntryKind } from "../quantify/entries";
import { DIEBU_CREEK, TRANS_RAMOS } from "./reconstructions";
import {
  NOSDRA_466367, NOSDRA_475249, NOSDRA_478027, NOSDRA_480322, recordAnalysis, type NosdraRecord, type SpillSource,
} from "./nosdra";

export interface DemoSpill {
  expectedId: string;
  source: SpillSource;
  nosdra: (NosdraRecord & { calibration: string; assumptions: string[] }) | null;
  analysis: () => AnalyzeResponse;
  inputs: { readingsCsv: string; scenario: unknown } | null;
  /** Status to walk to (detected → jiv → cleanup → closed). */
  status: "detected" | "jiv" | "cleanup" | "closed";
  entries: { id: string; kind: EntryKind; payload: unknown }[];
}

const recon = (p: typeof DIEBU_CREEK) => {
  const csv = generateReadings(p);
  const sc = buildScenario(p);
  return { analysis: () => analyze(csv, sc as never), inputs: { readingsCsv: csv, scenario: sc } };
};
const diebu = recon(DIEBU_CREEK);
const ramos = recon(TRANS_RAMOS);

export const DEMO_SPILLS: DemoSpill[] = [
  {
    expectedId: "SPL-0001",
    source: "simulated",
    nosdra: null,
    analysis: () => analyze(readingsCsv, scenario),
    inputs: { readingsCsv, scenario },
    status: "detected",
    entries: [],
  },
  {
    expectedId: "SPL-0002",
    source: "nosdra",
    nosdra: {
      ...NOSDRA_480322,
      calibration: "150 bbl ⇒ a 180 bbl/d net-oil drop (1,200 → 900 bbl/d gross at 40 % water cut) for 20 h",
      assumptions: [
        "No meter data on the flowline: quantified with the flowline rate-drop method.",
        "Assumed well test before the leak: 1,200 bbl/d gross at 40 % water cut (720 bbl/d net oil).",
        "Assumed rate during the leak: 900 bbl/d gross at the same water cut (540 bbl/d net), a 180 bbl/d loss.",
        "Assumed leak window: 30 Oct 06:00 to 31 Oct 02:00 UTC (20 h), closed before the JIV.",
        "Multiphase flow: ±25 % band.",
      ],
    },
    analysis: () =>
      recordAnalysis(NOSDRA_480322, {
        pipelineId: "SEPLAT-W27L-28T-FL", pipelineType: "flow_line",
        leakStart: "2026-10-30T06:00:00Z", leakStop: "2026-10-31T02:00:00Z",
      }),
    inputs: null,
    status: "jiv",
    entries: [
      {
        id: "seed-0002-flowline", kind: "flowline",
        payload: {
          gross_rate_bbl_d: 1200, water_cut_pct: 40, gor_scf_bbl: null,
          leak_start: "2026-10-30T06:00:00Z", leak_stop: "2026-10-31T02:00:00Z",
          gross_rate_after_bbl_d: 900, water_cut_after_pct: 40, has_meters: false,
        },
      },
    ],
  },
  {
    expectedId: "SPL-0003",
    source: "reconstruction",
    nosdra: {
      ...NOSDRA_475249,
      calibration: "88 bbl (14 m³) ⇒ a ≈6.5 mm equivalent hole on an assumed 10\" × 20 km line for 2 h",
      assumptions: [
        "Line modelled as 10\" (254 mm ID) × 20 km, 0.04 m³/s, 40 bar inlet; leak placed at KM 12 on a straight route through the NOSDRA point.",
        "Leak 05:00–07:00 UTC on 23 Aug, hole sized so the simulated volume is ≈ 14 m³ (88 bbl).",
        "Swamp terrain modelled with the water spreading model.",
      ],
    },
    analysis: diebu.analysis,
    inputs: diebu.inputs,
    status: "cleanup",
    entries: [
      { id: "seed-0003-recovery", kind: "recovery", payload: { recovered_bbl: 30, start_date: "2026-08-25", end_date: null, method: "skimming" } },
    ],
  },
  {
    expectedId: "SPL-0004",
    source: "nosdra",
    nosdra: {
      ...NOSDRA_478027,
      calibration: "704.5 bbl ⇒ 0.40 m penetration over 7,000 m² of fine sand/silt (40 L/m³)",
      assumptions: [
        "No meter data at the wellhead: quantified with the land (soil retention) method.",
        "Assumed impacted area 7,000 m², penetration depth 0.40 m, fine sand / silt (40 L/m³ retention).",
        "Soil volume 2,800 m³ × 40 L/m³ = 112 m³ (≈ 704 bbl), ±30 % on retention.",
      ],
    },
    analysis: () =>
      recordAnalysis(NOSDRA_478027, {
        pipelineId: "NDWEST-W14T-WH", pipelineType: "wellhead",
        leakStart: "2026-08-26T00:00:00Z", leakStop: null,
      }),
    inputs: null,
    status: "cleanup",
    entries: [
      { id: "seed-0004-land", kind: "land", payload: { area_m2: 7000, soil: "fine_sand_silt", depth_m: 0.4, retention_l_per_m3: null, reported_volume_m3: null } },
      { id: "seed-0004-recovery", kind: "recovery", payload: { recovered_bbl: 440.25, start_date: "2026-08-28", end_date: null, method: "manual_excavation" } },
    ],
  },
  {
    expectedId: "SPL-0005",
    source: "reconstruction",
    nosdra: {
      ...NOSDRA_466367,
      calibration: "2,466 bbl (392 m³) ⇒ a ≈18 mm equivalent hole at KM 18 on an assumed 24\" × 30 km line for 6 h",
      assumptions: [
        "Line modelled as 24\" (584 mm ID) × 30 km, 0.35 m³/s, 60 bar inlet; leak at KM 18 on a straight route through the NOSDRA point.",
        "Leak 03:00–09:00 UTC on 21 Apr, hole sized so the simulated volume is ≈ 392 m³.",
        "Swamp terrain modelled with the water spreading model.",
      ],
    },
    analysis: ramos.analysis,
    inputs: ramos.inputs,
    status: "closed",
    entries: [
      { id: "seed-0005-recovery", kind: "recovery", payload: { recovered_bbl: 1660, start_date: "2026-04-24", end_date: "2026-07-10", method: "skimming" } },
    ],
  },
];
