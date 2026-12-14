import type { NextRequest } from "next/server";
import { readingsCsv, scenario } from "@/lib/engine/load";
import { analyze } from "@/lib/engine/report";
import { ensureSchema, getSpill, listFieldEntries, recordReport, withClient } from "@/lib/server/db";
import { spillHashes } from "@/lib/server/hashes";
import { answerKey } from "@/lib/server/answerKey";
import type { FieldEntry } from "@/lib/quantify/entries";
import { spillReport } from "@/lib/server/pdf";
import type { AnalyzeResponse } from "@/lib/engine/report";
import { actorOrDefault, isAuthed, unauthenticated } from "@/lib/server/session";

export const dynamic = "force-dynamic";

export async function GET(req: NextRequest) {
  if (!isAuthed(req)) return unauthenticated();
  await ensureSchema();
  const spillId = req.nextUrl.searchParams.get("spill_id");
  let response: AnalyzeResponse;
  let entries: FieldEntry[] = [];
  let source: Parameters<typeof spillReport>[4] = null;
  let answer: Parameters<typeof spillReport>[5] = null;
  if (spillId) {
    const spill = await withClient((c) => getSpill(c, spillId));
    if (!spill?.analysis) {
      return Response.json({ error: "spill_not_found", message: "unknown spill id" }, { status: 404 });
    }
    response = spill.analysis as AnalyzeResponse;
    entries = await withClient((c) => listFieldEntries(c, spillId));
    source = { source: spill.source, nosdra: spill.nosdra };
    answer = await withClient((c) => answerKey(c, spillId));
  } else {
    response = analyze(readingsCsv, scenario);
  }
  const pdf = await spillReport(response, scenario, spillId ?? undefined, entries, source, answer);
  if (spillId) {
    // Keep what was issued: the PDF and the hashes it printed, so Verify can compare later.
    await withClient(async (c) =>
      recordReport(c, "spill", { spill_id: spillId, pipeline_id: null, from: null, to: null }, pdf, actorOrDefault(req), await spillHashes(c, spillId)),
    );
  }
  return new Response(pdf as unknown as BodyInit, {
    headers: {
      "Content-Type": "application/pdf",
      "Content-Disposition": `attachment; filename="feasibility3d-spill-report-${spillId ?? "SPL-0001"}.pdf"`,
    },
  });
}