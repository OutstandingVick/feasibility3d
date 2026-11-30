/* eslint-disable @typescript-eslint/no-require-imports */
const { app, BrowserWindow, dialog } = require("electron");
const { spawn } = require("node:child_process");
const fs = require("node:fs");
const net = require("node:net");
const path = require("node:path");

const isPackaged = app.isPackaged;
const appRoot = isPackaged ? app.getAppPath() : path.resolve(__dirname, "..");
const nextRoot = path.join(appRoot, ".next", "standalone");
const postgresRoot = isPackaged
  ? path.join(process.resourcesPath, "postgres")
  : path.join(appRoot, "desktop", "postgres");
const dataRoot = path.join(app.getPath("userData"), "data");
const postgresData = path.join(dataRoot, "postgres");
const logRoot = path.join(dataRoot, "logs");
const nextPort = 3210;

let postgres;
let nextServer;

function platformKey() {
  return `${process.platform}-${process.arch}`;
}

function executable(name) {
  const suffix = process.platform === "win32" ? ".exe" : "";
  return path.join(postgresRoot, platformKey(), "bin", `${name}${suffix}`);
}

function run(command, args, options = {}) {
  return new Promise((resolve, reject) => {
    const child = spawn(command, args, { stdio: "ignore", ...options });
    child.once("error", reject);
    child.once("exit", (code, signal) => {
      if (code === 0) resolve();
      else reject(new Error(`${path.basename(command)} exited with ${code ?? signal}`));
    });
  });
}

function waitForPort(port, host) {
  return new Promise((resolve, reject) => {
    const deadline = Date.now() + 30000;
    const attempt = () => {
      const socket = net.createConnection({ port, host });
      socket.once("connect", () => {
        socket.destroy();
        resolve();
      });
      socket.once("error", () => {
        socket.destroy();
        if (Date.now() >= deadline) reject(new Error(`Timed out waiting for ${host}:${port}`));
        else setTimeout(attempt, 250);
      });
    };
    attempt();
  });
}

async function startPostgres() {
  const initdb = executable("initdb");
  const pgCtl = executable("pg_ctl");
  if (!fs.existsSync(initdb) || !fs.existsSync(pgCtl)) {
    throw new Error(
      `PostgreSQL binaries for ${platformKey()} are missing. ` +
      `Place initdb${process.platform === "win32" ? ".exe" : ""} and pg_ctl${process.platform === "win32" ? ".exe" : ""} in ${path.dirname(initdb)}.`,
    );
  }

  fs.mkdirSync(dataRoot, { recursive: true });
  fs.mkdirSync(logRoot, { recursive: true });
  if (!fs.existsSync(path.join(postgresData, "PG_VERSION"))) {
    await run(initdb, ["-D", postgresData, "--auth=trust", "--encoding=UTF8"]);
  }

  const logFile = path.join(logRoot, "postgres.log");
  postgres = spawn(pgCtl, [
    "-D", postgresData,
    "-l", logFile,
    "-o", `-p ${process.env.FEASIBILITY3D_PG_PORT || 35432}`,
    "start",
  ], { stdio: "ignore" });
  await waitForPort(Number(process.env.FEASIBILITY3D_PG_PORT || 35432), "127.0.0.1");
}

async function startNext() {
  const server = path.join(nextRoot, "server.js");
  if (!fs.existsSync(server)) {
    throw new Error("The standalone Next.js build is missing. Run `npm run build` first.");
  }

  const databaseUrl = `postgresql://127.0.0.1:${process.env.FEASIBILITY3D_PG_PORT || 35432}/postgres`;
  nextServer = spawn(process.execPath, [server], {
    cwd: nextRoot,
    env: {
      ...process.env,
      APP_ENV: "development",
      COOKIE_SECURE: "false",
      COOKIE_SAMESITE: "lax",
      DATABASE_URL: databaseUrl,
      HOSTNAME: "127.0.0.1",
      PORT: String(nextPort),
      NODE_ENV: "production",
    },
    stdio: "ignore",
  });
  await waitForPort(nextPort, "127.0.0.1");
}

async function stop() {
  if (nextServer && !nextServer.killed) nextServer.kill();
  if (postgres && !postgres.killed) {
    try {
      await run(executable("pg_ctl"), ["-D", postgresData, "stop", "-m", "fast"]);
    } catch {
      // The app is already exiting; there is nothing useful to recover here.
    }
  }
}

async function createWindow() {
  await startPostgres();
  await startNext();
  const window = new BrowserWindow({
    width: 1440,
    height: 900,
    minWidth: 1024,
    minHeight: 700,
    webPreferences: {
      contextIsolation: true,
      nodeIntegration: false,
    },
  });
  await window.loadURL(`http://127.0.0.1:${nextPort}`);
}

app.whenReady().then(async () => {
  try {
    await createWindow();
  } catch (error) {
    dialog.showErrorBox("Feasibility3D could not start", error instanceof Error ? error.message : String(error));
    await stop();
    app.quit();
  }
});

app.on("before-quit", (event) => {
  event.preventDefault();
  stop().finally(() => app.exit(0));
});

app.on("window-all-closed", () => {
  if (process.platform !== "darwin") app.quit();
});

app.on("activate", () => {
  if (BrowserWindow.getAllWindows().length === 0) createWindow();
});

process.on("SIGINT", () => app.quit());
process.on("SIGTERM", () => app.quit());
