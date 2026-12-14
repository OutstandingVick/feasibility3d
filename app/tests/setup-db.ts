/**
 * DB tests TRUNCATE tables, so they run against their own database
 * (feasibility3d_test by default), never the demo/app one. Created on first run.
 */
import { Client } from "pg";

export const TEST_DATABASE_URL =
  process.env.TEST_DATABASE_URL ?? "postgres://postgres:postgres@localhost:5435/feasibility3d_test";

export default async function setup() {
  const url = new URL(TEST_DATABASE_URL);
  const name = url.pathname.slice(1);
  if (!/^[a-z0-9_]+$/i.test(name)) throw new Error(`bad test database name: ${name}`);
  url.pathname = "/postgres";
  const admin = new Client({ connectionString: url.toString() });
  try {
    await admin.connect();
  } catch {
    return; // no local Postgres: DB tests will fail on their own, as before
  }
  const r = await admin.query("SELECT 1 FROM pg_database WHERE datname = $1", [name]);
  if (r.rowCount === 0) await admin.query(`CREATE DATABASE "${name}"`);
  await admin.end();
}
