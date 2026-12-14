/**
 * PDF report builder (pdf-lib), content-equivalent to the Python reportlab
 * generators. Displayed numbers use round-half-up (44.15 -> 44.2); the hashed
 * engine values use half-even and are never re-rounded here.
 */
import { PDFDocument, StandardFonts, rgb, type PDFPage } from "pdf-lib";
import fontkit from "@pdf-lib/fontkit";
import type { NosdraInfo } from "../types";
import type { AnswerKey } from "./answerKey";
import { MARCELLUS_WOFF_BASE64 } from "./fonts/marcellus";
import type { FieldEntry } from "../quantify/entries";
import { quantificationSection, reportHash } from "../quantify/reportSection";
import { ANALYSIS_HASH_LABEL, REPORT_HASH_LABEL } from "../types";
import type { AnalyzeResponse } from "../engine/report";

const A4 = [595.28, 841.89] as const;
const M = 50; // margin

const C = {
  slate: rgb(0x16 / 255, 0x15 / 255, 0x14 / 255),
  body: rgb(0x3a / 255, 0x37 / 255, 0x33 / 255),
  muted: rgb(0x6f / 255, 0x6b / 255, 0x65 / 255),
  teal: rgb(0xa9 / 255, 0xba / 255, 0x78 / 255),
  red: rgb(0xb9 / 255, 0x4a / 255, 0x3c / 255),
  amber: rgb(0xc2 / 255, 0x8a / 255, 0x2c / 255),
  rule: rgb(0xe4 / 255, 0xe1 / 255, 0xda / 255),
};

function roundHalfUp(value: number, places = 0): number {
  return Number(Math.round(Number(value + "e" + places)) + "e-" + places);
}

function fmtNum(value: number, dp = 1): string {
  return roundHalfUp(value, dp).toLocaleString("en-US", {
    minimumFractionDigits: dp,
    maximumFractionDigits: dp,
  });
}

function fmtInt(value: number): string {
  return Math.round(value).toLocaleString("en-US");
}

function fmtUtc(iso: string | null | undefined): string {
  if (!iso) return "—";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return String(iso);
  const months = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${pad(d.getUTCDate())} ${months[d.getUTCMonth()]} ${d.getUTCFullYear()}, ${pad(
    d.getUTCHours(),
  )}:${pad(d.getUTCMinutes())} UTC`;
}

export class Report {
  private doc: PDFDocument;
  private page: PDFPage;
  private y: number;
  private fonts: {
    normal: Awaited<ReturnType<PDFDocument["embedFont"]>>;
    bold: Awaited<ReturnType<PDFDocument["embedFont"]>>;
    serif: Awaited<ReturnType<PDFDocument["embedFont"]>>;
    /** Fallback for headline text with a glyph Marcellus lacks. */
    serifFallback: Awaited<ReturnType<PDFDocument["embedFont"]>>;
  };
  private serifGlyphs: Set<number>;
  private fingerprint: string;

  private constructor(
    doc: PDFDocument,
    page: PDFPage,
    fonts: Report["fonts"],
    fingerprint: string,
  ) {
    this.doc = doc;
    this.page = page;
    this.y = A4[1] - M;
    this.fonts = fonts;
    this.fingerprint = fingerprint;
    this.serifGlyphs = new Set(fonts.serif.getCharacterSet());
  }

  static async create(fingerprint: string): Promise<Report> {
    const doc = await PDFDocument.create();
    doc.setTitle("Feasibility3D report");
    doc.setAuthor("Feasibility3D");
    const normal = await doc.embedFont(StandardFonts.Helvetica);
    const bold = await doc.embedFont(StandardFonts.HelveticaBold);
    doc.registerFontkit(fontkit);
    // Marcellus, the app's headline face, for titles and headings.
    const serif = await doc.embedFont(Buffer.from(MARCELLUS_WOFF_BASE64, "base64"), { subset: true });
    const serifFallback = await doc.embedFont(StandardFonts.TimesRoman);
    const page = doc.addPage([A4[0], A4[1]]);
    return new Report(doc, page, { normal, bold, serif, serifFallback }, fingerprint);
  }

  private ensureSpace(h: number) {
    if (this.y - h < M + 20) {
      this.page = this.doc.addPage([A4[0], A4[1]]);
      this.y = A4[1] - M;
    }
  }

  text(s: string, size = 9, color = C.body, font?: "normal" | "bold" | "serif") {
    // Standard PDF fonts are WinAnsi-encoded; map the few non-WinAnsi glyphs
    // the reports use to ASCII equivalents.
    const safe = s
      .replace(/\u2192/g, "->")
      .replace(/\u2014/g, "-")
      .replace(/\u2013/g, "-")
      .replace(/\u2026/g, "...")
      .replace(/\u2248/g, "~")
      .replace(/\u21d2/g, "=>")
      .replace(/[^\x00-\xFF]/g, "?");
    const f =
      font === "bold"
        ? this.fonts.bold
        : font === "serif"
          ? [...safe].every((ch) => this.serifGlyphs.has(ch.codePointAt(0)!))
            ? this.fonts.serif
            : this.fonts.serifFallback
          : this.fonts.normal;
    // Wrap at the page width so long lines (e.g. assumptions) stay on the page.
    const maxW = A4[0] - 2 * M;
    const lines: string[] = [];
    let line = "";
    for (const word of safe.split(" ")) {
      const next = line ? `${line} ${word}` : word;
      if (line && f.widthOfTextAtSize(next, size) > maxW) {
        lines.push(line);
        line = word;
      } else line = next;
    }
    lines.push(line);
    for (const l of lines) {
      this.ensureSpace(size + 4);
      this.page.drawText(l, { x: M, y: this.y, size, font: f, color });
      this.y -= size + 4;
    }
  }

  title(s: string) {
    this.text(s, 24, C.slate, "serif");
    this.y -= 4;
  }

  subtitle(s: string) {
    this.text(s, 9, C.muted);
  }

  heading(s: string) {
    this.y -= 6;
    this.text(s, 14, C.slate, "serif");
    this.page.drawLine({
      start: { x: M, y: this.y + 2 },
      end: { x: A4[0] - M, y: this.y + 2 },
      thickness: 0.6,
      color: C.rule,
    });
    this.y -= 6;
  }

  kv(label: string, value: string) {
    this.text(label, 8.5, C.body);
    this.text(value, 8.5, C.slate, "bold");
  }

  spacer(h = 8) {
    this.y -= h;
  }

  footer() {
    const pages = this.doc.getPages();
    const total = pages.length;
    pages.forEach((p, i) => {
      p.drawLine({
        start: { x: M, y: 30 },
        end: { x: A4[0] - M, y: 30 },
        thickness: 0.5,
        color: C.rule,
      });
      p.drawText(`Feasibility3D · feasibility3d-method v0.1 · Page ${i + 1} of ${total}`, {
        x: M,
        y: 20,
        size: 8,
        font: this.fonts.normal,
        color: C.muted,
      });
      p.drawText(this.fingerprint.replace("sha256:", "").slice(0, 12), {
        x: A4[0] - M - 60,
        y: 20,
        size: 8,
        font: this.fonts.normal,
        color: C.muted,
      });
    });
  }

  async finish(): Promise<Buffer> {
    this.footer();
    return Buffer.from(await this.doc.save());
  }
}

function header(r: Report, spillId: string, pipelineId: string, type: string, generated: string) {
  r.title("FEASIBILITY3D — Spill Report");
  r.subtitle(`${spillId} · ${pipelineId} · ${type} · generated ${generated}`);
  r.subtitle("Every spill found, measured and recorded.");
  r.spacer();
}

const SOURCE_TEXT: Record<string, string> = {
  simulated: "Simulated test",
  reconstruction: "Reconstruction (modelled from NOSDRA data)",
  nosdra: "NOSDRA record",
};

export async function spillReport(
  response: AnalyzeResponse,
  scenario: { pipeline: { length_m: number; type: string; id: string } },
  spillId = "SPL-0001",
  fieldEntries: FieldEntry[] = [],
  source?: { source: string; nosdra: NosdraInfo | null } | null,
  answer?: AnswerKey | null,
): Promise<Buffer> {
  const analysisHash = response.report?.report_hash ?? "";
  const fullHash = reportHash(analysisHash, fieldEntries);
  const liveEntries = fieldEntries.filter((e) => !e.deleted_at).length;
  const r = await Report.create(fullHash);
  header(
    r,
    spillId,
    response.pipeline_id,
    response.leak?.pipeline_type ?? scenario.pipeline.type,
    fmtUtc(response.report?.generated_at),
  );

  if (!response.detected) {
    r.heading("No spill detected");
    r.text(
      `The analyzer found no sustained flow imbalance on this pipeline. Baseline window: ${fmtUtc(
        response.baseline.window_start,
      )} → ${fmtUtc(response.baseline.window_end)}.`,
    );
    return r.finish();
  }

  const leak = response.leak!;
  const q = response.quantification;
  const qs = quantificationSection(response as unknown as Parameters<typeof quantificationSection>[0], fieldEntries);
  const calibratedSpill = !!source?.nosdra;

  if (source?.nosdra) {
    const n = source.nosdra;
    const b = (v: number) => fmtNum(v, v % 1 ? 2 : 0);
    r.heading("Calibrated to NOSDRA's reported volume");
    r.kv("Record", `${SOURCE_TEXT[source.source] ?? source.source} · NOSDRA ${n.nosdra_id}`);
    r.kv("Operator / facility", `${n.operator} · ${n.facility}`);
    r.kv("Place", `${n.lga} LGA, ${n.state} · ${fmtNum(n.lat, 5)}, ${fmtNum(n.lon, 5)}`);
    r.kv("Incident / JIV", `${n.incident_date}${n.jiv_date ? ` · JIV ${n.jiv_date}` : ""} · cause: ${n.cause}`);
    r.kv("NOSDRA reported volume", `${b(n.volume_bbl)} bbl`);
    if (qs.combined) {
      const c = qs.combined;
      const pct = fmtNum(((c.high_m3 - c.best_m3) / c.best_m3) * 100, 1);
      r.kv("Range under these assumptions", `${fmtInt(c.low_m3 * 6.28981)} – ${fmtInt(c.high_m3 * 6.28981)} bbl (±${pct}%) · ${c.method}`);
    }
    if (n.recovered_bbl != null) r.kv("NOSDRA recovered", `${b(n.recovered_bbl)} bbl${n.cleanup_completed ? ` · clean-up completed ${n.cleanup_completed}` : ""}`);
    r.text("Plausibility check - field team to confirm", 9, C.slate, "bold");
    if (n.calibration) r.text(n.calibration, 8.5, C.body);
    for (const a of n.assumptions ?? []) r.text(`- ${a}`, 8, C.muted);
    r.text("These inputs were chosen to reproduce the reported volume, so agreement with NOSDRA is by construction, not an independent check.", 8, C.muted);
    r.spacer();
  }

  // Summary box (four columns, rendered as stacked labels).
  r.heading("Summary");
  const calibrated = calibratedSpill && !!qs.combined;
  r.kv(
    "Volume released",
    calibrated
      ? `${fmtInt(qs.combined!.low_m3 * 6.28981)} - ${fmtInt(qs.combined!.high_m3 * 6.28981)} bbl (±${fmtNum(((qs.combined!.high_m3 - qs.combined!.best_m3) / qs.combined!.best_m3) * 100, 1)}%) · calibrated to NOSDRA's ${fmtNum(source!.nosdra!.volume_bbl, source!.nosdra!.volume_bbl % 1 ? 2 : 0)} bbl`
      : q
      ? `${fmtInt(q.volume_bbl)} bbl · ${fmtNum(q.volume_m3)} m³ · ±${q.uncertainty_pct}%`
      : qs.combined
        ? `${fmtInt(qs.combined.best_bbl)} bbl · ${fmtNum(qs.combined.best_m3)} m³ · ${qs.combined.method} (no meter data)`
        : "No estimate recorded",
  );
  r.kv("Location", q ? `KM ${fmtNum(leak.location_m / 1000, 2)} ±${fmtInt(leak.location_uncertainty_m)} m` : "NOSDRA coordinates");
  r.kv("Coordinates", `${fmtNum(leak.location_lonlat[0], 5)}, ${fmtNum(leak.location_lonlat[1], 5)}`);
  r.kv("Detected", fmtUtc(leak.detected_at));
  r.kv("Release duration", `${fmtNum(leak.duration_hours, 1)} h · shut in ${fmtUtc(leak.shut_in_at)}`);
  r.spacer();

  r.heading("Timeline");
  r.kv("Baseline window", `${fmtUtc(response.baseline.window_start)} → ${fmtUtc(response.baseline.window_end)}`);
  r.kv("Deviation began", fmtUtc(leak.estimated_start));
  r.kv("Detected", fmtUtc(leak.detected_at));
  r.kv("Line shut in", fmtUtc(leak.shut_in_at));
  r.spacer();

  r.heading("Quantification");
  if (q) {
    r.kv("Mean leak rate", `${fmtNum(q.leak_rate_m3s, 5)} m³/s`);
    r.kv("Volume (mass balance)", `${fmtNum(q.volume_m3)} m³`);
    r.kv("Steady-state cross-check", `${fmtNum(q.volume_steady_m3)} m³`);
    r.kv("Methods agree", `${q.methods_agree_pct}%`);
    r.kv("Pressure at leak", `${fmtNum(q.pressure_at_leak_bar, 2)} bar`);
    r.kv("Equivalent hole diameter", `${fmtNum(q.equivalent_hole_mm)} mm`);
    r.kv("Uncertainty", `±${q.uncertainty_pct}%`);
    r.kv("Volume range", `${fmtNum(q.volume_range_m3[0])} – ${fmtNum(q.volume_range_m3[1])} m³`);
  } else {
    r.text("No meter data for this facility: quantified with the field method(s) below.", 9, C.muted);
  }
  r.spacer();

  const vol = (v: number) => fmtNum(v, Math.abs(v) < 10 ? 2 : 1);
  r.text("Methods", 10, C.slate, "serif");
  for (const row of qs.rows) {
    r.text(`${row.method} · ${row.confidence} confidence`, 8.5, C.slate, "bold");
    if (row.inputs) r.text(`Inputs: ${row.inputs}`, 8, C.muted);
    r.text(
      calibratedSpill
        ? `Range ${vol(row.low_m3)} – ${vol(row.high_m3)} m³ (${fmtInt(row.low_m3 * 6.28981)} – ${fmtInt(row.high_m3 * 6.28981)} bbl) · calibrated to NOSDRA's reported volume`
        : `Range ${vol(row.low_m3)} – ${vol(row.high_m3)} m³ · best ${vol(row.best_m3)} m³ (${fmtInt(row.best_bbl)} bbl)`,
      8.5,
      C.body,
    );
  }
  r.spacer(4);
  if (qs.combined && calibratedSpill) {
    r.kv(
      "Range under the stated assumptions",
      `${fmtInt(qs.combined.low_m3 * 6.28981)} – ${fmtInt(qs.combined.high_m3 * 6.28981)} bbl · ${qs.combined.method} · calibrated to NOSDRA's reported volume`,
    );
  } else if (qs.combined) {
    r.kv(
      "Reconciled best estimate",
      `${fmtNum(qs.combined.best_m3)} m³ (${fmtInt(qs.combined.best_bbl)} bbl) · ${qs.combined.method}, highest confidence`,
    );
  }
  r.kv(
    "Methods disagree (> 50 %)",
    qs.disagree ? `Yes: up to ${qs.max_deviation_pct}% from the best estimate. Review the inputs.` : qs.rows.length > 1 ? `No (largest gap ${qs.max_deviation_pct}%)` : "Only one method recorded",
  );
  if (qs.recovery) {
    const rv = qs.recovery;
    r.kv(
      "Recovered vs remaining",
      `${fmtInt(rv.recovered_bbl)} bbl recovered (${fmtNum(rv.recovered_pct, 1)}%) · ${fmtInt(rv.remaining_bbl)} bbl remaining${rv.over_recovered ? " · more recovered than the best estimate" : ""}`,
    );
    for (const e of rv.entries) r.text(e, 8, C.muted);
  } else {
    r.kv("Recovered vs remaining", "No recovery recorded");
  }
  r.spacer();

  r.heading("Location");
  r.kv("Location along pipeline", q ? `KM ${fmtNum(leak.location_m / 1000, 2)} (±${fmtInt(leak.location_uncertainty_m)} m)` : "Not applicable: NOSDRA coordinates");
  r.kv("Coordinates (lon, lat)", `${fmtNum(leak.location_lonlat[0], 5)}, ${fmtNum(leak.location_lonlat[1], 5)}`);
  r.spacer();

  r.heading("Impact");
  const impact = response.impact;
  if (impact && impact.polygon_lonlat.length > 0) {
    r.kv("Terrain", impact.type);
    r.kv("Model", impact.model);
    r.kv("Hours modelled", `${impact.hours_modelled} h`);
    r.kv("Slick area", `${fmtNum((impact.slick_area_m2 ?? 0) / 1e6, 2)} km²`);
    r.kv("Slick radius", `${fmtInt(impact.slick_radius_m ?? 0)} m`);
    r.kv("Volume spread", `${fmtNum(impact.volume_spread_m3 ?? 0)} m³`);
  } else {
    r.text("Impact not modelled for this terrain.");
  }
  r.spacer();

  r.heading("Method & integrity");
  r.text(`Method version: ${response.report?.method_version ?? "feasibility3d-method v0.1"}`);
  r.text("Physics: Darcy-Weisbach (Swamee-Jain), gradient-intersection location, mass-balance volume, orifice-equation hole size, Fay spreading.");
  r.spacer();
  r.text("Input hash", 8.5, C.body, "bold");
  r.text(response.report?.input_hash ?? "");
  // Same labels as the app (Integrity card and tab).
  r.text(ANALYSIS_HASH_LABEL, 8.5, C.body, "bold");
  r.text(analysisHash);
  if (liveEntries > 0) {
    r.text(REPORT_HASH_LABEL, 8.5, C.body, "bold");
    r.text(fullHash);
    r.spacer();
    r.text(
      `The report hash covers the analysis hash and the ${liveEntries} field entr${liveEntries === 1 ? "y" : "ies"} above (values, who, when, entry hashes).`,
      8,
      C.muted,
    );
  } else {
    r.spacer();
  }
  r.text("Re-running feasibility3d-method v0.1 on the same input reproduces the analysis hash exactly.", 8, C.muted);

  if (answer) {
    // Appendix: read from the scenario after the analysis was stored; not part of any hash.
    r.spacer();
    r.heading("Appendix: Test validation");
    r.text(answer.label, 9, C.slate, "bold");
    const sign = (x: number) => (x > 0 ? "+" : "");
    r.kv("Leak location", `true ${fmtInt(answer.location.true_m)} m · estimated ${fmtInt(answer.location.estimated_m)} m (±${fmtInt(answer.location.uncertainty_m)} m) · off by ${fmtInt(answer.location.difference_m)} m`);
    r.kv("Volume released", `true ${fmtNum(answer.volume.true_m3)} m³ · estimated ${fmtNum(answer.volume.estimated_m3)} m³ · ${sign(answer.volume.difference_pct)}${fmtNum(answer.volume.difference_pct, 2)}%`);
    r.kv("Hole size", `true ${fmtNum(answer.hole.true_mm)} mm · estimated ${fmtNum(answer.hole.estimated_mm)} mm equivalent · ${sign(answer.hole.difference_mm)}${fmtNum(answer.hole.difference_mm)} mm`);
    r.kv("Leak start vs detection", `true start ${fmtUtc(answer.timing.true_start)} · detected ${fmtUtc(answer.timing.detected_at)} (${answer.timing.detection_delay_min} min) · estimated start off by ${answer.timing.start_error_min} min`);
    r.text("The answer key is not included in the analysis hash or the report hash.", 8, C.muted);
  }

  return r.finish();
}

export { fmtNum, fmtInt, fmtUtc, roundHalfUp };