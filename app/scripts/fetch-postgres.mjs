import { createHash } from "node:crypto";
import { createWriteStream } from "node:fs";
import { mkdtemp, mkdir, readFile, rm, stat } from "node:fs/promises";
import https from "node:https";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { spawn } from "node:child_process";

const VERSION = "19.0.0";
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const outputRoot = path.join(root, "desktop", "postgres");

const targets = {
  "win32-x64": { triple: "x86_64-pc-windows-msvc", executable: "initdb.exe" },
  "win32-arm64": { triple: "aarch64-pc-windows-msvc", executable: "initdb.exe" },
  "darwin-x64": { triple: "x86_64-apple-darwin", executable: "initdb" },
  "darwin-arm64": { triple: "aarch64-apple-darwin", executable: "initdb" },
  "linux-x64": { triple: "x86_64-unknown-linux-gnu", executable: "initdb" },
  "linux-arm64": { triple: "aarch64-unknown-linux-gnu", executable: "initdb" },
};

const args = process.argv.slice(2);
const targetNames = args.includes("--all")
  ? Object.keys(targets)
  : args.flatMap((arg, index) => arg === "--target" ? [args[index + 1]] : []);
const selected = targetNames.length > 0 ? targetNames : [`${process.platform}-${process.arch}`];

for (const target of selected) {
  if (!targets[target]) {
    throw new Error(`Unsupported target "${target}". Choose: ${Object.keys(targets).join(", ")}`);
  }
}

function download(url, destination) {
  return new Promise((resolve, reject) => {
    const request = https.get(url, (response) => {
      if (response.statusCode >= 300 && response.statusCode < 400 && response.headers.location) {
        response.resume();
        download(new URL(response.headers.location, url).toString(), destination).then(resolve, reject);
        return;
      }
      if (response.statusCode !== 200) {
        response.resume();
        reject(new Error(`Download failed (${response.statusCode}): ${url}`));
        return;
      }
      const output = createWriteStream(destination);
      response.pipe(output);
      output.once("finish", () => output.close(resolve));
      output.once("error", reject);
    });
    request.once("error", reject);
  });
}

async function sha256(file) {
  const hash = createHash("sha256");
  hash.update(await readFile(file));
  return hash.digest("hex");
}

function run(command, args, cwd) {
  return new Promise((resolve, reject) => {
    const child = spawn(command, args, { cwd, stdio: "inherit" });
    child.once("error", reject);
    child.once("exit", (code) => code === 0 ? resolve() : reject(new Error(`${command} exited with ${code}`)));
  });
}

async function fetchTarget(target) {
  const { triple, executable } = targets[target];
  const archiveName = `postgresql-${VERSION}-${triple}.tar.gz`;
  const baseUrl = `https://github.com/theseus-rs/postgresql-binaries/releases/download/${VERSION}`;
  const tempRoot = await mkdtemp(path.join(os.tmpdir(), "feasibility3d-postgres-"));
  const archive = path.join(tempRoot, archiveName);
  const checksumFile = `${archive}.sha256`;
  const destination = path.join(outputRoot, target);

  try {
    console.log(`Downloading PostgreSQL ${VERSION} for ${target}...`);
    await download(`${baseUrl}/${archiveName}`, archive);
    await download(`${baseUrl}/${archiveName}.sha256`, checksumFile);
    const expected = (await readFile(checksumFile, "utf8")).trim().split(/\s+/)[0].toLowerCase();
    if (await sha256(archive) !== expected) throw new Error(`Checksum mismatch for ${target}`);

    await rm(destination, { recursive: true, force: true });
    await mkdir(destination, { recursive: true });
    await run("tar", ["-xzf", archive, "-C", destination, "--strip-components=1"]);
    await stat(path.join(destination, "bin", executable));
    console.log(`Installed ${target} at ${destination}`);
  } finally {
    await rm(tempRoot, { recursive: true, force: true });
  }
}

await Promise.all(selected.map(fetchTarget));
