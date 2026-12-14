"use client";

import { useState } from "react";
import { useAdminArea } from "@/lib/useAdminArea";
import { Info, MapPin } from "lucide-react";
import Link from "next/link";
import { ExpandButton } from "@/components/ExpandButton";
import { ExpandModal } from "@/components/ExpandModal";
import { evidenceUrl } from "@/lib/api";
import { verifySpillHashes, type HashResult } from "@/components/HashChecks";
import { ANALYSIS_HASH_LABEL, REPORT_HASH_LABEL } from "@/lib/types";
import { formatCoord, formatKm, roundHalfUp, toLatLng } from "@/lib/format";
import { tilePath } from "@/lib/tiles";
import { useOutsideClose } from "@/lib/useOutsideClose";
import type { AnalyzeResponse, EvidenceRecord, LonLat, ScenarioResponse } from "@/lib/types";

export interface SpillSnapshotProps {
  analysis: AnalyzeResponse;
  scenario: ScenarioResponse;
  spillId: string;
  evidence: EvidenceRecord[];
}

const REGION = "Bayelsa";
const TILE_ZOOM = 13;

function tilePosition(lon: number, lat: number) {
  const n = 2 ** TILE_ZOOM;
  const x = ((lon + 180) / 360) * n;
  const latRad = (lat * Math.PI) / 180;
  const y = ((1 - Math.log(Math.tan(latRad) + 1 / Math.cos(latRad)) / Math.PI) / 2) * n;
  return { tx: Math.floor(x), ty: Math.floor(y), fx: x - Math.floor(x), fy: y - Math.floor(y) };
}

function satelliteTileUrl(lon: number, lat: number): string {
  const { tx, ty } = tilePosition(lon, lat);
  return tilePath("satellite", TILE_ZOOM, tx, ty);
}

export function SpillSnapshot({ analysis, scenario, spillId, evidence }: SpillSnapshotProps) {
  const [infoOpen, setInfoOpen] = useState(false);
  const [infoPos, setInfoPos] = useState<{ top: number; left: number } | null>(null);
  const infoRef = useOutsideClose<HTMLDivElement>(() => setInfoOpen(false));
  const [expanded, setExpanded] = useState(false);
  const leak = analysis.leak;
  const images = evidence.filter((e) => e.content_type.startsWith("image/"));
  const hasEvidence = images.length > 0;

  const dot = !hasEvidence && leak
    ? (() => {
        const { fx, fy } = tilePosition(leak.location_lonlat[0], leak.location_lonlat[1]);
        return { x: fx * 100, y: fy * 100 };
      })()
    : null;

  const centerSrc = hasEvidence
    ? evidenceUrl(spillId, images[0].id)
    : leak
      ? satelliteTileUrl(leak.location_lonlat[0], leak.location_lonlat[1])
      : null;

  const terrain = leak?.terrain === "water" ? "Water" : "Land";
  const adminArea = useAdminArea(leak?.location_lonlat);

  const body = (
    <>
      <div className="mt-3 -mx-5 flex items-center justify-center gap-3 overflow-hidden py-1">
        <div className="relative h-[120px] w-[140px] shrink-0 overflow-hidden rounded-[14px]">
          {centerSrc ? (
            // eslint-disable-next-line @next/next/no-img-element -- map tile URL built at runtime; next/image adds nothing here
            <img src={centerSrc} alt="Spill" className="h-full w-full object-cover" />
          ) : (
            <div className="h-full w-full bg-surface2" />
          )}
          {dot && (
            <span
              className="absolute h-2.5 w-2.5 -translate-x-1/2 -translate-y-1/2 rounded-full bg-danger ring-2 ring-white"
              style={{ left: `${dot.x}%`, top: `${dot.y}%` }}
            />
          )}
        </div>
      </div>

      <div className="mt-3 text-[15px] font-medium text-text">
        {spillId} · {REGION}
      </div>
      <div className="mt-0.5 text-[11px] text-faint">
        {scenario.pipeline.type === "trunk_line" ? "Trunk line" : "Flow line"} · {terrain} ·{" "}
        {leak ? "Detected" : "—"}
      </div>

      {leak && (
        <div className="mt-3 grid grid-cols-3 gap-2">
          <Stat value={formatKm(leak.location_m)} label="Location" />
          <Stat value={`±${leak.location_uncertainty_m} m`} label="Uncertainty" />
          <Stat value={`${roundHalfUp(leak.duration_hours, 1)} h`} label="Duration" />
        </div>
      )}

      <div className="mt-3 flex items-end justify-between gap-3">
        <div className="flex items-center gap-2">
          <VerifyPill spillId={spillId} />
          <button
            type="button"
            aria-label="More info"
            aria-expanded={infoOpen}
            onClick={(e) => {
              if (infoOpen) {
                setInfoOpen(false);
              } else {
                const r = e.currentTarget.getBoundingClientRect();
                setInfoPos({ top: r.bottom + 6, left: Math.max(8, r.left - 120) });
                setInfoOpen(true);
              }
            }}
            className="icon-btn h-8 w-8"
          >
            <Info className="h-4 w-4" />
          </button>
        </div>
        <MiniMap route={scenario.pipeline.route_lonlat} leak={leak?.location_lonlat} />
      </div>

      {infoOpen && infoPos && leak && (
        <div
          ref={infoRef}
          className="fixed z-50 w-[260px] rounded-[12px] border border-border bg-surface p-3 shadow-lg"
          style={{ top: infoPos.top, left: infoPos.left }}
        >
          <div className="text-sm font-medium text-text">{spillId} · {REGION}</div>
          <dl className="mt-2 space-y-1.5 text-[13px]">
            <InfoRow label="Pipeline" value={`${scenario.pipeline.id} · ${scenario.pipeline.type === "trunk_line" ? "Trunk line" : "Flow line"}`} />
            <InfoRow label="State / LGA" value={adminArea} />
            <InfoRow label="Terrain" value={terrain} />
            <InfoRow label="Coordinates" value={`${formatCoord(leak.location_lonlat[1])}, ${formatCoord(leak.location_lonlat[0])}`} />
            <InfoRow label="Location" value={`${formatKm(leak.location_m)} (±${leak.location_uncertainty_m} m)`} />
            <InfoRow label="Duration" value={`${roundHalfUp(leak.duration_hours, 1)} h`} />
          </dl>
          <Link
            href={`/spills/${spillId}`}
            onClick={() => setInfoOpen(false)}
            className="mt-2.5 inline-block text-xs font-medium text-primary hover:underline"
          >
            Open spill record →
          </Link>
        </div>
      )}
    </>
  );

  return (
    <>
      <div data-card className="card flex h-full min-h-0 flex-col overflow-hidden">
        <div className="flex items-center justify-between">
          <div>
            <div className="eyebrow"><MapPin aria-hidden />Locate</div>
            <h2 className="card-title">Spill snapshot</h2>
          </div>
          <ExpandButton onClick={() => setExpanded(true)} />
        </div>
        {body}
      </div>
      <ExpandModal open={expanded} onClose={() => setExpanded(false)} title="Spill snapshot">
        {body}
      </ExpandModal>
    </>
  );
}

function InfoRow({ label, value }: { label: string; value: string }) {
  return (
    <div className="flex items-center justify-between gap-3">
      <dt className="text-faint">{label}</dt>
      <dd className="text-right text-text">{value}</dd>
    </div>
  );
}

function Stat({ value, label }: { value: string; label: string }) {
  return (
    <div className="min-w-0">
      <div className="whitespace-nowrap text-[15px] font-medium tabular-nums text-text">{value}</div>
      <div className="whitespace-nowrap text-[11px] text-faint">{label}</div>
    </div>
  );
}

function VerifyPill({ spillId }: { spillId: string }) {
  const [state, setState] = useState<HashResult | "idle">("idle");

  if (state === "idle") {
    return (
      <button
        type="button"
        onClick={async () => setState(await verifySpillHashes(spillId))}
        className="pill btn-primary font-medium transition-colors"
      >
        Verify
      </button>
    );
  }
  if (state === "error") return <span className="pill bg-danger/15 font-medium text-danger">Could not verify</span>;
  const tone = (ok: boolean) => (ok ? "bg-success/15 text-success" : "bg-danger/15 text-danger");
  return (
    <span className="flex flex-wrap items-center gap-1.5">
      <span className={`pill font-medium ${tone(state.analysis)}`} title={ANALYSIS_HASH_LABEL}>
        {state.report === null ? (state.analysis ? "Verified ✓" : "Mismatch ✗") : `Analysis ${state.analysis ? "✓" : "✗"}`}
      </span>
      {state.report !== null && (
        <span className={`pill font-medium ${tone(state.report)}`} title={REPORT_HASH_LABEL}>
          Report {state.report ? "✓" : "✗"}
        </span>
      )}
    </span>
  );
}

function MiniMap({ route, leak }: { route: LonLat[]; leak?: LonLat | null }) {
  const pts = route.map(toLatLng);
  const lats = pts.map((p) => p[0]);
  const lons = pts.map((p) => p[1]);
  const minLat = Math.min(...lats);
  const maxLat = Math.max(...lats);
  const minLon = Math.min(...lons);
  const maxLon = Math.max(...lons);
  const W = 110;
  const H = 70;
  const pad = 10;
  const project = (lat: number, lon: number): [number, number] => {
    const x = ((lon - minLon) / (maxLon - minLon || 1)) * (W - 2 * pad) + pad;
    const y = H - pad - ((lat - minLat) / (maxLat - minLat || 1)) * (H - 2 * pad);
    return [x, y];
  };
  const line = pts.map((p) => project(p[0], p[1]).join(",")).join(" ");
  const [lx, ly] = leak ? project(leak[1], leak[0]) : [0, 0];

  return (
    <svg
      width={W}
      height={H}
      viewBox={`0 0 ${W} ${H}`}
      className="shrink-0 overflow-hidden rounded-[12px] border border-border-soft"
      role="img"
      aria-label="Pipeline mini-map"
    >
      <rect x={0} y={0} width={W} height={H} fill="#F1F4EC" />
      <rect x={0} y={0} width={W} height={H} fill="url(#mm)" opacity={0.5} />
      <defs>
        <linearGradient id="mm" x1="0" y1="0" x2="1" y2="1">
          <stop offset="0%" stopColor="#DDEBE0" />
          <stop offset="100%" stopColor="#EAF3D8" />
        </linearGradient>
      </defs>
      <polyline points={line} fill="none" stroke="#111111" strokeWidth={2} opacity={0.7} />
      {pts.length > 0 && (
        <>
          <circle cx={project(pts[0][0], pts[0][1])[0]} cy={project(pts[0][0], pts[0][1])[1]} r={2.5} fill="#111111" />
          <circle cx={project(pts[pts.length - 1][0], pts[pts.length - 1][1])[0]} cy={project(pts[pts.length - 1][0], pts[pts.length - 1][1])[1]} r={2.5} fill="#111111" />
        </>
      )}
      {leak && <circle cx={lx} cy={ly} r={3.5} fill="#E5484D" stroke="#fff" strokeWidth={1} />}
    </svg>
  );
}