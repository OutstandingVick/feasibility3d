/**
 * Offline smoke test: loads the demo, walks the spill flow, and reports any
 * external network request (everything must come from localhost), console
 * errors, or missing satellite panel.
 *
 *   node scripts/check-offline.mjs      # against http://localhost:4000
 *   FEASIBILITY3D_URL=http://localhost:4000 node scripts/check-offline.mjs
 */
import { chromium } from "playwright";

const BASE = process.env.FEASIBILITY3D_URL ?? "http://localhost:4000";
const isLocal = (u) => u.hostname === "localhost" || u.hostname === "127.0.0.1";

const external = new Set();
const consoleErrors = [];
const broken = [];

const browser = await chromium.launch();
try {
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
  page.on("request", (req) => {
    const u = new URL(req.url());
    if (!isLocal(u)) external.add(req.url());
  });
  // TILES_OPTIONAL=1 (CI): the basemap tiles are not in git, so a missing tile
  // is not a failure there; any other 404 still is.
  const tilesOptional = process.env.TILES_OPTIONAL === "1";
  page.on("response", (r) => {
    if (tilesOptional && r.status() === 404 && !new URL(r.url()).pathname.startsWith("/tiles/")) {
      consoleErrors.push(`404 ${r.url()}`);
    }
  });
  page.on("console", (m) => {
    if (m.type() !== "error") return;
    if (tilesOptional && /Failed to load resource: .*404/.test(m.text())) return; // reported above unless a tile
    consoleErrors.push(m.text());
  });
  page.on("pageerror", (e) => consoleErrors.push(String(e)));

  // Home ("alarm"): map + tiles load.
  await page.goto(BASE, { waitUntil: "networkidle" });
  await page.waitForSelector(".leaflet-container", { timeout: 30000 });
  await page.waitForTimeout(2500);
  const tileUrls = await page.evaluate(() =>
    [...document.querySelectorAll("img.leaflet-tile")].map((i) => i.getAttribute("src")),
  );
  const tileTotal = tileUrls.length;
  const tileLocal = tileUrls.every((u) => u && u.includes("/tiles/"));
  if (!tileLocal) broken.push(`map basemap tiles not all local (${tileTotal})`);

  // Spill detail: click through each tab, then satellite panel.
  await page.goto(`${BASE}/spills/SPL-0001`, { waitUntil: "networkidle" });
  await page.getByText("SPL-0001", { exact: false }).first().waitFor({ timeout: 15000 });
  for (const tab of [
    "Overview", "Quantification", "Impact", "Integrity",
    "Regulatory forms", "Evidence", "Audit log", "Satellite",
  ]) {
    await page.getByRole("button", { name: tab, exact: true }).click().catch(() => {});
    await page.waitForTimeout(250);
  }
  await page.getByRole("button", { name: "Satellite", exact: true }).click();
  const satImg = page.locator("img[alt*='Sentinel-2']");
  const satVisible = await satImg.count().then((n) => n > 0);
  if (!satVisible) broken.push("satellite panel image not rendered");
  else {
    const ok = await satImg.first().evaluate((el) => el.complete && el.naturalWidth > 0).catch(() => false);
    if (!ok) broken.push(`satellite image failed to load (src ${await satImg.first().getAttribute("src")})`);
  }

  // SPL-0001 only: reveal the test answer key.
  await page.goto(`${BASE}/spills/SPL-0001`, { waitUntil: "networkidle" });
  await page.getByRole("button", { name: "Reveal test answer" }).click().catch(() => broken.push("SPL-0001: no Reveal test answer button"));
  await page.locator("[data-diff=volume]").waitFor({ timeout: 10000 }).catch(() => broken.push("SPL-0001: answer key not shown"));

  // Spills list: calibrated spills say so.
  await page.goto(`${BASE}/spills`, { waitUntil: "networkidle" });
  const calibrated = await page.locator("[data-calibrated]").count();
  if (calibrated !== 4) broken.push(`spills list: ${calibrated} calibrated volumes (expected 4)`);

  // Every demo spill page renders (with its source badge) and its tabs open.
  for (const id of ["SPL-0002", "SPL-0003", "SPL-0004", "SPL-0005"]) {
    await page.goto(`${BASE}/spills/${id}`, { waitUntil: "networkidle" });
    const badge = await page.locator("[data-source]").first().waitFor({ timeout: 15000 }).then(() => true).catch(() => false);
    if (!badge) broken.push(`${id}: no source badge`);
    if (!(await page.locator("[data-nosdra-comparison]").count())) broken.push(`${id}: no NOSDRA comparison`);
    if (await page.locator("[data-answer-key]").count()) broken.push(`${id}: answer key shown on a non-simulated spill`);
    for (const tab of ["Quantification", "Impact", "Integrity", "Overview"]) {
      await page.getByRole("button", { name: tab, exact: true }).click().catch(() => {});
      await page.waitForTimeout(200);
    }
  }

  console.log("map tiles:", `${tileTotal}`, tileLocal ? "(all local)" : "(NOT local)");
  console.log("external requests:", external.size ? [...external] : "none");
  console.log("console/page errors:", consoleErrors.length ? consoleErrors : "none");
  console.log("broken:", broken.length ? broken : "none");
  await browser.close();
  process.exit(external.size || consoleErrors.length || broken.length ? 1 : 0);
} catch (e) {
  console.error("smoke test error:", e);
  await browser.close();
  process.exit(1);
}