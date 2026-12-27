import * as p from "@clack/prompts";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { execSync, spawn, spawnSync } from "node:child_process";

import { buildComposeArgs, REQUIRED_FILES } from "./env.mjs";

const MIN_NODE_MAJOR = 18;
const REC_NODE_MAJOR = 20;
const MIN_CPU = 1;
const REC_CPU = 2;
const MIN_RAM_GB = 1.5;
const REC_RAM_GB = 2.0;
const MIN_DISK_GB = 5;
const REC_DISK_GB = 10;

function getFreeDiskGb(targetPath = process.cwd()) {
  try {
    if (typeof fs.statfsSync === "function") {
      const s = fs.statfsSync(targetPath);
      return Number(((s.bavail * s.bsize) / (1024 ** 3)).toFixed(1));
    }
  } catch {
    // ignore on unsupported environments
  }
  return null;
}

function tryInstallTool(kind) {
  if (kind === "docker") {
    if (process.platform === "win32") {
      if (!commandExists("winget --version")) return false;
      const r = spawnSync(
        "winget",
        ["install", "--id", "Docker.DockerDesktop", "-e", "--source", "winget", "--accept-package-agreements", "--accept-source-agreements"],
        { stdio: "inherit" }
      );
      return r.status === 0;
    }
    if (process.platform === "darwin") {
      if (!commandExists("brew --version")) return false;
      const r = spawnSync("brew", ["install", "--cask", "docker"], { stdio: "inherit" });
      return r.status === 0;
    }
    if (process.platform === "linux") {
      const r = spawnSync("sh", ["-c", "curl -fsSL https://get.docker.com | sudo sh"], { stdio: "inherit" });
      return r.status === 0;
    }
  }
  if (kind === "git") {
    if (process.platform === "win32" && commandExists("winget --version")) {
      const r = spawnSync(
        "winget",
        ["install", "--id", "Git.Git", "-e", "--source", "winget", "--accept-package-agreements", "--accept-source-agreements"],
        { stdio: "inherit" }
      );
      return r.status === 0;
    }
    if (process.platform === "linux" && commandExists("apt-get --version")) {
      const r = spawnSync("sh", ["-c", "sudo apt-get update -y && sudo apt-get install -y git"], { stdio: "inherit" });
      return r.status === 0;
    }
  }
  return false;
}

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
  const report = [];
  let warnings = 0;
  let errors = 0;

  // 1. Hardware & Node.js minimum requirements
  const nodeMajor = Number(process.versions.node.split(".")[0]);
  if (nodeMajor >= REC_NODE_MAJOR) {
    report.push(`[OK]   Node.js v${process.versions.node} (แนะนำ >= ${REC_NODE_MAJOR})`);
  } else if (nodeMajor >= MIN_NODE_MAJOR) {
    report.push(`[WARN] Node.js v${process.versions.node} (ผ่านขั้นต่ำ ${MIN_NODE_MAJOR}, แนะนำ >= ${REC_NODE_MAJOR} LTS)`);
    warnings++;
  } else {
    report.push(`[FAIL] Node.js v${process.versions.node} (ต้องการ >= ${MIN_NODE_MAJOR})`);
    errors++;
  }

  const cpuCores = os.cpus()?.length || 1;
  if (cpuCores >= REC_CPU) {
    report.push(`[OK]   CPU: ${cpuCores} cores (แนะนำ >= ${REC_CPU})`);
  } else if (cpuCores >= MIN_CPU) {
    report.push(`[WARN] CPU: ${cpuCores} core (ผ่านขั้นต่ำ ${MIN_CPU}, แนะนำ >= ${REC_CPU} cores)`);
    warnings++;
  } else {
    report.push(`[FAIL] CPU: ${cpuCores} core (ต่ำกว่าขั้นต่ำ ${MIN_CPU})`);
    errors++;
  }

  const ramGb = Number((os.totalmem() / (1024 ** 3)).toFixed(2));
  if (ramGb >= REC_RAM_GB) {
    report.push(`[OK]   RAM: ${ramGb} GB (แนะนำ >= ${REC_RAM_GB} GB)`);
  } else if (ramGb >= MIN_RAM_GB) {
    report.push(`[WARN] RAM: ${ramGb} GB (ผ่านขั้นต่ำ ${MIN_RAM_GB} GB, แนะนำ >= ${REC_RAM_GB} GB)`);
    warnings++;
  } else {
    report.push(`[WARN] RAM: ${ramGb} GB (ต่ำกว่าขั้นต่ำ ${MIN_RAM_GB} GB — อาจช้าขณะ build/backup)`);
    warnings++;
  }

  const diskGb = getFreeDiskGb(process.cwd());
  if (diskGb !== null) {
    if (diskGb >= REC_DISK_GB) {
      report.push(`[OK]   Disk ว่าง: ${diskGb} GB (แนะนำ >= ${REC_DISK_GB} GB)`);
    } else if (diskGb >= MIN_DISK_GB) {
      report.push(`[WARN] Disk ว่าง: ${diskGb} GB (ผ่านขั้นต่ำ ${MIN_DISK_GB} GB, แนะนำ >= ${REC_DISK_GB} GB)`);
      warnings++;
    } else {
      report.push(`[FAIL] Disk ว่าง: ${diskGb} GB (ต่ำกว่าขั้นต่ำ ${MIN_DISK_GB} GB)`);
      errors++;
    }
  }

  // 2. Deploy files check
  const missingFiles = REQUIRED_FILES.filter((f) => !fs.existsSync(f));
  if (missingFiles.length > 0) {
    report.push(`[FAIL] ไม่พบไฟล์ deploy ที่จำเป็น: ${missingFiles.join(", ")}`);
    errors++;
  } else {
    report.push(`[OK]   ไฟล์ deploy ครบทั้ง ${REQUIRED_FILES.length} ไฟล์`);
  }

  // 3. Git (optional warning + offer auto-install)
  if (commandExists("git --version")) {
    report.push("[OK]   Git พร้อมใช้งาน");
  } else {
    report.push("[WARN] ไม่พบ Git (จำเป็นเฉพาะตอนดึงอัปเดตโค้ด)");
    warnings++;
  }

  // 4. Docker CLI & Compose v2
  const hasDocker = commandExists("docker --version");
  if (hasDocker) {
    report.push("[OK]   Docker CLI พร้อมใช้งาน");
  } else {
    report.push("[FAIL] ไม่พบ Docker CLI");
    errors++;
  }

  const hasCompose = hasDocker && commandExists("docker compose version");
  if (hasCompose) {
    report.push("[OK]   Docker Compose v2 พร้อมใช้งาน");
  } else if (hasDocker) {
    report.push("[FAIL] ไม่พบ Docker Compose v2");
    errors++;
  }

  p.note(report.join("\n"), "รายงานตรวจสอบความพร้อมของระบบ (System Readiness)");

  // Offer auto-install if Docker is missing
  if (!hasDocker) {
    const installDocker = await p.confirm({
      message: "ต้องการติดตั้ง Docker อัตโนมัติเลยหรือไม่?",
      initialValue: true,
    });
    if (!p.isCancel(installDocker) && installDocker) {
      const installed = tryInstallTool("docker");
      if (!installed) {
        p.log.error("ติดตั้ง Docker อัตโนมัติไม่สำเร็จ กรุณาติดตั้ง Docker Desktop / Docker Engine ด้วยตนเอง");
        return false;
      }
      if (!commandExists("docker --version")) {
        p.log.warn("ติดตั้ง Docker แล้ว กรุณาเปิด Terminal/PowerShell ใหม่แล้วรัน pnpm host อีกครั้ง");
        return false;
      }
      errors = Math.max(0, errors - 1);
    } else {
      return false;
    }
  }

  if (errors > 0) {
    p.log.error(`พบปัญหาที่ต้องแก้ไขก่อนดำเนินการต่อ (${errors} รายการ)`);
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
    } else if (process.platform === "linux") {
      const startLinux = await p.confirm({
        message: "ต้องการรัน sudo systemctl start docker หรือไม่?",
        initialValue: true,
      });
      if (!p.isCancel(startLinux) && startLinux) {
        spawnSync("sudo", ["systemctl", "start", "docker"], { stdio: "inherit" });
        if (isDockerDaemonRunning()) return true;
      }
    }
    return false;
  }

  if (warnings > 0) {
    p.log.warn(`ระบบพร้อมใช้งาน แต่มีคำเตือน ${warnings} รายการตามรายงานด้านบน`);
  }

  return true;
}

export function findLocalPostgresVolume() {
  try {
    const out = execSync('docker volume ls --format "{{.Name}}"', { encoding: "utf8" });
    return out
      .split(/\r?\n/)
      .map((s) => s.trim())
      .find((name) => name === "the-village_village_pgdata" || name.endsWith("village_pgdata")) || null;
  } catch {
    return null;
  }
}

export function findAllLocalPostgresVolumes() {
  try {
    const out = execSync('docker volume ls --format "{{.Name}}"', { encoding: "utf8" });
    return out
      .split(/\r?\n/)
      .map((s) => s.trim())
      .filter((name) => name.endsWith("village_pgdata"));
  } catch {
    return [];
  }
}

export function removeDockerVolume(volumeName) {
  // Stop & remove postgres container first so `docker volume rm` never fails with "volume is in use"
  spawnSync("docker", ["rm", "-f", "thevillage-postgres"], { stdio: "ignore" });
  const res = spawnSync("docker", ["volume", "rm", volumeName], { stdio: "inherit" });
  return res.status === 0;
}

/**
 * Removes containers belonging to compose profiles that are currently inactive
 * (Docker Compose `--remove-orphans` does not remove declared profiled services).
 */
export function cleanupInactiveProfileContainers(env) {
  const proxy = env.PROXY_MODE || "http";
  const toRemove = [];
  if (proxy !== "tunnel") toRemove.push("thevillage-tunnel");
  if (proxy !== "https") toRemove.push("thevillage-caddy");
  if (env.AUTO_BACKUP_ENABLED === "false") toRemove.push("thevillage-backup");
  if ((env.DB_MODE || "local") !== "local") toRemove.push("thevillage-postgres");

  for (const name of toRemove) {
    spawnSync("docker", ["rm", "-f", name], { stdio: "ignore" });
  }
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

/**
 * Ensures the local Docker PostgreSQL user's password matches `.env.docker`.
 * PostgreSQL only applies POSTGRES_PASSWORD on initial empty-volume init, so if
 * `village_pgdata` already existed with an older password, `api` fails with 28P01.
 * Running `ALTER USER` via local Unix socket (`docker exec`) reconciles it safely
 * with zero data loss.
 */
export function syncLocalPostgresPassword(env) {
  if ((env.DB_MODE || "local") !== "local" || !env.POSTGRES_PASSWORD) return true;
  const baseArgs = ["compose", ...buildComposeArgs(env)];
  const upPg = spawnSync("docker", [...baseArgs, "up", "-d", "--wait", "postgres"], {
    stdio: "inherit",
  });
  if (upPg.status !== 0) return false;

  const pgUser = (env.POSTGRES_USER || "village").replace(/[^A-Za-z0-9_]/g, "");
  const pgDb = (env.POSTGRES_DB || "the_village").replace(/[^A-Za-z0-9_]/g, "");
  const escapedPass = String(env.POSTGRES_PASSWORD).replace(/'/g, "''");
  const sql = `ALTER USER "${pgUser}" WITH PASSWORD '${escapedPass}';`;

  const alt = spawnSync(
    "docker",
    ["exec", "-i", "thevillage-postgres", "psql", "-U", pgUser, "-d", pgDb, "-v", "ON_ERROR_STOP=1"],
    { input: sql, stdio: ["pipe", "ignore", "pipe"], encoding: "utf8" }
  );
  if (alt.status !== 0 && alt.stderr) {
    console.warn(`[host-cli] คำเตือน: ไม่สามารถซิงก์รหัสผ่าน PostgreSQL อัตโนมัติได้: ${alt.stderr.trim()}`);
  }
  return true;
}

export function runCompose(env, extraArgs) {
  if (extraArgs[0] === "up") {
    cleanupInactiveProfileContainers(env);
    if ((env.DB_MODE || "local") === "local") {
      syncLocalPostgresPassword(env);
    }
  }
  const args = ["compose", ...buildComposeArgs(env), ...extraArgs];
  const res = spawnSync("docker", args, { stdio: "inherit" });
  return res.status === 0;
}

export function downAllProfiles(env) {
  const args = [
    "compose",
    "--env-file",
    ".env.docker",
    "-f",
    "docker-compose.yml",
    "--profile",
    "local-db",
    "--profile",
    "https",
    "--profile",
    "tunnel",
    "--profile",
    "auto-backup",
    "down",
    "--remove-orphans",
  ];
  const res = spawnSync("docker", args, { stdio: "inherit" });
  void env;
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
