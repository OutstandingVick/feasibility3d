"use client";

/**
 * Client view of a spill's field quantification entries. The server
 * (Postgres, /api/spills/[id]/field-entries) is the store; changes go through
 * the IndexedDB offline queue so they can be made without a connection and
 * are sent, in order, when the server is reachable. Entries that are queued
 * but not yet sent show as pending.
 */
import { useEffect, useSyncExternalStore } from "react";
import {
  FIELD_QUEUE_EVENT,
  enqueueFieldOp,
  flushFieldQueue,
  listFieldOps,
  type FieldOp,
} from "../offlineQueue";
import { getActor } from "../settings";
import { toFieldData, type EntryKind, type FieldEntry, type SpillFieldData } from "./entries";
import type { RecoveryEntry } from "./recovery";

export type { Measurement, RecoveryRecord, SpillFieldData } from "./entries";

const EMPTY: SpillFieldData = { measurements: [], recovery: [] };
const server = new Map<string, FieldEntry[]>();
let ops: FieldOp[] = [];
const snapshots = new Map<string, SpillFieldData>();
const listeners = new Set<() => void>();

function changed() {
  snapshots.clear();
  listeners.forEach((l) => l());
}

function compute(spillId: string): SpillFieldData {
  const mine = ops.filter((o) => o.spillId === spillId);
  const deleted = new Set(mine.filter((o) => o.op === "delete").map((o) => o.id));
  const live: (Pick<FieldEntry, "id" | "kind" | "payload" | "created_at"> & { pending?: boolean })[] = (
    server.get(spillId) ?? []
  ).filter((e) => !deleted.has(e.id));
  const known = new Set(live.map((e) => e.id));
  for (const o of mine) {
    if (o.op === "create" && !deleted.has(o.id) && !known.has(o.id)) {
      live.push({ id: o.id, kind: o.kind as EntryKind, payload: o.payload, created_at: o.queuedAt, pending: true } as never);
    }
  }
  return toFieldData(live);
}

function snapshot(spillId: string): SpillFieldData {
  let s = snapshots.get(spillId);
  if (!s) snapshots.set(spillId, (s = compute(spillId)));
  return s;
}

async function loadOps() {
  try {
    ops = await listFieldOps();
  } catch {
    ops = [];
  }
  changed();
}

/** Fetch the server's entries (offline, the service worker serves the last copy). */
export async function refresh(spillId: string): Promise<void> {
  try {
    const r = await fetch(`/api/spills/${encodeURIComponent(spillId)}/field-entries`, {
      credentials: "include",
      headers: { "X-Feasibility3D-Actor": getActor() },
    });
    if (!r.ok) return;
    const body = (await r.json()) as { entries: FieldEntry[] };
    server.set(spillId, body.entries);
    changed();
  } catch {
    /* offline with nothing cached: show queued entries only */
  }
}

async function sendThenRefresh(spillId: string) {
  await loadOps();
  await flushFieldQueue().catch(() => 0);
  await loadOps();
  await refresh(spillId);
}

// --- One-time move of the old localStorage copy to the server ------------

const LEGACY_PREFIX = "feasibility3d-field-";
const MIGRATED = "feasibility3d-field-migrated";
let migrating: Promise<void> | null = null;

const newId = () =>
  typeof crypto !== "undefined" && "randomUUID" in crypto
    ? crypto.randomUUID()
    : `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;

/** Queue every entry from the old browser-only store, then remove it. Runs once per browser. */
export function migrateLegacyStorage(): Promise<void> {
  if (migrating) return migrating;
  migrating = (async () => {
    if (typeof window === "undefined" || window.localStorage.getItem(MIGRATED)) return;
    const keys = Object.keys(window.localStorage).filter((k) => k.startsWith(LEGACY_PREFIX) && k !== MIGRATED);
    const actor = getActor();
    for (const k of keys) {
      const spillId = k.slice(LEGACY_PREFIX.length);
      let data: { measurements?: Record<string, unknown>[]; recovery?: Record<string, unknown>[] } = {};
      try {
        data = JSON.parse(window.localStorage.getItem(k) ?? "{}");
      } catch {
        /* unreadable: nothing to move */
      }
      for (const m of data.measurements ?? []) {
        const id = typeof m.id === "string" && /^[A-Za-z0-9-]{8,64}$/.test(m.id) ? m.id : newId();
        const payload = m.kind === "water" ? { areas: m.areas } : m.input;
        await enqueueFieldOp({ op: "create", spillId, id, kind: String(m.kind), payload, actor });
      }
      for (const r of data.recovery ?? []) {
        const { recovered_bbl, start_date, end_date, method } = r as unknown as RecoveryEntry;
        await enqueueFieldOp({ op: "create", spillId, id: newId(), kind: "recovery", payload: { recovered_bbl, start_date, end_date: end_date ?? null, method }, actor });
      }
      window.localStorage.removeItem(k);
    }
    window.localStorage.setItem(MIGRATED, new Date().toISOString());
  })().catch(() => {
    migrating = null;
  });
  return migrating;
}

// --- React hook + actions -------------------------------------------------

function subscribe(l: () => void) {
  listeners.add(l);
  const onQueue = () => void loadOps();
  window.addEventListener(FIELD_QUEUE_EVENT, onQueue);
  return () => {
    listeners.delete(l);
    window.removeEventListener(FIELD_QUEUE_EVENT, onQueue);
  };
}

export function useSpillFieldData(spillId: string): SpillFieldData {
  useEffect(() => {
    let alive = true;
    (async () => {
      await migrateLegacyStorage();
      if (alive) await sendThenRefresh(spillId);
    })();
    const again = () => void sendThenRefresh(spillId);
    window.addEventListener("online", again);
    const t = setInterval(again, 30_000);
    return () => {
      alive = false;
      window.removeEventListener("online", again);
      clearInterval(t);
    };
  }, [spillId]);
  return useSyncExternalStore(subscribe, () => snapshot(spillId), () => EMPTY);
}

type NewMeasurement =
  | { kind: "water"; areas: unknown }
  | { kind: "land" | "satellite" | "flowline"; input: unknown };

export async function addMeasurement(spillId: string, m: NewMeasurement): Promise<void> {
  const payload = m.kind === "water" ? { areas: m.areas } : m.input;
  await enqueueFieldOp({ op: "create", spillId, id: newId(), kind: m.kind, payload, actor: getActor() });
  await sendThenRefresh(spillId);
}

export async function addRecovery(spillId: string, r: RecoveryEntry): Promise<void> {
  await enqueueFieldOp({ op: "create", spillId, id: newId(), kind: "recovery", payload: r, actor: getActor() });
  await sendThenRefresh(spillId);
}

/** Soft delete with a reason (kept on the server, marked deleted). */
export async function removeEntry(spillId: string, id: string, reason: string): Promise<void> {
  await enqueueFieldOp({ op: "delete", spillId, id, reason, actor: getActor() });
  await sendThenRefresh(spillId);
}
