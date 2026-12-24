#!/usr/bin/env node
import * as p from "@clack/prompts";
import crypto from "node:crypto";
import fs from "node:fs";
import { execSync, spawnSync } from "node:child_process";

function randomSecret(len = 48) {
  return crypto.randomBytes(len).toString("base64url").slice(0, len);
}

function checkDocker() {
  try {
    execSync("docker compose version", { stdio: "ignore" });
    return true;
  } catch {
    return false;
  }
}

async function setupWizard() {
  const dbMode = await p.select({
    message: "เลือกฐานข้อมูล PostgreSQL",
    options: [
      { value: "local", label: "Local Docker PostgreSQL 16 (แนะนำ — พร้อมใช้งานทันที)" },
      { value: "external", label: "External Managed PostgreSQL (Supabase / Neon / RDS)" },
    ],
  });
  if (p.isCancel(dbMode)) return;

  let databaseUrl = "postgres://village:changeme@postgres:5432/the_village";
  let pgPass = randomSecret(20);
  if (dbMode === "local") {
    databaseUrl = `postgres://village:${pgPass}@postgres:5432/the_village`;
  } else {
    const ext = await p.text({
      message: "ระบุ DATABASE_URL (เช่น postgres://user:pass@host:5432/db?sslmode=require)",
      validate: (v) => (!v?.trim() ? "กรุณาระบุ DATABASE_URL" : undefined),
    });
    if (p.isCancel(ext)) return;
    databaseUrl = ext.replace(/localhost|127\.0\.0\.1/g, "host.docker.internal");
  }

  const proxyMode = await p.select({
    message: "เลือกโหมดการเข้าถึงเซิร์ฟเวอร์",
    options: [
      { value: "http", label: "LAN HTTP (พอร์ต 8080 สำหรับใช้งานในวงแลน)" },
      { value: "https", label: "Public HTTPS อัตโนมัติด้วย Caddy (ต้องมี Domain)" },
      { value: "tunnel", label: "Cloudflare Tunnel (ไม่ต้องเปิดพอร์ต Firewall)" },
    ],
  });
  if (p.isCancel(proxyMode)) return;

  const webWrite = await p.confirm({
    message: "เปิดสิทธิ์ให้แก้ไขข้อมูลผ่าน Browser Web View หรือไม่? (ค่าเริ่มต้น: ปิด Read-Only)",
    initialValue: false,
  });
  if (p.isCancel(webWrite)) return;

  const jwtSecret = randomSecret(48);
  const envContent = [
    `DATABASE_URL=${databaseUrl}`,
    `POSTGRES_USER=village`,
    `POSTGRES_PASSWORD=${pgPass}`,
    `POSTGRES_DB=the_village`,
    `JWT_SECRET=${jwtSecret}`,
    `BIND_ADDR=0.0.0.0:8080`,
    `RUN_MIGRATIONS=true`,
    `WEB_WRITE_ENABLED=${webWrite ? "true" : "false"}`,
    `LOG_FORMAT=json`,
    `RUST_LOG=village_server=info,tower_http=info`,
    `HOST_PORT=8080`,
  ].join("\n") + "\n";

  fs.writeFileSync(".env.docker", envContent, { mode: 0o600 });
  p.log.success("สร้างไฟล์ .env.docker เรียบร้อยแล้ว (JWT_SECRET 48 ตัวอักษร, mode 0600)");

  const files = ["-f", "docker-compose.yml", "-f", "deploy/docker-compose.build.yml"];
  const profiles = ["--profile", "auto-backup"];
  if (dbMode === "local") {
    files.push("-f", "deploy/docker-compose.local-db.yml");
    profiles.push("--profile", "local-db");
  }
  if (proxyMode === "http") {
    files.push("-f", "deploy/docker-compose.http.yml");
  } else if (proxyMode === "https") {
    profiles.push("--profile", "https");
  } else {
    profiles.push("--profile", "tunnel");
  }

  const startNow = await p.confirm({
    message: "เริ่มรัน Docker Compose Stack ทันทีหรือไม่?",
    initialValue: true,
  });
  if (!p.isCancel(startNow) && startNow) {
    spawnSync("docker", ["compose", ...files, ...profiles, "up", "-d", "--build"], {
      stdio: "inherit",
    });
  }
}

async function main() {
  p.intro("The Village — Self-Hosting Manager (pnpm host)");
  if (!checkDocker()) {
    p.log.warn("ไม่พบ Docker Compose v2 ในเครื่อง กรุณาติดตั้ง Docker Desktop ก่อนใช้งาน");
  }

  const action = await p.select({
    message: "เลือกคำสั่งที่ต้องการดำเนินการ",
    options: [
      { value: "setup", label: "ตั้งค่าและเริ่มรัน Cloud Server (.env.docker + Docker Compose)" },
      { value: "status", label: "ตรวจสอบสถานะ Container (docker compose ps)" },
      { value: "logs", label: "ดู Log ล่าสุดของ API Server" },
      { value: "stop", label: "หยุดการทำงานของ Stack" },
    ],
  });
  if (p.isCancel(action)) {
    p.outro("ยกเลิกการทำงาน");
    return;
  }

  if (action === "setup") {
    await setupWizard();
  } else if (action === "status") {
    spawnSync("docker", ["compose", "ps"], { stdio: "inherit" });
  } else if (action === "logs") {
    spawnSync("docker", ["compose", "logs", "--tail", "100", "api"], { stdio: "inherit" });
  } else if (action === "stop") {
    spawnSync("docker", ["compose", "down"], { stdio: "inherit" });
  }

  p.outro("เสร็จสิ้นการทำงาน");
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
