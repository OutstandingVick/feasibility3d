import type { NextRequest } from "next/server";
import { ensureSchema, getFieldData, putFieldData, withClient } from "@/lib/server/db";
import { actorOrDefault, isAuthed, unauthenticated } from "@/lib/server/session";

export const dynamic = "force-dynamic";

/** Field measurements and recovery records for one spill. */
export async function GET(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  if (!isAuthed(req)) return unauthenticated();
  await ensureSchema();
  const { id } = await params;
  const row = await withClient((c) => getFieldData(c, id));
  return Response.json(row ?? { data: null, updated_at: null });
}

export async function PUT(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  if (!isAuthed(req)) return unauthenticated();
  await ensureSchema();
  const { id } = await params;
  const body = (await req.json().catch(() => null)) as {
    data?: { measurements?: unknown; recovery?: unknown };
    updated_at?: string;
  } | null;
  const d = body?.data;
  if (
    !d ||
    !Array.isArray(d.measurements) ||
    !Array.isArray(d.recovery) ||
    typeof body?.updated_at !== "string" ||
    Number.isNaN(Date.parse(body.updated_at)) ||
    JSON.stringify(d).length > 256_000
  ) {
    return Response.json({ error: "invalid_field_data" }, { status: 400 });
  }
  const saved = await withClient((c) =>
    putFieldData(c, id, { measurements: d.measurements, recovery: d.recovery }, body.updated_at!, actorOrDefault(req)),
  );
  return Response.json(saved);
}
