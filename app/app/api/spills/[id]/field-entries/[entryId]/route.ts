import type { NextRequest } from "next/server";
import { correctFieldEntry, deleteFieldEntry, ensureSchema, getFieldEntry, withClient } from "@/lib/server/db";
import { canChangeEntry, forbidden, identity, isAuthed, unauthenticated } from "@/lib/server/session";
import { validateEntry } from "@/lib/quantify/entries";

export const dynamic = "force-dynamic";

type Ctx = { params: Promise<{ id: string; entryId: string }> };

function readReason(body: { reason?: unknown } | null): string | null {
  const reason = typeof body?.reason === "string" ? body.reason.trim() : "";
  return reason.length < 3 || reason.length > 500 ? null : reason;
}

const reasonRequired = () =>
  Response.json({ error: "reason_required", message: "give a reason (3–500 characters)" }, { status: 400 });
const notFound = () => Response.json({ error: "entry_not_found", message: "unknown entry" }, { status: 404 });
const NOT_ALLOWED = "only a regulator, an admin or the person who recorded this entry can change it";

/** Soft delete with a reason: { reason }. The entry is kept and marked deleted. */
export async function DELETE(req: NextRequest, { params }: Ctx) {
  if (!isAuthed(req)) return unauthenticated();
  await ensureSchema();
  const { id, entryId } = await params;
  const reason = readReason(await req.json().catch(() => null));
  if (!reason) return reasonRequired();
  return withClient(async (c) => {
    const current = await getFieldEntry(c, id, entryId);
    if (!current) return notFound();
    if (!canChangeEntry(req, current.created_by)) return forbidden(NOT_ALLOWED);
    return Response.json(await deleteFieldEntry(c, id, entryId, reason, identity(req).actor));
  });
}

/**
 * Correct an entry: { reason, replacement: { id, kind, payload } }. Removes the
 * original with the reason and records the corrected copy in one step.
 */
export async function POST(req: NextRequest, { params }: Ctx) {
  if (!isAuthed(req)) return unauthenticated();
  await ensureSchema();
  const { id, entryId } = await params;
  const body = (await req.json().catch(() => null)) as
    | { reason?: unknown; replacement?: { id?: unknown; kind?: unknown; payload?: unknown } }
    | null;
  const reason = readReason(body);
  if (!reason) return reasonRequired();
  const rep = body?.replacement;
  if (typeof rep?.id !== "string" || !/^[A-Za-z0-9-]{8,64}$/.test(rep.id)) {
    return Response.json({ error: "invalid_entry", message: "replacement id must be 8–64 letters, digits or dashes" }, { status: 400 });
  }
  const problem = validateEntry(rep.kind, rep.payload);
  if (problem || JSON.stringify(rep.payload).length > 20_000) {
    return Response.json({ error: "invalid_entry", message: problem ?? "payload too large" }, { status: 400 });
  }
  return withClient(async (c) => {
    const current = await getFieldEntry(c, id, entryId);
    if (!current) return notFound();
    if (!canChangeEntry(req, current.created_by)) return forbidden(NOT_ALLOWED);
    try {
      const out = await correctFieldEntry(
        c, id, entryId, reason, { id: rep.id as string, kind: rep.kind as string, payload: rep.payload }, identity(req).actor,
      );
      return out ? Response.json(out, { status: 201 }) : notFound();
    } catch (e) {
      return Response.json({ error: "conflict", message: (e as Error).message }, { status: 409 });
    }
  });
}
