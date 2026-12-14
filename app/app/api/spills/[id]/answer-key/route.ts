import type { NextRequest } from "next/server";
import { ensureSchema, withClient } from "@/lib/server/db";
import { answerKey } from "@/lib/server/answerKey";
import { isAuthed, unauthenticated } from "@/lib/server/session";

export const dynamic = "force-dynamic";

/** The test answer key: simulated spills only, after the analysis is stored. */
export async function GET(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  if (!isAuthed(req)) return unauthenticated();
  await ensureSchema();
  const { id } = await params;
  const key = await withClient((c) => answerKey(c, id));
  if (!key) return Response.json({ error: "no_answer_key", message: "only simulated tests with a stored analysis have an answer key" }, { status: 404 });
  return Response.json(key);
}
