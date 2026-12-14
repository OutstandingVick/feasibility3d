import type { NextRequest } from "next/server";
import { ensureSchema, getSpill, withClient } from "@/lib/server/db";
import { isAuthed, unauthenticated } from "@/lib/server/session";

export const dynamic = "force-dynamic";

function rangeFrom(m3: number | null | undefined, pct: number | null | undefined): [number | null, number | null] {
  if (m3 == null || pct == null) return [null, null];
  return [Math.round(m3 * (1 - pct / 100) * 10) / 10, Math.round(m3 * (1 + pct / 100) * 10) / 10];
}

export async function GET(req: NextRequest) {
  if (!isAuthed(req)) return unauthenticated();
  await ensureSchema();
  const spillId = req.nextUrl.searchParams.get("spill_id");
  const spill = spillId ? await withClient((c) => getSpill(c, spillId)) : null;
  const analysis = spill?.analysis ?? {};
  const leak = analysis.leak ?? {};
  const quant = analysis.quantification ?? {};
  const [lon, lat] = (leak.location_lonlat ?? [null, null]).slice(0, 2);
  const detected = leak.detected_at;
  const deadline = detected
    ? new Date(new Date(detected).getTime() + 24 * 3600 * 1000).toISOString().replace(/\.\d{3}Z$/, "Z")
    : null;
  return Response.json({
    draft: true,
    reference: `${spillId ?? "SPL-0001"}-A`,
    spill_id: spillId ?? "SPL-0001",
    pipeline: {
      id: analysis.pipeline_id ?? "",
      type: spill?.pipeline_info?.type ?? leak.pipeline_type ?? null,
      fluid: spill?.pipeline_info?.fluid ?? "crude oil",
      length_m: spill?.pipeline_info?.length_m ?? null,
      diameter_m: spill?.pipeline_info?.inner_diameter_m ?? null,
    },
    incident: {
      spill_began_utc: leak.estimated_start ?? null,
      detected_utc: detected ?? null,
      shut_in_utc: leak.shut_in_at ?? null,
      deadline_utc: deadline,
    },
    location: {
      distance_m: analysis.quantification ? leak.location_m ?? null : null,
      latitude: lat ?? null,
      longitude: lon ?? null,
      terrain: leak.terrain ?? null,
      uncertainty_m: analysis.quantification ? leak.location_uncertainty_m ?? null : null,
    },
    quantity: {
      volume_bbl: quant.volume_bbl ?? spill?.volume_bbl ?? null,
      volume_m3: quant.volume_m3 ?? spill?.volume_m3 ?? null,
      volume_range_m3: quant.volume_range_m3 ?? rangeFrom(spill?.volume_m3, spill?.uncertainty_pct),
      method: analysis.quantification
        ? "pressure/flow mass balance, feasibility3d-method v0.1"
        : spill?.nosdra ? "field method, calibrated to NOSDRA's reported volume (see assumptions)" : "",
      uncertainty_pct: quant.uncertainty_pct ?? spill?.uncertainty_pct ?? null,
    },
    cause: spill?.nosdra?.cause ?? "Under investigation — to be established at JIV",
    immediate_actions: leak.shut_in_at ? `Line shut in at ${leak.shut_in_at}` : "",
    integrity: {
      report_hash: analysis.report?.report_hash ?? "",
      input_hash: analysis.report?.input_hash ?? "",
    },
  });
}