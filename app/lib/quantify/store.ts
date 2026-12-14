"use client";

/**
 * Field measurements and recovery records per spill. The browser copy
 * (localStorage) works offline; it syncs to the server (last write wins on
 * updated_at) so every device sees the same records. They never touch the
 * engine's stored analysis, so meter-based results are unchanged.
 */
import { useEffect, useSyncExternalStore } from "react";
import { getFieldData, putFieldData } from "../api";
import type { AppearanceArea } from "./water";
import type { LandInput } from "./land";
import type { SatelliteInput } from "./satellite";
import type { FlowlineInput } from "./flowline";
import type { RecoveryEntry } from "./recovery";

export type Measurement =
  | { id: string; kind: "water"; recorded_at: string; areas: AppearanceArea[] }
  | { id: string; kind: "land"; recorded_at: string; input: LandInput }
  | { id: string; kind: "satellite"; recorded_at: string; input: SatelliteInput }
  | { id: string; kind: "flowline"; recorded_at: string; input: FlowlineInput };

export interface SpillFieldData {
  measurements: Measurement[];
  recovery: RecoveryEntry[];
}

interface Stored extends SpillFieldData {
  updated_at?: string;
  /** Set while a local change has not reached the server yet. */
  pending?: boolean;
}

const EMPTY: SpillFieldData = { measurements: [], recovery: [] };
const key = (spillId: string) => `feasibility3d-field-${spillId}`;
const listeners = new Set<() => void>();
const cache = new Map<string, { raw: string | null; data: SpillFieldData }>();

function read(spillId: string): SpillFieldData {
  if (typeof window === "undefined") return EMPTY;
  let raw: string | null = null;
  try {
    raw = window.localStorage.getItem(key(spillId));
  } catch {
    return EMPTY;
  }
  const hit = cache.get(spillId);
  if (hit && hit.raw === raw) return hit.data;
  let data = EMPTY;
  if (raw) {
    try {
      const p = JSON.parse(raw) as Partial<SpillFieldData>;
      data = { measurements: p.measurements ?? [], recovery: p.recovery ?? [] };
    } catch {
      data = EMPTY;
    }
  }
  cache.set(spillId, { raw, data });
  return data;
}

function readStored(spillId: string): Stored | null {
  try {
    const raw = window.localStorage.getItem(key(spillId));
    return raw ? (JSON.parse(raw) as Stored) : null;
  } catch {
    return null;
  }
}

function store(spillId: string, s: Stored) {
  window.localStorage.setItem(key(spillId), JSON.stringify(s));
  listeners.forEach((l) => l());
}

function write(spillId: string, data: SpillFieldData) {
  store(spillId, { ...data, updated_at: new Date().toISOString(), pending: true });
  void sync(spillId);
}

/** Push a pending local change, or pull a newer server copy. Fails quietly offline. */
export async function sync(spillId: string): Promise<void> {
  const local = readStored(spillId);
  try {
    if (local?.pending && local.updated_at) {
      const saved = await putFieldData(
        spillId,
        { measurements: local.measurements ?? [], recovery: local.recovery ?? [] },
        local.updated_at,
      );
      const now = readStored(spillId);
      if (now?.updated_at !== local.updated_at) return; // changed again meanwhile
      if (saved.data && saved.updated_at) store(spillId, { ...(saved.data as SpillFieldData), updated_at: saved.updated_at });
      return;
    }
    const remote = await getFieldData(spillId);
    const now = readStored(spillId);
    if (now?.pending) return;
    if (remote.data && remote.updated_at && (!now?.updated_at || remote.updated_at > now.updated_at)) {
      store(spillId, { ...(remote.data as SpillFieldData), updated_at: remote.updated_at });
    }
  } catch {
    /* offline: keep the local copy; retried on reconnect */
  }
}

function subscribe(l: () => void) {
  listeners.add(l);
  const onStorage = (e: StorageEvent) => e.key?.startsWith("feasibility3d-field-") && l();
  window.addEventListener("storage", onStorage);
  return () => {
    listeners.delete(l);
    window.removeEventListener("storage", onStorage);
  };
}

export function useSpillFieldData(spillId: string): SpillFieldData {
  useEffect(() => {
    void sync(spillId);
    const again = () => void sync(spillId);
    window.addEventListener("online", again);
    const t = setInterval(again, 30_000);
    return () => {
      window.removeEventListener("online", again);
      clearInterval(t);
    };
  }, [spillId]);
  return useSyncExternalStore(
    subscribe,
    () => read(spillId),
    () => EMPTY,
  );
}

const newId = () =>
  typeof crypto !== "undefined" && "randomUUID" in crypto ? crypto.randomUUID() : String(Date.now() + Math.random());

type NewMeasurement = Measurement extends infer M ? (M extends Measurement ? Omit<M, "id" | "recorded_at"> : never) : never;

export function addMeasurement(spillId: string, m: NewMeasurement) {
  const d = read(spillId);
  write(spillId, {
    ...d,
    measurements: [...d.measurements, { ...m, id: newId(), recorded_at: new Date().toISOString() } as Measurement],
  });
}

export function removeMeasurement(spillId: string, id: string) {
  const d = read(spillId);
  write(spillId, { ...d, measurements: d.measurements.filter((m) => m.id !== id) });
}

export function addRecovery(spillId: string, r: RecoveryEntry) {
  const d = read(spillId);
  write(spillId, { ...d, recovery: [...d.recovery, r] });
}

export function removeRecovery(spillId: string, index: number) {
  const d = read(spillId);
  write(spillId, { ...d, recovery: d.recovery.filter((_, i) => i !== index) });
}
