import type { NextRequest } from "next/server";
import { readingsCsv, scenario } from "@/lib/engine/load";
import { analyze, verify } from "@/lib/engine/report";
import { ensureSchema, withClient } from "@/lib/server/db";
import { verifySpill } from "@/lib/server/hashes";
import { isAuthed, unauthenticated } from "@/lib/server/session";

export const dynamic = "force-dynamic";

/**
 * Re-run the method and check the hash is repeatable. With ?spill_id=, also
 * recompute that spill's analysis hash and, when it has field entries, its
 * report hash (analysis + field entries), each with its own result.
 */
export async function GET(req: NextRequest) {
  if (!isAuthed(req)) return unauthenticated();
  const first = analyze(readingsCsv, scenario);
  const second = analyze(readingsCsv, scenario);
  const repeatable = first.report.report_hash === second.report.report_hash && verify(first);
  const spillId = req.nextUrl.searchParams.get("spill_id");
  if (!spillId) return Response.json({ repeatable, report_hash: first.report.report_hash });
  await ensureSchema();
  const v = await withClient((c) => verifySpill(c, spillId));
  if (!v) return Response.json({ error: "spill_not_found", message: "unknown spill id" }, { status: 404 });
  return Response.json({ repeatable, report_hash: first.report.report_hash, ...v });
}
