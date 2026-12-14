import type { NextRequest } from "next/server";
import { ensureSchema, withClient } from "@/lib/server/db";
import { spillHashes } from "@/lib/server/hashes";
import { isAuthed, unauthenticated } from "@/lib/server/session";

export const dynamic = "force-dynamic";

/** Analysis hash, and the report hash over analysis + field entries when any exist. */
export async function GET(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  if (!isAuthed(req)) return unauthenticated();
  await ensureSchema();
  const { id } = await params;
  const h = await withClient((c) => spillHashes(c, id));
  if (!h) return Response.json({ error: "spill_not_found", message: "unknown spill id" }, { status: 404 });
  return Response.json(h);
}
