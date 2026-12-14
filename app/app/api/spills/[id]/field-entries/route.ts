import type { NextRequest } from "next/server";
import { createFieldEntry, ensureSchema, getSpill, listFieldEntries, withClient } from "@/lib/server/db";
import { actorOrDefault, isAuthed, unauthenticated } from "@/lib/server/session";
import { validateEntry } from "@/lib/quantify/entries";

export const dynamic = "force-dynamic";

/** List field entries; ?include_deleted=1 also returns soft-deleted ones. */
export async function GET(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  if (!isAuthed(req)) return unauthenticated();
  await ensureSchema();
  const { id } = await params;
  const all = req.nextUrl.searchParams.get("include_deleted") === "1";
  const entries = await withClient((c) => listFieldEntries(c, id, all));
  return Response.json({ spill_id: id, entries });
}

/** Create one entry: { id (uuid), kind, payload }. Idempotent on id. */
export async function POST(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  if (!isAuthed(req)) return unauthenticated();
  await ensureSchema();
  const { id } = await params;
  const body = (await req.json().catch(() => null)) as { id?: unknown; kind?: unknown; payload?: unknown } | null;
  const entryId = body?.id;
  if (typeof entryId !== "string" || !/^[A-Za-z0-9-]{8,64}$/.test(entryId)) {
    return Response.json({ error: "invalid_entry", message: "id must be 8–64 letters, digits or dashes" }, { status: 400 });
  }
  const problem = validateEntry(body?.kind, body?.payload);
  if (problem || JSON.stringify(body?.payload).length > 20_000) {
    return Response.json({ error: "invalid_entry", message: problem ?? "payload too large" }, { status: 400 });
  }
  return withClient(async (c) => {
    if (!(await getSpill(c, id))) {
      return Response.json({ error: "spill_not_found", message: "unknown spill id" }, { status: 404 });
    }
    try {
      const { entry, created } = await createFieldEntry(
        c, id, { id: entryId, kind: body!.kind as string, payload: body!.payload }, actorOrDefault(req),
      );
      return Response.json(entry, { status: created ? 201 : 200 });
    } catch (e) {
      return Response.json({ error: "conflict", message: (e as Error).message }, { status: 409 });
    }
  });
}
