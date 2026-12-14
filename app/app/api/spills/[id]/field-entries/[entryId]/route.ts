import type { NextRequest } from "next/server";
import { deleteFieldEntry, ensureSchema, withClient } from "@/lib/server/db";
import { actorOrDefault, isAuthed, unauthenticated } from "@/lib/server/session";

export const dynamic = "force-dynamic";

/** Soft delete with a reason: { reason }. The entry is kept and marked deleted. */
export async function DELETE(
  req: NextRequest,
  { params }: { params: Promise<{ id: string; entryId: string }> },
) {
  if (!isAuthed(req)) return unauthenticated();
  await ensureSchema();
  const { id, entryId } = await params;
  const body = (await req.json().catch(() => null)) as { reason?: unknown } | null;
  const reason = typeof body?.reason === "string" ? body.reason.trim() : "";
  if (reason.length < 3 || reason.length > 500) {
    return Response.json({ error: "reason_required", message: "give a reason (3–500 characters)" }, { status: 400 });
  }
  const entry = await withClient((c) => deleteFieldEntry(c, id, entryId, reason, actorOrDefault(req)));
  if (!entry) return Response.json({ error: "entry_not_found", message: "unknown entry" }, { status: 404 });
  return Response.json(entry);
}
