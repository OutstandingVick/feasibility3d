/**
 * Demo orchestration: make Feasibility3D run fully offline, end to end.
 *
 *   npm run demo
 *
 * 1. Fail fast with "Start Docker Desktop first" if Docker is not running.
 * 2. Start the f3d-pg Postgres container (if stopped) and wait until it
 *    accepts connections.
 * 3. Seed SPL-0001 (idempotent/reset), then build in offline mode.
 * 4. Free port 4000, start the server, and print "DEMO READY → <url>", then
 *    open the browser.
 */
import { execSync, spawn } from "node:child_process";
import { openSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const PORT = 4000;
const URL = `http://localhost:${PORT}`;
const DB = "f3d-pg";

const log = (m) => console.log(m);
const fail = (m) => { console.error(m); process.exit(1); };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// Quiet command: return null on any failure, stdout string on success.
function run(cmd) {
  try {
    return execSync(cmd, { cwd: ROOT, stdio: ["ignore", "pipe", "ignore"] }).toString().trim();
  } catch {
    return null;
  }
}

// 1. Docker must be running.
if (run("docker info") === null) fail("Start Docker Desktop first");

// 2. Ensure f3d-pg is up, then wait for Postgres.
const state = run(`docker inspect -f '{{.State.Running}}' ${DB}`);
if (state === null) fail(`container "${DB}" not found — see docker-compose.yml`);
if (state !== "true") {
  log(`starting ${DB}…`);
  if (run(`docker start ${DB}`) === null) fail(`failed to start ${DB}`);
}
log("waiting for Postgres…");
let pgReady = false;
for (let i = 0; i < 90; i++) {
  if (run(`docker exec ${DB} pg_isready -U postgres`) !== null) { pgReady = true; break; }
  await sleep(1000);
}
if (!pgReady) fail("Postgres did not become ready");

// 3. Seed + 4. build.
log("seeding SPL-0001…");
execSync("npm run demo:seed", { cwd: ROOT, stdio: "inherit" });
log("building (offline)…");
execSync("npm run build", { cwd: ROOT, stdio: "inherit", env: { ...process.env, NEXT_PUBLIC_OFFLINE: "1", NEXT_PUBLIC_DEMO: "1" } });

// 5. Free the port before starting.
try {
  const pids = execSync(`lsof -tiTCP:${PORT} -sTCP:LISTEN`, { stdio: "pipe" })
    .toString().trim().split("\n").filter(Boolean);
  for (const pid of pids) {
    try { process.kill(Number(pid)); log(`freed port ${PORT} (pid ${pid})`); } catch { /* already gone */ }
  }
} catch { /* nothing listening */ }

// 6. Start the server (detached, logs to /tmp/f3d-demo.log).
log("starting server…");
const logFd = openSync("/tmp/f3d-demo.log", "a");
const child = spawn(path.join(ROOT, "node_modules", ".bin", "next"), ["start", "-p", String(PORT)], {
  cwd: ROOT,
  detached: true,
  stdio: ["ignore", logFd, logFd],
  env: { ...process.env, NEXT_PUBLIC_OFFLINE: "1", NEXT_PUBLIC_DEMO: "1" },
});
child.unref();

// Wait for the server.
let up = false;
for (let i = 0; i < 60; i++) {
  await sleep(500);
  try {
    const res = await fetch(`${URL}/api/health`, { signal: AbortSignal.timeout(2000) });
    if (res.ok) { up = true; break; }
  } catch { /* not yet */ }
}
if (!up) fail("server did not start — see /tmp/f3d-demo.log");

// 7. Ready.
log(`DEMO READY → ${URL}`);
const [bin, args] =
  process.platform === "darwin" ? ["open", [URL]]
  : process.platform === "win32" ? ["cmd", ["/c", "start", "", URL]]
  : ["xdg-open", [URL]];
spawn(bin, args, { detached: true, stdio: "ignore" }).unref();