import * as p from "@clack/prompts";
import fs from "node:fs";
import path from "node:path";
import { execSync, spawn, spawnSync } from "node:child_process";

import { buildComposeArgs, REQUIRED_FILES } from "./env.mjs";

export function commandExists(cmd) {
  try {
    execSync(cmd, { stdio: "ignore" });
    return true;
  } catch {
    return false;
  }
}

export function isDockerDaemonRunning() {
  return commandExists("docker info");
}

export async function waitForDockerDaemon(timeoutMs = 45000, intervalMs = 2000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (isDockerDaemonRunning()) return true;
    await new Promise((r) => setTimeout(r, intervalMs));
  }
  return false;
}

export function tryStartDockerDesktop() {
  if (process.platform === "win32") {
    const candidates = [
      "C:\\Program Files\\Docker\\Docker\\Docker Desktop.exe",
      `${process.env.ProgramFiles || "C:\\Program Files"}\\Docker\\Docker\\Docker Desktop.exe`,
    ];
    for (const exe of candidates) {
      if (fs.existsSync(exe)) {
        spawn(exe, [], { detached: true, stdio: "ignore" }).unref();
        return true;
      }
    }
    return false;
  }
  if (process.platform === "darwin") {
    spawn("open", ["-a", "Docker"], { detached: true, stdio: "ignore" }).unref();
    return true;
  }
  return false;
}

export async function runSystemPreflight() {
  const nodeMajor = Number(process.versions.node.split(".")[0]);
  if (nodeMajor < 18) {
    p.log.error(`ต้องการ Node.js >= 18 (ปัจจุบันคือ v${process.versions.node})`);
    return false;
  }

  const missing = REQUIRED_FILES.filter((f) => !fs.existsSync(f));
  if (missing.length > 0) {
    p.log.error(`ไม่พบไฟล์ deploy ที่จำเป็น:\n  - ${missing.join("\n  - ")}`);
    return false;
  }

  if (!commandExists("docker --version")) {
    p.log.error("ไม่พบ Docker CLI กรุณาติดตั้ง Docker Desktop / Docker Engine ก่อนใช้งาน");
    return false;
  }

  if (!commandExists("docker compose version")) {
    p.log.error("ไม่พบ Docker Compose v2 กรุณาอัปเดต Docker");
    return false;
  }

  if (!isDockerDaemonRunning()) {
    p.log.warn("Docker Daemon ยังไม่ได้เปิดทำงาน");
    if (process.platform === "win32" || process.platform === "darwin") {
      const start = await p.confirm({
        message: "ต้องการเปิด Docker Desktop อัตโนมัติและรอให้พร้อมใช้งานหรือไม่?",
        initialValue: true,
      });
      if (!p.isCancel(start) && start && tryStartDockerDesktop()) {
        const s = p.spinner();
        s.start("กำลังรอ Docker Daemon พร้อมใช้งาน (สูงสุด 45 วินาที)...");
        const ok = await waitForDockerDaemon(45000, 2000);
        if (ok) {
          s.stop("Docker Daemon พร้อมใช้งานแล้ว");
          return true;
        }
        s.stop("รอ Docker Daemon หมดเวลา กรุณาเปิด Docker Desktop ด้วยตนเองแล้วลองใหม่");
        return false;
      }
    }
    return false;
  }

  return true;
}

export function findLocalPostgresVolume() {
  try {
    const out = execSync('docker volume ls --format "{{.Name}}"', { encoding: "utf8" });
    return out
      .split(/\r?\n/)
      .map((s) => s.trim())
      .find((name) => name.endsWith("village_pgdata")) || null;
  } catch {
    return null;
  }
}

export function removeDockerVolume(volumeName) {
  const res = spawnSync("docker", ["volume", "rm", volumeName], { stdio: "inherit" });
  return res.status === 0;
}

export function testExternalPostgres(databaseUrl) {
  const res = spawnSync(
    "docker",
    [
      "run",
      "--rm",
      "--add-host=host.docker.internal:host-gateway",
      "-e",
      "PGCONNECT_TIMEOUT=8",
      "postgres:16-alpine",
      "psql",
      databaseUrl,
      "-tAc",
      "SELECT version();",
    ],
    { encoding: "utf8" }
  );
  if (res.status === 0) {
    return { ok: true, version: (res.stdout || "").trim() };
  }
  return { ok: false, error: (res.stderr || res.stdout || "Connection failed").trim() };
}

export function runCompose(env, extraArgs) {
  const args = ["compose", ...buildComposeArgs(env), ...extraArgs];
  const res = spawnSync("docker", args, { stdio: "inherit" });
  return res.status === 0;
}

export async function waitForHealth(url, timeoutMs = 60000, intervalMs = 2000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    try {
      const ctrl = new AbortController();
      const timer = setTimeout(() => ctrl.abort(), 3000);
      const res = await fetch(url, { signal: ctrl.signal });
      clearTimeout(timer);
      if (res.ok) return true;
    } catch {
      // retry until healthy
    }
    await new Promise((r) => setTimeout(r, intervalMs));
  }
  return false;
}

export function createManualBackup(env) {
  fs.mkdirSync("deploy/backups", { recursive: true });
  const ts = new Date().toISOString().replace(/[-:T]/g, "").slice(0, 15);
  const outFile = path.join("deploy", "backups", `village_manual_${ts}.sql`);

  let res;
  if ((env.DB_MODE || "local") === "local") {
    const args = [
      "compose",
      ...buildComposeArgs(env),
      "exec",
      "-T",
      "postgres",
      "pg_dump",
      "-U",
      env.POSTGRES_USER || "village",
      "-d",
      env.POSTGRES_DB || "the_village",
      "--clean",
      "--if-exists",
    ];
    res = spawnSync("docker", args, { encoding: "utf8", maxBuffer: 256 * 1024 * 1024 });
  } else {
    res = spawnSync(
      "docker",
      [
        "run",
        "--rm",
        "--add-host=host.docker.internal:host-gateway",
        "postgres:16-alpine",
        "pg_dump",
        env.DATABASE_URL,
        "--clean",
        "--if-exists",
      ],
      { encoding: "utf8", maxBuffer: 256 * 1024 * 1024 }
    );
  }

  if (res.status !== 0) {
    return { ok: false, error: res.stderr || "pg_dump failed" };
  }
  fs.writeFileSync(outFile, res.stdout, { mode: 0o600 });
  return { ok: true, file: outFile };
}

export function restoreBackupFile(env, filePath) {
  const absPath = path.resolve(filePath);
  if (!fs.existsSync(absPath)) {
    return { ok: false, error: `ไม่พบไฟล์ ${absPath}` };
  }
  const isGz = absPath.endsWith(".gz");
  const dir = path.dirname(absPath);
  const base = path.basename(absPath);

  if ((env.DB_MODE || "local") === "local") {
    const shellCmd = isGz
      ? `gunzip -c /restore/${base} | psql -v ON_ERROR_STOP=1 -U "${env.POSTGRES_USER || "village"}" -d "${env.POSTGRES_DB || "the_village"}"`
      : `psql -v ON_ERROR_STOP=1 -U "${env.POSTGRES_USER || "village"}" -d "${env.POSTGRES_DB || "the_village"}" < /restore/${base}`;
    // Run via compose run/exec using ephemeral postgres container on the same network or stdin pipe
    const raw = fs.readFileSync(absPath);
    if (isGz) {
      const gunzip = spawnSync(
        "docker",
        [
          "run",
          "--rm",
          "-v",
          `${dir}:/restore:ro`,
          "alpine:3.20",
          "sh",
          "-c",
          `gunzip -c "/restore/${base}"`,
        ],
        { maxBuffer: 256 * 1024 * 1024 }
      );
      if (gunzip.status !== 0) {
        return { ok: false, error: gunzip.stderr?.toString() || "gunzip failed" };
      }
      const res = spawnSync(
        "docker",
        [
          "compose",
          ...buildComposeArgs(env),
          "exec",
          "-T",
          "postgres",
          "psql",
          "-v",
          "ON_ERROR_STOP=1",
          "-U",
          env.POSTGRES_USER || "village",
          "-d",
          env.POSTGRES_DB || "the_village",
        ],
        { input: gunzip.stdout, stdio: ["pipe", "inherit", "inherit"] }
      );
      return { ok: res.status === 0, error: res.status === 0 ? undefined : `psql exit ${res.status}` };
    }
    void shellCmd;
    const res = spawnSync(
      "docker",
      [
        "compose",
        ...buildComposeArgs(env),
        "exec",
        "-T",
        "postgres",
        "psql",
        "-v",
        "ON_ERROR_STOP=1",
        "-U",
        env.POSTGRES_USER || "village",
        "-d",
        env.POSTGRES_DB || "the_village",
      ],
      { input: raw, stdio: ["pipe", "inherit", "inherit"] }
    );
    return { ok: res.status === 0, error: res.status === 0 ? undefined : `psql exit ${res.status}` };
  }

  // External DB restore via ephemeral postgres:16-alpine container
  const cmd = isGz
    ? `gunzip -c "/restore/${base}" | psql -v ON_ERROR_STOP=1 "$DATABASE_URL"`
    : `psql -v ON_ERROR_STOP=1 "$DATABASE_URL" < "/restore/${base}"`;
  const res = spawnSync(
    "docker",
    [
      "run",
      "--rm",
      "--add-host=host.docker.internal:host-gateway",
      "-e",
      `DATABASE_URL=${env.DATABASE_URL}`,
      "-v",
      `${dir}:/restore:ro`,
      "postgres:16-alpine",
      "sh",
      "-c",
      cmd,
    ],
    { stdio: "inherit" }
  );
  return { ok: res.status === 0, error: res.status === 0 ? undefined : `restore exit ${res.status}` };
}
