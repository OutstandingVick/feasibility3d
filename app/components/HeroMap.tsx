"use client";

import { MapContainer, Circle, CircleMarker, Marker, Polyline, Polygon, TileLayer, useMap } from "react-leaflet";
import { DEMO_MODE } from "@/lib/demoMode";
import { useCallback, useEffect, useMemo, useState } from "react";
import L from "leaflet";
import Link from "next/link";
import { getSpills } from "@/lib/api";
import {
  Clock,
  Crosshair,
  Droplets,
  Gauge,
  Layers,
  MapPin,
  Maximize2,
  Play,
  Route,
  Target,
  Waves,
  X,
} from "lucide-react";
import { formatBbl, formatKm, formatNumber, roundHalfUp, toLatLng } from "@/lib/format";
import { MapErrorBoundary } from "@/components/MapErrorBoundary";
import { BoundaryLayers } from "@/components/BoundaryLayers";
import { useOutsideClose } from "@/lib/useOutsideClose";
import { tileUrl, ATTRIBUTION, MAX_NATIVE_ZOOM } from "@/lib/tiles";
import type { AnalyzeResponse, ScenarioResponse, SpillSummary } from "@/lib/types";
import { SpillLegend, SpillMarkers } from "@/components/SpillMarkers";

const ROUTE_COLOR = "#ffffff";
const RING = "#111111";
type Basemap = "satellite" | "street";

interface LayerState {
  pipeline: boolean;
  leak: boolean;
  slick: boolean;
  sensors: boolean;
  states: boolean;
  lgas: boolean;
  spills: boolean;
}

function AutoFit({ bounds }: { bounds: [number, number][] }) {
  const map = useMap();
  useEffect(() => {
    if (bounds.length < 2) return;
    let raf = 0;
    const fit = () => {
      window.cancelAnimationFrame(raf);
      raf = window.requestAnimationFrame(() => {
        map.invalidateSize();
        map.fitBounds(L.latLngBounds(bounds), {
          paddingTopLeft: [220, 32],
          paddingBottomRight: [32, 96],
        });
      });
    };
    fit();
    const container = map.getContainer();
    const ro = new ResizeObserver(fit);
    ro.observe(container);
    return () => {
      window.cancelAnimationFrame(raf);
      ro.disconnect();
    };
  }, [map, bounds]);
  return null;
}

function MapRefCapture({ onMap }: { onMap: (map: L.Map) => void }) {
  const map = useMap();
  useEffect(() => {
    onMap(map);
  }, [map, onMap]);
  return null;
}

function MapLayers({
  analysis,
  scenario,
  basemap,
  layers,
}: {
  analysis: AnalyzeResponse;
  scenario: ScenarioResponse;
  basemap: Basemap;
  layers: LayerState;
}) {
  const routeLatLng = useMemo(
    () => scenario.pipeline.route_lonlat.map(toLatLng),
    [scenario.pipeline.route_lonlat],
  );
  const leak = useMemo(
    () => (analysis.leak ? toLatLng(analysis.leak.location_lonlat) : null),
    [analysis.leak],
  );
  const uncertaintyM = analysis.leak?.location_uncertainty_m;
  const impactPolygon = analysis.impact?.polygon_lonlat;
  const slickPolygon = useMemo(
    () => (impactPolygon?.length ? impactPolygon.map(toLatLng) : null),
    [impactPolygon],
  );

  const inletIcon = useMemo(
    () =>
      L.divIcon({
        className: "",
        html: `<svg width="16" height="16" viewBox="0 0 16 16"><polygon points="8,2 14,14 2,14" fill="${ROUTE_COLOR}" stroke="${RING}" stroke-opacity="0.4" stroke-width="2"/></svg>`,
        iconSize: [16, 16],
        iconAnchor: [8, 8],
      }),
    [],
  );
  const outletIcon = useMemo(
    () =>
      L.divIcon({
        className: "",
        html: `<svg width="18" height="18" viewBox="0 0 18 18"><polygon points="3,3 15,9 3,15 6,9" fill="${ROUTE_COLOR}" stroke="${RING}" stroke-opacity="0.4" stroke-width="2"/></svg>`,
        iconSize: [18, 18],
        iconAnchor: [9, 9],
      }),
    [],
  );
  const leakIcon = useMemo(
    () =>
      L.divIcon({
        className: "",
        html: '<div class="leak-pulse"></div>',
        iconSize: [16, 16],
        iconAnchor: [8, 8],
      }),
    [],
  );

  const interior = routeLatLng.slice(1, -1);

  const fitBounds = useMemo(() => {
    const pts: [number, number][] = [...routeLatLng];
    if (leak) pts.push(leak);
    if (slickPolygon) pts.push(...slickPolygon);
    return pts;
  }, [routeLatLng, leak, slickPolygon]);

  return (
    <>
      <TileLayer
        url={tileUrl(basemap)}
        attribution={ATTRIBUTION[basemap]}
        maxNativeZoom={MAX_NATIVE_ZOOM}
        maxZoom={19}
        className="map-tiles"
      />
      <AutoFit bounds={fitBounds} />
      <BoundaryLayers states={layers.states} lgas={layers.lgas} />

      {layers.pipeline && routeLatLng.length > 1 && (
        <Polyline positions={routeLatLng} pathOptions={{ color: ROUTE_COLOR, weight: 3, opacity: 0.95 }} />
      )}

      {layers.pipeline &&
        interior.map((pt, i) => (
          <CircleMarker
            key={i}
            center={pt}
            radius={7}
            pathOptions={{ color: RING, opacity: 0.4, weight: 3, fillColor: ROUTE_COLOR, fillOpacity: 1 }}
          />
        ))}

      {layers.sensors && routeLatLng.length > 0 && (
        <>
          <Marker position={routeLatLng[0]} icon={inletIcon} />
          <Marker position={routeLatLng[routeLatLng.length - 1]} icon={outletIcon} />
        </>
      )}

      {layers.leak && leak && (
        <>
          {typeof uncertaintyM === "number" && uncertaintyM > 0 && (
            <Circle
              center={leak}
              radius={uncertaintyM}
              pathOptions={{ color: "#F5A524", dashArray: "6 4", fill: false, weight: 2 }}
            />
          )}
          <Marker position={leak} icon={leakIcon} />
        </>
      )}

      {layers.slick && slickPolygon && (
        <Polygon
          positions={slickPolygon}
          pathOptions={{ color: "#E5484D", weight: 1, fillColor: "#E5484D", fillOpacity: 0.3 }}
        />
      )}
    </>
  );
}

function GlassInfoCard({ analysis, spillId }: { analysis: AnalyzeResponse; spillId?: string | null }) {
  const leak = analysis.leak!;
  const q = analysis.quantification!;
  const impact = analysis.impact;
  const detectMinutes = Math.round(
    (Date.parse(leak.detected_at) - Date.parse(leak.estimated_start)) / 60000,
  );
  const slickKm2 = impact ? (impact.slick_area_m2 ?? 0) / 1e6 : 0;

  return (
    <div className="absolute left-4 top-4 z-20 w-[220px] rounded-[12px] bg-white/78 p-3 shadow-sm backdrop-blur-md">
      <div className="flex items-start justify-between gap-2">
        <div className="text-[13px] font-semibold text-text">
          {formatKm(leak.location_m)} · {analysis.pipeline_id}
        </div>
        <button type="button" aria-label="Expand map" className="text-faint hover:text-text">
          <Maximize2 className="h-3.5 w-3.5" />
        </button>
      </div>

      <div className="mt-2 space-y-1.5">
        <div className="flex items-center gap-1.5 text-xs text-muted">
          <Droplets className="h-3 w-3 shrink-0 text-faint" />
          {formatBbl(q.volume_bbl)} bbl released (±{q.uncertainty_pct}%)
        </div>
        <div className="flex items-center gap-1.5 text-xs text-muted">
          <Clock className="h-3 w-3 shrink-0 text-faint" />
          Detected {detectMinutes} min after deviation
        </div>
        <div className="flex items-center gap-1.5 text-xs text-muted">
          <Crosshair className="h-3 w-3 shrink-0 text-faint" />
          Hole ≈ {roundHalfUp(q.equivalent_hole_mm, 0)} mm · {formatNumber(q.pressure_at_leak_bar, 2)} bar at breach
        </div>
        <div className="flex items-center gap-1.5 text-xs text-muted">
          <Waves className="h-3 w-3 shrink-0 text-faint" />
          Slick {formatNumber(slickKm2, 2)} km² after {impact?.hours_modelled ?? 6} h ({leak.terrain})
        </div>
      </div>

      {spillId && (
        <Link
          href={`/spills/${spillId}`}
          aria-label="Open spill detail"
          className="mt-2 flex h-7 w-7 items-center justify-center rounded-full bg-text text-sm text-white transition-colors hover:bg-text/80"
        >
          +
        </Link>
      )}
    </div>
  );
}

function ToolbarButton({
  active,
  onClick,
  label,
  children,
}: {
  active: boolean;
  onClick: () => void;
  label: string;
  children: React.ReactNode;
}) {
  return (
    <button
      type="button"
      aria-label={label}
      aria-pressed={active}
      onClick={onClick}
      className={`flex h-12 w-12 items-center justify-center rounded-[10px] transition-colors ${
        active ? "bg-primary text-text shadow-[inset_0_0_0_1px_var(--color-primary-dark)]" : "text-muted hover:bg-surface2 hover:text-text"
      }`}
    >
      {children}
    </button>
  );
}

export interface HeroMapProps {
  analysis: AnalyzeResponse;
  scenario: ScenarioResponse;
  spillId?: string | null;
  onRunAnalysis?: () => Promise<AnalyzeResponse | null>;
  height?: number | string;
}

export function HeroMap({ analysis, scenario, spillId, onRunAnalysis, height = "100%" }: HeroMapProps) {
  const [basemap, setBasemap] = useState<Basemap>("satellite");
  const [expanded, setExpanded] = useState(false);
  const [map, setMap] = useState<L.Map | null>(null);
  const [focusedOnLeak, setFocusedOnLeak] = useState(false);
  const [layers, setLayers] = useState<LayerState>({
    spills: true,
    pipeline: true,
    leak: true,
    slick: true,
    sensors: true,
    states: true,
    lgas: true,
  });
  const routeLatLng = scenario.pipeline.route_lonlat.map(toLatLng);
  const center = routeLatLng[0] ?? [4.8, 6.2];

  const leakBounds = useMemo(() => {
    const pts: [number, number][] = [];
    if (analysis.leak) pts.push(toLatLng(analysis.leak.location_lonlat));
    if (analysis.impact?.polygon_lonlat?.length) {
      pts.push(...analysis.impact.polygon_lonlat.map(toLatLng));
    }
    return pts;
  }, [analysis]);

  function toggleLayer(key: keyof LayerState) {
    setLayers((prev) => ({ ...prev, [key]: !prev[key] }));
  }

  function toggleZoom() {
    if (!map) return;
    const next = !focusedOnLeak;
    setFocusedOnLeak(next);
    const pts = next ? leakBounds : routeLatLng;
    if (pts.length > 0) {
      map.flyToBounds(L.latLngBounds(pts), { padding: [40, 40], duration: 0.6 });
    }
  }

  const [toast, setToast] = useState<string | null>(null);
  const [spillPts, setSpillPts] = useState<[number, number][]>([]);
  const onSpillsLoaded = useCallback((list: SpillSummary[]) => {
    setSpillPts(list.filter((s) => s.location_lat != null && s.location_lon != null).map((s) => [s.location_lat!, s.location_lon!]));
  }, []);

  const [allView, setAllView] = useState(false);
  /** First press: zoom out to fit every spill. Second press: hide the markers. Third: show again. */
  function toggleAllSpills() {
    if (layers.spills && allView) {
      setLayers((prev) => ({ ...prev, spills: false }));
      setAllView(false);
      return;
    }
    setLayers((prev) => ({ ...prev, spills: true }));
    if (map && spillPts.length > 1) map.flyToBounds(L.latLngBounds(spillPts), { padding: [60, 60], duration: 0.6 });
    setAllView(true);
  }

  const handleRunAnalysis = useCallback(async () => {
    try {
      const before = new Set((await getSpills()).map((s) => s.id));
      const result = await onRunAnalysis?.();
      const id = result?.spill_id;
      if (id) {
        const isNew = !before.has(id);
        setToast(isNew ? `Saved as ${id}` : `Identical result — already recorded as ${id}`);
      }
    } catch {
      setToast("Analysis failed — is the engine running?");
    }
    window.setTimeout(() => setToast(null), 4000);
  }, [onRunAnalysis]);

  useEffect(() => {
    function onKey(e: KeyboardEvent) {
      const tag = (e.target as HTMLElement | null)?.tagName;
      if (tag === "INPUT" || tag === "TEXTAREA") return;
      if (e.key === "r" || e.key === "R") handleRunAnalysis();
    }
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [handleRunAnalysis]);

  return (
    <div className="relative h-full w-full overflow-hidden">
      <MapErrorBoundary>
        <MapContainer
          center={center}
          zoom={11}
          zoomSnap={0.25}
          zoomControl={false}
          style={{ height, width: "100%" }}
          className="z-0"
        >
          <MapLayers analysis={analysis} scenario={scenario} basemap={basemap} layers={layers} />
          {layers.spills && <SpillMarkers onLoaded={onSpillsLoaded} />}
          <MapRefCapture onMap={setMap} />
        </MapContainer>
      </MapErrorBoundary>

      <div className="absolute right-4 top-4 z-20 flex flex-col gap-2">
        <LayersMenu
          basemap={basemap}
          onBasemap={setBasemap}
          states={layers.states}
          lgas={layers.lgas}
          onToggle={toggleLayer}
        />
        <button
          type="button"
          aria-label="Expand map"
          onClick={() => setExpanded(true)}
          className="flex h-10 w-10 items-center justify-center rounded-full bg-white text-text shadow-md transition-colors hover:bg-surface2"
        >
          <Maximize2 className="h-[18px] w-[18px]" />
        </button>
      </div>

      <button
        data-zoom-leak
        type="button"
        aria-label="Zoom to leak"
        onClick={toggleZoom}
        className="absolute bottom-4 left-4 z-20 flex h-14 w-14 items-center justify-center rounded-full bg-white text-text shadow-md transition-colors hover:bg-surface2"
      >
        <Crosshair className="h-6 w-6" />
      </button>

      <div data-map-toolbar className="absolute bottom-4 left-1/2 z-20 flex -translate-x-1/2 items-center gap-1 rounded-[14px] bg-white p-1.5 shadow-md">
        <ToolbarButton active={layers.pipeline} onClick={() => toggleLayer("pipeline")} label="Pipeline">
          <Route className="h-5 w-5" />
        </ToolbarButton>
        <ToolbarButton active={layers.leak} onClick={() => toggleLayer("leak")} label="Leak and uncertainty">
          <Target className="h-5 w-5" />
        </ToolbarButton>
        <ToolbarButton active={layers.slick} onClick={() => toggleLayer("slick")} label="Slick">
          <Droplets className="h-5 w-5" />
        </ToolbarButton>
        <ToolbarButton active={layers.sensors} onClick={() => toggleLayer("sensors")} label="Sensors">
          <Gauge className="h-5 w-5" />
        </ToolbarButton>
        <ToolbarButton active={layers.spills} onClick={toggleAllSpills} label="All spills">
          <MapPin className="h-5 w-5" />
        </ToolbarButton>
        {!DEMO_MODE && (
          <ToolbarButton active={false} onClick={handleRunAnalysis} label="Run analysis">
            <Play className="h-5 w-5" />
          </ToolbarButton>
        )}
      </div>

      {layers.spills && (
        <div className="absolute bottom-20 left-4 z-20">
          <SpillLegend />
        </div>
      )}

      {toast && (
        <div className="absolute bottom-20 left-1/2 z-30 -translate-x-1/2 rounded-[10px] bg-text px-4 py-2 text-sm text-white shadow-lg">
          {toast}
        </div>
      )}

      {analysis.leak && analysis.quantification && (
        <GlassInfoCard analysis={analysis} spillId={spillId} />
      )}

      {expanded && (
        <div className="fixed inset-0 z-50 bg-bg">
          <MapErrorBoundary>
            <MapContainer
              center={center}
              zoom={11}
              zoomSnap={0.25}
              zoomControl={false}
              style={{ height: "100vh", width: "100vw" }}
            >
              <MapLayers analysis={analysis} scenario={scenario} basemap={basemap} layers={layers} />
              {layers.spills && <SpillMarkers />}
            </MapContainer>
          </MapErrorBoundary>
          <button
            type="button"
            aria-label="Close full screen"
            onClick={() => setExpanded(false)}
            className="absolute right-4 top-4 z-10 flex h-10 w-10 items-center justify-center rounded-full bg-white text-text shadow-md hover:bg-surface2"
          >
            <X className="h-5 w-5" />
          </button>
        </div>
      )}
    </div>
  );
}
function LayersMenu({
  basemap,
  onBasemap,
  states,
  lgas,
  onToggle,
}: {
  basemap: Basemap;
  onBasemap: (b: Basemap) => void;
  states: boolean;
  lgas: boolean;
  onToggle: (key: "states" | "lgas") => void;
}) {
  const [open, setOpen] = useState(false);
  const ref = useOutsideClose<HTMLDivElement>(useCallback(() => setOpen(false), []));
  const row = "flex w-full items-center justify-between gap-3 rounded-[8px] px-2 py-1.5 text-left text-[13px] text-text hover:bg-surface2";
  return (
    <div ref={ref} className="relative">
      <button
        type="button"
        aria-label="Map layers"
        aria-expanded={open}
        onClick={() => setOpen((o) => !o)}
        className="flex h-10 w-10 items-center justify-center rounded-full bg-white text-text shadow-md transition-colors hover:bg-surface2"
      >
        <Layers className="h-[18px] w-[18px]" />
      </button>
      {open && (
        <div className="absolute right-12 top-0 w-[190px] rounded-[12px] border border-border bg-surface p-1.5 shadow-lg">
          <div className="px-2 pb-1 pt-1 text-[11px] font-medium uppercase tracking-[0.08em] text-faint">Basemap</div>
          {(["satellite", "street"] as const).map((b) => (
            <button key={b} type="button" role="menuitemradio" aria-checked={basemap === b} onClick={() => onBasemap(b)} className={row}>
              {b === "satellite" ? "Satellite" : "Street"}
              {basemap === b && <span aria-hidden>✓</span>}
            </button>
          ))}
          <div className="px-2 pb-1 pt-2 text-[11px] font-medium uppercase tracking-[0.08em] text-faint">Boundaries</div>
          {([["states", "State borders", states], ["lgas", "LGA borders", lgas]] as const).map(([k, label, on]) => (
            <button key={k} type="button" role="menuitemcheckbox" aria-checked={on} onClick={() => onToggle(k)} className={row}>
              {label}
              <span aria-hidden className={`h-4 w-7 rounded-full p-0.5 transition-colors ${on ? "bg-text" : "bg-surface3"}`}>
                <span className={`block h-3 w-3 rounded-full bg-white transition-transform ${on ? "translate-x-3" : ""}`} />
              </span>
            </button>
          ))}
        </div>
      )}
    </div>
  );
}
