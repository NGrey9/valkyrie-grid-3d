#!/usr/bin/env node
/**
 * Cross-platform 1-command dev launcher for ValkyrieGrid 3D.
 * Starts Python GRID analytics backend (port 8040) + Vite 3D frontend (port 5175)
 * with clean SIGINT / SIGTERM shutdown.
 */

import { spawn, spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const repoRoot = path.resolve(__dirname, "..");
const frontendDir = path.join(repoRoot, "frontend");
const backendScript = path.join(repoRoot, "backend", "server.py");

function loadDotEnv(envFile) {
  if (!fs.existsSync(envFile)) return {};
  const out = {};
  const lines = fs.readFileSync(envFile, "utf8").split(/\r?\n/);
  for (const raw of lines) {
    const line = raw.trim();
    if (!line || line.startsWith("#")) continue;
    const eqIdx = line.indexOf("=");
    if (eqIdx <= 0) continue;
    const key = line.slice(0, eqIdx).trim();
    let val = line.slice(eqIdx + 1).trim();
    if (
      (val.startsWith('"') && val.endsWith('"')) ||
      (val.startsWith("'") && val.endsWith("'"))
    ) {
      val = val.slice(1, -1);
    }
    if (!(key in process.env)) {
      out[key] = val;
    }
  }
  return out;
}

function resolvePythonBin() {
  if (process.env.PYTHON) return process.env.PYTHON;
  const candidates = process.platform === "win32" ? ["python", "py"] : ["python3", "python"];
  for (const bin of candidates) {
    const probe = spawnSync(bin, ["--version"], { stdio: "ignore" });
    if (probe.status === 0) return bin;
  }
  return process.platform === "win32" ? "python" : "python3";
}

function resolveViteBin() {
  const candidates = [
    path.join(repoRoot, "node_modules", "vite", "bin", "vite.js"),
    path.join(frontendDir, "node_modules", "vite", "bin", "vite.js"),
  ];
  for (const candidate of candidates) {
    if (fs.existsSync(candidate)) return candidate;
  }
  throw new Error(
    "Vite binary not found in node_modules/vite/bin/vite.js. Run `npm install` first."
  );
}

const dotenvVars = loadDotEnv(path.join(repoRoot, ".env"));
const sharedEnv = {
  ...dotenvVars,
  ...process.env,
  PORT: process.env.PORT || dotenvVars.PORT || "8040",
};

const pythonBin = resolvePythonBin();
const viteBin = resolveViteBin();
const backendPort = sharedEnv.PORT;
const frontendPort = sharedEnv.VITE_PORT || "5175";

console.log(
  `[valkyrie-dev] Starting backend (http://127.0.0.1:${backendPort}) + Vite (http://127.0.0.1:${frontendPort})...`
);

const children = [];
let shuttingDown = false;

function terminateChild(child) {
  if (!child || child.killed || child.exitCode !== null) return;
  try {
    child.kill("SIGTERM");
  } catch {
    // Ignore if already exited
  }
}

function shutdown(exitCode = 0) {
  if (shuttingDown) return;
  shuttingDown = true;
  for (const child of children) {
    terminateChild(child);
  }
  setTimeout(() => {
    process.exit(exitCode);
  }, 150);
}

const backendProc = spawn(pythonBin, [backendScript], {
  cwd: repoRoot,
  env: sharedEnv,
  stdio: "inherit",
});
children.push(backendProc);

const frontendProc = spawn(process.execPath, [viteBin, "--port", frontendPort], {
  cwd: frontendDir,
  env: sharedEnv,
  stdio: "inherit",
});
children.push(frontendProc);

backendProc.on("error", (err) => {
  if (!shuttingDown) {
    console.error(`[valkyrie-dev] Failed to start backend: ${err.message}`);
    shutdown(1);
  }
});

frontendProc.on("error", (err) => {
  if (!shuttingDown) {
    console.error(`[valkyrie-dev] Failed to start frontend: ${err.message}`);
    shutdown(1);
  }
});

backendProc.on("exit", (code, signal) => {
  if (!shuttingDown) {
    console.error(
      `[valkyrie-dev] Backend exited unexpectedly (code=${code}, signal=${signal}).`
    );
    shutdown(code ?? 1);
  }
});

frontendProc.on("exit", (code, signal) => {
  if (!shuttingDown) {
    console.error(
      `[valkyrie-dev] Frontend exited unexpectedly (code=${code}, signal=${signal}).`
    );
    shutdown(code ?? 1);
  }
});

process.on("SIGINT", () => shutdown(0));
process.on("SIGTERM", () => shutdown(0));
