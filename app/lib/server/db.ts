/* eslint-disable @typescript-eslint/no-explicit-any */
/**
 * Postgres storage layer, ported from engine/db.py.
 *
 * Replaces SQLite with Postgres (Neon via DATABASE_URL). The audit hash chain
 * is unchanged from the Python engine, but writer serialisation uses
 * `pg_advisory_xact_lock` instead of a process lock, so it is safe across many
 * serverless instances (the thread lock in db.py only works inside one uvicorn
 * process).
 *
 * ``any`` is used deliberately for dynamic Postgres rows and JSON (spill
 * analysis payloads, audit details) that have no static shape at this layer.
 */
import { Pool, type PoolClient } from "pg";
import { auditEntryHash, canonicalDumps, sha256Hex } from "../engine/hash";
import type { FieldEntry } from "../quantify/entries";
import { hashPassword } from "./auth";
import { sha256Bytes } from "./blob";

function nowUtc(): string {
  return new Date().toISOString().replace(/\.\d{3}Z$/, "Z");
}

let pool: Pool | null = null;

export function getPool(): Pool {
  if (!pool) {
    if (!process.env.DATABASE_URL) {
      throw new Error("DATABASE_URL is not set — provide a Postgres (Neon) connection string");
    }
    pool = new Pool({ connectionString: process.env.DATABASE_URL, max: 20 });
  }
  return pool;
}

export async function withClient<T>(fn: (client: PoolClient) => Promise<T>): Promise<T> {
  const client = await getPool().connect();
  try {
    return await fn(client);
  } finally {
    client.release();
  }
}

/** Advisory-lock key that serialises all audit writes (arbitrary but fixed). */
const AUDIT_LOCK_KEY = 9034790234;

/** Version 1: the base schema (idempotent, so it also adopts databases created before migrations). */
const BASE_SCHEMA = `
CREATE TABLE IF NOT EXISTS pipelines (
  id TEXT PRIMARY KEY,
  name TEXT,
  type TEXT,
  length_m DOUBLE PRECISION,
  inner_diameter_m DOUBLE PRECISION,
  terrain_at_leak TEXT,
  route_json TEXT,
  created_at TEXT
);
CREATE TABLE IF NOT EXISTS spills (
  id TEXT PRIMARY KEY,
  pipeline_id TEXT,
  status TEXT CHECK (status IN ('detected','jiv','cleanup','closed')),
  detected_at TEXT,
  estimated_start TEXT,
  shut_in_at TEXT,
  location_m DOUBLE PRECISION,
  location_lon DOUBLE PRECISION,
  location_lat DOUBLE PRECISION,
  volume_m3 DOUBLE PRECISION,
  volume_bbl INTEGER,
  uncertainty_pct DOUBLE PRECISION,
  input_hash TEXT,
  report_hash TEXT UNIQUE,
  analysis_json TEXT,
  created_at TEXT,
  updated_at TEXT
);
CREATE TABLE IF NOT EXISTS evidence (
  id BIGSERIAL PRIMARY KEY,
  spill_id TEXT,
  filename TEXT,
  content_type TEXT,
  size_bytes INTEGER,
  sha256 TEXT,
  stored_path TEXT,
  note TEXT,
  uploaded_by TEXT,
  uploaded_at TEXT
);
CREATE TABLE IF NOT EXISTS audit_log (
  id BIGSERIAL PRIMARY KEY,
  spill_id TEXT,
  action TEXT,
  actor TEXT,
  detail_json TEXT,
  at TEXT,
  prev_hash TEXT,
  entry_hash TEXT
);
CREATE TABLE IF NOT EXISTS contacts (
  id BIGSERIAL PRIMARY KEY,
  name TEXT NOT NULL,
  email TEXT,
  phone TEXT,
  created_at TEXT
);
CREATE TABLE IF NOT EXISTS users (
  id BIGSERIAL PRIMARY KEY,
  email TEXT NOT NULL UNIQUE,
  password_hash TEXT NOT NULL,
  role TEXT NOT NULL DEFAULT 'regulator',
  created_at TEXT
);
CREATE TABLE IF NOT EXISTS written_reports (
  id BIGSERIAL PRIMARY KEY,
  spill_id TEXT,
  kind TEXT NOT NULL,
  title TEXT,
  fields_json TEXT,
  sections_json TEXT,
  template_id INTEGER,
  sha256 TEXT,
  created_by TEXT,
  created_at TEXT
);
CREATE TABLE IF NOT EXISTS report_templates (
  id BIGSERIAL PRIMARY KEY,
  name TEXT NOT NULL,
  kind TEXT NOT NULL,
  fields_json TEXT,
  sections_json TEXT,
  created_by TEXT,
  created_at TEXT,
  deleted_at TEXT
);
CREATE TABLE IF NOT EXISTS field_entries (
  id TEXT PRIMARY KEY,
  spill_id TEXT NOT NULL REFERENCES spills(id),
  kind TEXT NOT NULL,
  payload_json TEXT NOT NULL,
  created_by TEXT NOT NULL,
  created_at TEXT NOT NULL,
  entry_hash TEXT NOT NULL,
  deleted_at TEXT,
  deleted_by TEXT,
  delete_reason TEXT
);
CREATE INDEX IF NOT EXISTS idx_field_entries_spill ON field_entries (spill_id);
CREATE INDEX IF NOT EXISTS idx_audit_spill ON audit_log (spill_id);
CREATE INDEX IF NOT EXISTS idx_evidence_spill ON evidence (spill_id);
`;

/**
 * Versioned migrations, applied in order once each and recorded in
 * schema_migrations. Never edit a shipped migration: append a new one.
 */
export const MIGRATIONS: { version: number; name: string; sql: string }[] = [
  { version: 1, name: "base schema", sql: BASE_SCHEMA },
  // field_data only ever held a browser-synced copy; field_entries replaced it.
  { version: 2, name: "drop field_data", sql: "DROP TABLE IF EXISTS field_data;" },
  {
    version: 3,
    name: "spill inputs for re-verification",
    sql: "ALTER TABLE spills ADD COLUMN IF NOT EXISTS readings_csv TEXT; ALTER TABLE spills ADD COLUMN IF NOT EXISTS scenario_json TEXT;",
  },
  {
    version: 4,
    name: "field entry sequence",
    sql: "ALTER TABLE field_entries ADD COLUMN IF NOT EXISTS seq BIGSERIAL; CREATE INDEX IF NOT EXISTS idx_field_entries_seq ON field_entries (spill_id, seq);",
  },
  { version: 5, name: "field entry corrections", sql: "ALTER TABLE field_entries ADD COLUMN IF NOT EXISTS replaces TEXT;" },
  {
    version: 6,
    name: "spill source and NOSDRA record",
    sql: "ALTER TABLE spills ADD COLUMN IF NOT EXISTS source TEXT NOT NULL DEFAULT 'simulated'; ALTER TABLE spills ADD COLUMN IF NOT EXISTS nosdra_json TEXT;",
  },
];

const MIGRATION_LOCK_KEY = 9034790235;

/** Apply any pending migrations inside one transaction holding an advisory lock. */
export async function initSchema(): Promise<number[]> {
  return withClient(async (client) => {
    await client.query("BEGIN");
    try {
      await client.query("SELECT pg_advisory_xact_lock($1)", [MIGRATION_LOCK_KEY]);
      await client.query(
        "CREATE TABLE IF NOT EXISTS schema_migrations (version INTEGER PRIMARY KEY, name TEXT NOT NULL, applied_at TEXT NOT NULL)",
      );
      const done = new Set((await client.query("SELECT version FROM schema_migrations")).rows.map((r) => r.version as number));
      const applied: number[] = [];
      for (const m of MIGRATIONS) {
        if (done.has(m.version)) continue;
        await client.query(m.sql);
        await client.query("INSERT INTO schema_migrations (version, name, applied_at) VALUES ($1,$2,$3)", [m.version, m.name, nowUtc()]);
        applied.push(m.version);
      }
      await client.query("COMMIT");
      return applied;
    } catch (e) {
      await client.query("ROLLBACK");
      throw e;
    }
  });
}

let schemaPromise: Promise<void> | null = null;

/** Idempotent, memoised schema creation + first-admin bootstrap. */
export function ensureSchema(): Promise<void> {
  if (!schemaPromise) {
    schemaPromise = (async () => {
      await initSchema();
      // Bootstrap the first admin from env when the users table is empty.
      const email = (process.env.ADMIN_EMAIL ?? "").trim();
      const password = process.env.ADMIN_PASSWORD ?? "";
      if (email && password) {
        await withClient(async (client) => {
          await bootstrapAdmin(client, email, hashPassword(password));
        });
      }
    })().catch((e) => {
      schemaPromise = null;
      throw e;
    });
  }
  return schemaPromise;
}

// --- Audit chain ---------------------------------------------------------

/**
 * Append an audit entry, assuming the caller already holds the advisory
 * lock (i.e. is inside `withAuditLock`). Mirrors `db.log`'s inner body.
 */
async function logLocked(
  client: PoolClient,
  spillId: string | null,
  action: string,
  actor: string,
  detail: unknown,
): Promise<void> {
  const detailJson = canonicalDumps(detail);
  const roundTripped = JSON.parse(detailJson);
  const at = nowUtc();
  const prev = await client.query("SELECT entry_hash FROM audit_log ORDER BY id DESC LIMIT 1");
  const prevHash = prev.rows[0]?.entry_hash ?? "GENESIS";
  const entry = auditEntryHash(prevHash, spillId, action, actor, roundTripped, at);
  await client.query(
    "INSERT INTO audit_log (spill_id, action, actor, detail_json, at, prev_hash, entry_hash) VALUES ($1,$2,$3,$4,$5,$6,$7)",
    [spillId, action, actor, detailJson, at, prevHash, entry],
  );
}

/** Run a block inside one transaction that holds the advisory audit lock. */
export async function withAuditLock<T>(
  client: PoolClient,
  fn: () => Promise<T>,
): Promise<T> {
  await client.query("BEGIN");
  try {
    await client.query("SELECT pg_advisory_xact_lock($1)", [AUDIT_LOCK_KEY]);
    const result = await fn();
    await client.query("COMMIT");
    return result;
  } catch (e) {
    await client.query("ROLLBACK").catch(() => {});
    throw e;
  }
}

/** Append an audit entry on its own transaction (used by tests / standalone). */
export async function log(
  client: PoolClient,
  spillId: string | null,
  action: string,
  actor: string,
  detail: unknown,
): Promise<void> {
  await withAuditLock(client, () => logLocked(client, spillId, action, actor, detail));
}

export interface AuditVerification {
  ok: boolean;
  entries: number;
  broken_at: number | null;
}

export async function verifyAuditChain(client: PoolClient): Promise<AuditVerification> {
  const { rows } = await client.query("SELECT * FROM audit_log ORDER BY id");
  let prevHash = "GENESIS";
  let brokenAt: number | null = null;
  for (const row of rows) {
    const detail = row.detail_json ? JSON.parse(row.detail_json) : null;
    if (row.prev_hash !== prevHash) {
      brokenAt = row.id;
      break;
    }
    const expected = auditEntryHash(prevHash, row.spill_id, row.action, row.actor, detail, row.at);
    if (expected !== row.entry_hash) {
      brokenAt = row.id;
      break;
    }
    prevHash = row.entry_hash;
  }
  return { ok: brokenAt === null, entries: rows.length, broken_at: brokenAt };
}

// --- Pipelines -----------------------------------------------------------

export async function upsertPipeline(client: PoolClient, scenario: { name: string; pipeline: any }): Promise<void> {
  const p = scenario.pipeline ?? {};
  await client.query(
    `INSERT INTO pipelines (id, name, type, length_m, inner_diameter_m, terrain_at_leak, route_json, created_at)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8)
     ON CONFLICT (id) DO UPDATE SET name=EXCLUDED.name, type=EXCLUDED.type,
       length_m=EXCLUDED.length_m, inner_diameter_m=EXCLUDED.inner_diameter_m,
       terrain_at_leak=EXCLUDED.terrain_at_leak, route_json=EXCLUDED.route_json`,
    [
      p.id,
      scenario.name,
      p.type,
      p.length_m,
      p.inner_diameter_m,
      p.terrain_at_leak,
      JSON.stringify(p.route_lonlat ?? []),
      nowUtc(),
    ],
  );
}

export async function listPipelines(client: PoolClient): Promise<any[]> {
  const { rows } = await client.query(
    "SELECT id, name, type, length_m, inner_diameter_m, terrain_at_leak, created_at FROM pipelines ORDER BY id",
  );
  return rows;
}

// --- Spills --------------------------------------------------------------

function nextSpillId(lastId: string | null): string {
  const n = lastId ? parseInt(lastId.split("-")[1], 10) + 1 : 1;
  return "SPL-" + String(n).padStart(4, "0");
}

/** Persist a detected analysis as a spill record; idempotent on report_hash. */
export async function saveAnalysis(
  client: PoolClient,
  response: any,
  actor = "demo-regulator",
  inputs?: { readingsCsv: string; scenario: unknown },
): Promise<string | null> {
  if (!response.detected) {
    await log(client, null, "analysis_no_spill", actor, { pipeline_id: response.pipeline_id });
    return null;
  }
  return withAuditLock(client, async () => {
    const reportHash = response.report?.report_hash;
    const existing = await client.query("SELECT id FROM spills WHERE report_hash = $1", [reportHash]);
    if (existing.rows.length > 0) {
      if (inputs) {
        await client.query(
          "UPDATE spills SET readings_csv = COALESCE(readings_csv, $1), scenario_json = COALESCE(scenario_json, $2) WHERE id = $3",
          [inputs.readingsCsv, JSON.stringify(inputs.scenario), existing.rows[0].id],
        );
      }
      await logLocked(client, existing.rows[0].id, "analysis_rerun_identical", actor, {
        report_hash: reportHash,
      });
      return existing.rows[0].id as string;
    }
    const leak = response.leak ?? {};
    const quant = response.quantification ?? {};
    const lonlat = leak.location_lonlat ?? [null, null];
    const last = await client.query("SELECT id FROM spills ORDER BY id DESC LIMIT 1");
    const spillId = nextSpillId(last.rows[0]?.id ?? null);
    const now = nowUtc();
    await client.query(
      `INSERT INTO spills (id, pipeline_id, status, detected_at, estimated_start, shut_in_at,
        location_m, location_lon, location_lat, volume_m3, volume_bbl, uncertainty_pct,
        input_hash, report_hash, analysis_json, created_at, updated_at, readings_csv, scenario_json)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19)`,
      [
        spillId,
        response.pipeline_id,
        "detected",
        leak.detected_at ?? null,
        leak.estimated_start ?? null,
        leak.shut_in_at ?? null,
        leak.location_m ?? null,
        lonlat[0],
        lonlat[1],
        quant.volume_m3 ?? null,
        quant.volume_bbl ?? null,
        quant.uncertainty_pct ?? null,
        response.report.input_hash ?? null,
        reportHash,
        JSON.stringify(response),
        now,
        now,
        inputs?.readingsCsv ?? null,
        inputs ? JSON.stringify(inputs.scenario) : null,
      ],
    );
    await logLocked(client, spillId, "spill_recorded", actor, { pipeline_id: response.pipeline_id });
    return spillId;
  });
}

const SPILL_COLUMNS =
  "id, pipeline_id, status, detected_at, estimated_start, shut_in_at, location_m, location_lon, location_lat, volume_m3, volume_bbl, uncertainty_pct, input_hash, report_hash, created_at, updated_at, source, nosdra_json";

export async function listSpills(client: PoolClient, pipelineId?: string | null): Promise<any[]> {
  let q = `SELECT ${SPILL_COLUMNS} FROM spills`;
  const params: string[] = [];
  if (pipelineId) {
    q += " WHERE pipeline_id = $1";
    params.push(pipelineId);
  }
  q += " ORDER BY id DESC";
  const { rows } = await client.query(q, params);
  const out = [];
  for (const s of rows) {
    const c = await client.query("SELECT COUNT(*)::int AS n FROM evidence WHERE spill_id = $1", [s.id]);
    const { nosdra_json, ...rest } = s;
    out.push({ ...rest, nosdra: nosdra_json ? JSON.parse(nosdra_json) : null, evidence_count: c.rows[0].n });
  }
  return out;
}

export async function getSpill(client: PoolClient, spillId: string): Promise<any | null> {
  const { rows } = await client.query("SELECT * FROM spills WHERE id = $1", [spillId]);
  if (rows.length === 0) return null;
  const item = { ...rows[0] };
  item.analysis = item.analysis_json ? JSON.parse(item.analysis_json) : null;
  item.nosdra = item.nosdra_json ? JSON.parse(item.nosdra_json) : null;
  // The spill's own route (from its stored scenario), not the bundled demo one.
  const sc = item.scenario_json ? JSON.parse(item.scenario_json) : null;
  item.route_lonlat = sc?.pipeline?.route_lonlat ?? null;
  // The spill's own pipeline (from its stored scenario); record-only spills have no length or diameter.
  item.pipeline_info = {
    type: sc?.pipeline?.type ?? item.analysis?.leak?.pipeline_type ?? null,
    length_m: sc?.pipeline?.length_m ?? null,
    inner_diameter_m: sc?.pipeline?.inner_diameter_m ?? null,
    fluid: sc?.fluid?.name ?? "crude oil",
  };
  delete item.analysis_json;
  delete item.nosdra_json;
  delete item.readings_csv;
  delete item.scenario_json;
  item.evidence = (await client.query("SELECT * FROM evidence WHERE spill_id = $1 ORDER BY id", [spillId])).rows;
  item.audit = (await client.query("SELECT * FROM audit_log WHERE spill_id = $1 ORDER BY id", [spillId])).rows;
  item.form_a = await formAStatus(client, spillId);
  return item;
}

const STATUS_FLOW: Record<string, string> = { detected: "jiv", jiv: "cleanup", cleanup: "closed" };

/** Mark where a spill's data came from (and its NOSDRA record, if any). */
export async function setSpillSource(client: PoolClient, spillId: string, source: string, nosdra: unknown | null): Promise<void> {
  await client.query("UPDATE spills SET source = $1, nosdra_json = $2 WHERE id = $3", [
    source, nosdra ? JSON.stringify(nosdra) : null, spillId,
  ]);
}

/** Set the headline volume for a spill quantified by field methods (no meter data). */
export async function setSpillVolume(client: PoolClient, spillId: string, m3: number, uncertaintyPct: number | null): Promise<void> {
  await client.query("UPDATE spills SET volume_m3 = $1, volume_bbl = $2, uncertainty_pct = $3 WHERE id = $4", [
    Math.round(m3 * 10) / 10, Math.round(m3 * 6.28981), uncertaintyPct, spillId,
  ]);
}

export async function setStatus(
  client: PoolClient,
  spillId: string,
  newStatus: string,
  actor = "demo-regulator",
  note?: string,
): Promise<void> {
  await withAuditLock(client, async () => {
    const cur = await client.query("SELECT status FROM spills WHERE id = $1", [spillId]);
    if (cur.rows.length === 0) throw new Error("unknown spill id");
    const current = cur.rows[0].status;
    if (STATUS_FLOW[current] !== newStatus) {
      throw new Error(`invalid transition from ${current} to ${newStatus}`);
    }
    await client.query("UPDATE spills SET status = $1, updated_at = $2 WHERE id = $3", [
      newStatus,
      nowUtc(),
      spillId,
    ]);
    await logLocked(client, spillId, "status_changed", actor, { from: current, to: newStatus, note: note ?? null });
  });
}

// --- Form A --------------------------------------------------------------

function formADeadline(detectedAt: string): string {
  const d = new Date(detectedAt);
  return new Date(d.getTime() + 24 * 3600 * 1000).toISOString().replace(/\.\d{3}Z$/, "Z");
}

function isLate(detectedAt: string, filedAt: string): boolean {
  return new Date(filedAt).getTime() > new Date(detectedAt).getTime() + 24 * 3600 * 1000;
}

export async function formAStatus(client: PoolClient, spillId: string): Promise<any | null> {
  const { rows } = await client.query(
    "SELECT detail_json FROM audit_log WHERE spill_id = $1 AND action = 'form_a_filed' ORDER BY id DESC LIMIT 1",
    [spillId],
  );
  if (rows.length === 0) return null;
  const d = JSON.parse(rows[0].detail_json);
  return { filed: true, late: !!d.late, reference: d.reference ?? null, filed_at: d.filed_at ?? null };
}

export async function fileFormA(
  client: PoolClient,
  spillId: string,
  actor: string,
  reference: string,
  filedAt?: string | null,
): Promise<any> {
  const actualFiledAt = filedAt || nowUtc();
  return withAuditLock(client, async () => {
    const cur = await client.query("SELECT detected_at FROM spills WHERE id = $1", [spillId]);
    if (cur.rows.length === 0) throw new Error("unknown spill id");
    const late = isLate(cur.rows[0].detected_at, actualFiledAt);
    await logLocked(client, spillId, "form_a_filed", actor, {
      reference,
      filed_at: actualFiledAt,
      late,
    });
    return { spill_id: spillId, filed: true, late, reference, filed_at: actualFiledAt };
  });
}

// --- Notifications -------------------------------------------------------

const AUDIT_TITLES: Record<string, string> = {
  spill_recorded: "Spill recorded",
  analysis_rerun_identical: "Analysis re-run (identical)",
  analysis_no_spill: "Analysis (no spill)",
  status_changed: "Status changed",
  evidence_added: "Evidence added",
  form_a_filed: "Form A filed",
  contact_added: "Contact added",
  contact_removed: "Contact removed",
  user_created: "User created",
  report_generated: "Report generated",
};

function auditDetail(action: string, detail: any): string {
  if (action === "status_changed") {
    let t = `${detail.from ?? ""} → ${detail.to ?? ""}`;
    if (detail.note) t += ` · ${detail.note}`;
    return t;
  }
  if (action === "evidence_added") return detail.filename ?? "";
  if (action === "analysis_rerun_identical") return (detail.report_hash ?? "").replace("sha256:", "");
  if (action === "form_a_filed") return detail.reference ?? "";
  if (action === "contact_added" || action === "contact_removed") return detail.name ?? "";
  if (action === "user_created") return detail.email ?? "";
  return detail.pipeline_id ?? "";
}

export async function notifications(client: PoolClient): Promise<any[]> {
  const items: any[] = [];
  const audit = await client.query("SELECT * FROM audit_log ORDER BY id DESC");
  for (const row of audit.rows) {
    const detail = row.detail_json ? JSON.parse(row.detail_json) : {};
    items.push({
      id: `audit-${row.id}`,
      kind: "audit",
      title: AUDIT_TITLES[row.action] ?? row.action,
      detail: auditDetail(row.action, detail),
      at: row.at,
      actor: row.actor,
      spill_id: row.spill_id,
      link: row.spill_id ? `/spills/${row.spill_id}` : "/",
    });
  }
  const spills = await client.query("SELECT id, detected_at FROM spills");
  for (const s of spills.rows) {
    if (!s.detected_at) continue;
    const filed = await client.query(
      "SELECT 1 FROM audit_log WHERE spill_id = $1 AND action = 'form_a_filed' LIMIT 1",
      [s.id],
    );
    if (filed.rows.length > 0) continue;
    const deadline = formADeadline(s.detected_at);
    items.push({
      id: `deadline-${s.id}`,
      kind: "deadline",
      title: "Form A due (24 h)",
      detail: "Notification to NOSDRA",
      at: deadline,
      actor: null,
      spill_id: s.id,
      link: `/spills/${s.id}`,
      overdue: new Date(deadline).getTime() < Date.now(),
    });
  }
  items.sort((a, b) => (a.at < b.at ? 1 : -1));
  return items;
}

// --- Users ---------------------------------------------------------------

export async function userCount(client: PoolClient): Promise<number> {
  const { rows } = await client.query("SELECT COUNT(*)::int AS n FROM users");
  return rows[0].n;
}

export async function getUserByEmail(client: PoolClient, email: string): Promise<any | null> {
  const { rows } = await client.query("SELECT * FROM users WHERE email = $1", [email]);
  return rows[0] ?? null;
}

export async function getUserById(client: PoolClient, id: number): Promise<any | null> {
  const { rows } = await client.query("SELECT * FROM users WHERE id = $1", [id]);
  return rows[0] ?? null;
}

export async function createUser(
  client: PoolClient,
  email: string,
  passwordHash: string,
  role: string,
  actor = "system",
): Promise<any> {
  return withAuditLock(client, async () => {
    const normalized = email.trim().toLowerCase();
    if (!normalized) throw new Error("email is required");
    const existing = await client.query("SELECT id FROM users WHERE email = $1", [normalized]);
    if (existing.rows.length > 0) throw new Error("a user with that email already exists");
    const { rows } = await client.query(
      "INSERT INTO users (email, password_hash, role, created_at) VALUES ($1,$2,$3,$4) RETURNING *",
      [normalized, passwordHash, role, nowUtc()],
    );
    await logLocked(client, null, "user_created", actor, { email: normalized, role });
    return rows[0];
  });
}

export async function bootstrapAdmin(client: PoolClient, email: string, passwordHash: string): Promise<any | null> {
  if ((await userCount(client)) > 0) return null;
  return createUser(client, email, passwordHash, "admin", "system");
}

// --- Evidence ------------------------------------------------------------

export const MAX_EVIDENCE_BYTES = 10 * 1024 * 1024;
export const ALLOWED_CONTENT_TYPES = new Set(["image/jpeg", "image/png", "application/pdf", "text/csv"]);

export function safeFilename(name: string): string {
  return (name || "").replace(/\\/g, "/").split("/").pop() || "file";
}

export async function addEvidence(
  client: PoolClient,
  spillId: string,
  filename: string,
  contentType: string,
  dataBytes: Buffer,
  note: string | null,
  actor: string,
): Promise<any> {
  if (dataBytes.length > MAX_EVIDENCE_BYTES) {
    throw Object.assign(new Error("file too large"), { status: 413 });
  }
  if (!ALLOWED_CONTENT_TYPES.has(contentType)) {
    throw Object.assign(new Error("unsupported content type"), { status: 415 });
  }
  const safe = safeFilename(filename);
  const sha = sha256Bytes(dataBytes);
  const { putBlob } = await import("./blob");
  const location = await putBlob(sha, dataBytes, contentType);
  return withAuditLock(client, async () => {
    const { rows } = await client.query(
      `INSERT INTO evidence (spill_id, filename, content_type, size_bytes, sha256, stored_path, note, uploaded_by, uploaded_at)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9) RETURNING *`,
      [spillId, safe, contentType, dataBytes.length, sha, location, note ?? null, actor, nowUtc()],
    );
    await logLocked(client, spillId, "evidence_added", actor, { sha256: sha, filename: safe });
    return rows[0];
  });
}

export async function getEvidence(client: PoolClient, spillId: string, evidenceId: number): Promise<any | null> {
  const { rows } = await client.query("SELECT * FROM evidence WHERE id = $1 AND spill_id = $2", [
    evidenceId,
    spillId,
  ]);
  return rows[0] ?? null;
}

// --- Report history (generated PDFs) -------------------------------------

export async function recordReport(
  client: PoolClient,
  reportType: string,
  params: Record<string, unknown>,
  pdfBytes: Buffer,
  actor: string,
  hashes?: { analysis_hash: string; report_hash: string | null; field_entries: number } | null,
): Promise<any> {
  const sha = sha256Bytes(pdfBytes);
  const { putBlob } = await import("./blob");
  const location = await putBlob(sha, pdfBytes, "application/pdf");
  const detail = { type: reportType, params, sha256: "sha256:" + sha, location, ...(hashes ? { hashes } : {}) };
  await log(client, params.spill_id as string | null, "report_generated", actor, detail);
  const { rows } = await client.query(
    "SELECT * FROM audit_log WHERE action = 'report_generated' ORDER BY id DESC LIMIT 1",
  );
  return historyItem(rows[0]);
}

function historyItem(row: any): any {
  const detail = row?.detail_json ? JSON.parse(row.detail_json) : {};
  return {
    id: row.id,
    type: detail.type,
    params: detail.params ?? {},
    sha256: detail.sha256,
    actor: row.actor,
    at: row.at,
    spill_id: row.spill_id,
    hashes: detail.hashes ?? null,
  };
}

/** The most recent spill PDF issued for a spill, with the hashes it printed. */
export async function lastIssuedReport(client: PoolClient, spillId: string): Promise<any | null> {
  const { rows } = await client.query(
    "SELECT * FROM audit_log WHERE action = 'report_generated' AND spill_id = $1 ORDER BY id DESC LIMIT 20",
    [spillId],
  );
  const hit = rows.map(historyItem).find((h) => h.hashes);
  return hit ?? null;
}

/** Stored inputs of a spill (null for spills recorded before inputs were kept). */
export async function spillInputs(client: PoolClient, spillId: string): Promise<{ readingsCsv: string; scenario: any } | null> {
  const { rows } = await client.query("SELECT readings_csv, scenario_json FROM spills WHERE id = $1", [spillId]);
  const r = rows[0];
  if (!r?.readings_csv || !r?.scenario_json) return null;
  return { readingsCsv: r.readings_csv, scenario: JSON.parse(r.scenario_json) };
}

export async function reportHistory(client: PoolClient, limit = 50): Promise<any[]> {
  const { rows } = await client.query(
    "SELECT * FROM audit_log WHERE action = 'report_generated' ORDER BY id DESC LIMIT $1",
    [limit],
  );
  return rows.map(historyItem);
}

export async function reportFile(client: PoolClient, entryId: number): Promise<Buffer | null> {
  const { rows } = await client.query(
    "SELECT * FROM audit_log WHERE id = $1 AND action = 'report_generated'",
    [entryId],
  );
  if (rows.length === 0) return null;
  const detail = rows[0].detail_json ? JSON.parse(rows[0].detail_json) : {};
  if (!detail.location) return null;
  return (await import("./blob")).getBlob(detail.location);
}

// --- Contacts ------------------------------------------------------------

export async function listContacts(client: PoolClient): Promise<any[]> {
  return (await client.query("SELECT * FROM contacts ORDER BY id")).rows;
}

export async function addContact(
  client: PoolClient,
  name: string,
  email: string | null,
  phone: string | null,
  actor: string,
): Promise<any> {
  return withAuditLock(client, async () => {
    const { rows } = await client.query(
      "INSERT INTO contacts (name, email, phone, created_at) VALUES ($1,$2,$3,$4) RETURNING *",
      [name, email, phone, nowUtc()],
    );
    await logLocked(client, null, "contact_added", actor, { name, email, phone });
    return rows[0];
  });
}

export async function removeContact(client: PoolClient, contactId: number, actor: string): Promise<void> {
  await withAuditLock(client, async () => {
    const cur = await client.query("SELECT name FROM contacts WHERE id = $1", [contactId]);
    if (cur.rows.length === 0) throw new Error("unknown contact id");
    await client.query("DELETE FROM contacts WHERE id = $1", [contactId]);
    await logLocked(client, null, "contact_removed", actor, { id: contactId, name: cur.rows[0].name });
  });
}

// --- Field quantification entries (first-class, audited, soft delete) ----

function rowToEntry(r: any): FieldEntry {
  return {
    id: r.id,
    spill_id: r.spill_id,
    kind: r.kind,
    payload: JSON.parse(r.payload_json),
    created_by: r.created_by,
    created_at: r.created_at,
    entry_hash: r.entry_hash,
    deleted_at: r.deleted_at,
    deleted_by: r.deleted_by,
    delete_reason: r.delete_reason,
    seq: r.seq == null ? undefined : Number(r.seq),
    replaces: r.replaces ?? null,
  } as FieldEntry;
}

/** Entries for a spill in the order they were recorded (deleted ones only if asked). */
export async function listFieldEntries(client: PoolClient, spillId: string, includeDeleted = false): Promise<FieldEntry[]> {
  const r = await client.query(
    `SELECT * FROM field_entries WHERE spill_id = $1 ${includeDeleted ? "" : "AND deleted_at IS NULL"}
     ORDER BY seq, created_at, id`,
    [spillId],
  );
  return r.rows.map(rowToEntry);
}

/** sha256 over the entry's canonical content: who, when, what. */
export function fieldEntryHash(e: { id: string; spill_id: string; kind: string; payload: unknown; created_by: string; created_at: string }): string {
  return "sha256:" + sha256Hex(canonicalDumps({
    id: e.id, spill_id: e.spill_id, kind: e.kind, payload: e.payload, created_by: e.created_by, created_at: e.created_at,
  }));
}

/** Create an entry (idempotent on id, so a retried offline upload is not duplicated). */
export async function createFieldEntry(
  client: PoolClient,
  spillId: string,
  input: { id: string; kind: string; payload: unknown },
  actor: string,
): Promise<{ entry: FieldEntry; created: boolean }> {
  return withAuditLock(client, async () => {
    const existing = await client.query("SELECT * FROM field_entries WHERE id = $1", [input.id]);
    if (existing.rowCount) {
      if (existing.rows[0].spill_id !== spillId) throw new Error("entry id belongs to another spill");
      return { entry: rowToEntry(existing.rows[0]), created: false };
    }
    const payload = JSON.parse(canonicalDumps(input.payload));
    const created_at = nowUtc();
    const base = { id: input.id, spill_id: spillId, kind: input.kind, payload, created_by: actor, created_at };
    const entry_hash = fieldEntryHash(base);
    await client.query(
      `INSERT INTO field_entries (id, spill_id, kind, payload_json, created_by, created_at, entry_hash)
       VALUES ($1, $2, $3, $4, $5, $6, $7)`,
      [input.id, spillId, input.kind, JSON.stringify(payload), actor, created_at, entry_hash],
    );
    await logLocked(client, spillId, "field_entry_created", actor, { id: input.id, kind: input.kind, values: payload, entry_hash });
    return { entry: { ...base, entry_hash } as FieldEntry, created: true };
  });
}

export async function getFieldEntry(client: PoolClient, spillId: string, entryId: string): Promise<FieldEntry | null> {
  const r = await client.query("SELECT * FROM field_entries WHERE id = $1 AND spill_id = $2", [entryId, spillId]);
  return r.rowCount ? rowToEntry(r.rows[0]) : null;
}

/**
 * Correct an entry in one step: soft-delete the original with a reason and
 * record the corrected copy (linked by `replaces`), both audited, atomically.
 * Idempotent on the replacement id.
 */
export async function correctFieldEntry(
  client: PoolClient,
  spillId: string,
  entryId: string,
  reason: string,
  replacement: { id: string; kind: string; payload: unknown },
  actor: string,
): Promise<{ removed: FieldEntry; entry: FieldEntry } | null> {
  return withAuditLock(client, async () => {
    const dup = await client.query("SELECT * FROM field_entries WHERE id = $1", [replacement.id]);
    if (dup.rowCount) {
      if (dup.rows[0].replaces !== entryId) throw new Error("replacement id already used");
      const orig = await client.query("SELECT * FROM field_entries WHERE id = $1", [entryId]);
      return { removed: rowToEntry(orig.rows[0]), entry: rowToEntry(dup.rows[0]) };
    }
    const r = await client.query("SELECT * FROM field_entries WHERE id = $1 AND spill_id = $2 FOR UPDATE", [entryId, spillId]);
    if (!r.rowCount) return null;
    if (r.rows[0].deleted_at) throw new Error("entry already removed");
    if (r.rows[0].kind !== replacement.kind) throw new Error("a correction must keep the same kind");
    const at = nowUtc();
    const u = await client.query(
      `UPDATE field_entries SET deleted_at = $1, deleted_by = $2, delete_reason = $3 WHERE id = $4 RETURNING *`,
      [at, actor, reason, entryId],
    );
    await logLocked(client, spillId, "field_entry_deleted", actor, {
      id: entryId, kind: r.rows[0].kind, reason, entry_hash: r.rows[0].entry_hash, corrected_by: replacement.id,
    });
    const payload = JSON.parse(canonicalDumps(replacement.payload));
    const base = { id: replacement.id, spill_id: spillId, kind: replacement.kind, payload, created_by: actor, created_at: at };
    const entry_hash = fieldEntryHash(base);
    const ins = await client.query(
      `INSERT INTO field_entries (id, spill_id, kind, payload_json, created_by, created_at, entry_hash, replaces)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8) RETURNING *`,
      [replacement.id, spillId, replacement.kind, JSON.stringify(payload), actor, at, entry_hash, entryId],
    );
    await logLocked(client, spillId, "field_entry_created", actor, {
      id: replacement.id, kind: replacement.kind, values: payload, entry_hash, replaces: entryId,
    });
    return { removed: rowToEntry(u.rows[0]), entry: rowToEntry(ins.rows[0]) };
  });
}

/** Soft delete: the row stays, marked with who, when and why. */
export async function deleteFieldEntry(
  client: PoolClient,
  spillId: string,
  entryId: string,
  reason: string,
  actor: string,
): Promise<FieldEntry | null> {
  return withAuditLock(client, async () => {
    const r = await client.query("SELECT * FROM field_entries WHERE id = $1 AND spill_id = $2 FOR UPDATE", [entryId, spillId]);
    if (!r.rowCount) return null;
    if (r.rows[0].deleted_at) return rowToEntry(r.rows[0]); // already deleted: idempotent
    const at = nowUtc();
    const u = await client.query(
      `UPDATE field_entries SET deleted_at = $1, deleted_by = $2, delete_reason = $3 WHERE id = $4 RETURNING *`,
      [at, actor, reason, entryId],
    );
    await logLocked(client, spillId, "field_entry_deleted", actor, {
      id: entryId, kind: r.rows[0].kind, reason, entry_hash: r.rows[0].entry_hash,
    });
    return rowToEntry(u.rows[0]);
  });
}
