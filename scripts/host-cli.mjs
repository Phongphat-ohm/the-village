#!/usr/bin/env node
import * as p from "@clack/prompts";
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import { execSync, spawnSync } from "node:child_process";

const REQUIRED_FILES = [
  "Dockerfile",
  "Dockerfile.web",
  "docker-compose.yml",
  "deploy/docker-compose.build.yml",
  "deploy/docker-compose.http.yml",
  "deploy/docker-compose.local-db.yml",
  "deploy/nginx/default.conf",
  "deploy/caddy/Caddyfile.template",
  "deploy/scripts/auto-backup.sh",
];

function randomSecret(len = 48) {
  return crypto.randomBytes(len).toString("base64url").slice(0, len);
}

function getLanIp() {
  const ifaces = os.networkInterfaces();
  for (const list of Object.values(ifaces)) {
    for (const info of list ?? []) {
      if (info.family === "IPv4" && !info.internal) return info.address;
    }
  }
  return "127.0.0.1";
}

function checkDocker() {
  try {
    execSync("docker compose version", { stdio: "ignore" });
    return true;
  } catch {
    return false;
  }
}

function readEnvDocker() {
  const map = {};
  if (!fs.existsSync(".env.docker")) return map;
  for (const line of fs.readFileSync(".env.docker", "utf8").split(/\r?\n/)) {
    const idx = line.indexOf("=");
    if (idx > 0 && !line.trim().startsWith("#")) {
      map[line.slice(0, idx).trim()] = line.slice(idx + 1).trim();
    }
  }
  return map;
}

function buildComposeArgs(env) {
  const files = ["-f", "docker-compose.yml"];
  const profiles = ["--profile", "auto-backup"];
  if ((env.IMAGE_SOURCE || "build") === "build") {
    files.push("-f", "deploy/docker-compose.build.yml");
  }
  if ((env.DB_MODE || "local") === "local") {
    files.push("-f", "deploy/docker-compose.local-db.yml");
    profiles.push("--profile", "local-db");
  }
  const proxy = env.PROXY_MODE || "http";
  if (proxy === "http") files.push("-f", "deploy/docker-compose.http.yml");
  else if (proxy === "https") profiles.push("--profile", "https");
  else if (proxy === "tunnel") profiles.push("--profile", "tunnel");
  return [...files, ...profiles];
}

function printOnboardingCard(env) {
  const lanIp = getLanIp();
  const port = env.HOST_PORT || "8080";
  const url =
    env.PROXY_MODE === "https" && env.DOMAIN_NAME
      ? `https://${env.DOMAIN_NAME}`
      : `http://${lanIp}:${port}`;
  p.note(
    [
      `URL สำหรับเชื่อมต่อ Desktop App & Web View:`,
      `  • LAN / Local : http://${lanIp}:${port}`,
      ...(env.DOMAIN_NAME ? [`  • Public HTTPS: https://${env.DOMAIN_NAME}`] : []),
      ``,
      `วิธีเชื่อมต่อเครื่องหน้างาน (Desktop App):`,
      `  1. เปิด The Village → ตั้งค่าระบบ → Cloud Sync และข้อขัดแย้ง`,
      `  2. กรอก URL: ${url}`,
      `  3. กำหนดรหัสสถานี (S1, S2, ...) และล็อกอินด้วยบัญชีแอดมินบน Server`,
    ].join("\n"),
    "Station Onboarding Card"
  );
}

async function setupWizard() {
  const imageSource = await p.select({
    message: "เลือกแหล่ง Docker Image",
    options: [
      { value: "build", label: "Build จากซอร์สโค้ดในเครื่องนี้ (แนะนำสำหรับทดสอบ/Self-Host ทันที)" },
      { value: "ghcr", label: "ดึง Image สำเร็จรูปจาก GHCR (เร็ว ไม่ต้องคอมไพล์ Rust)" },
    ],
  });
  if (p.isCancel(imageSource)) return;

  const dbMode = await p.select({
    message: "เลือกฐานข้อมูล PostgreSQL",
    options: [
      { value: "local", label: "Local Docker PostgreSQL 16 (แนะนำ — พร้อมใช้งานทันที)" },
      { value: "external", label: "External Managed PostgreSQL (Supabase / Neon / RDS)" },
    ],
  });
  if (p.isCancel(dbMode)) return;

  let pgPass = randomSecret(20);
  let databaseUrl = `postgres://village:${pgPass}@postgres:5432/the_village`;
  if (dbMode === "external") {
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

  let domainName = "";
  let tunnelToken = "";
  if (proxyMode === "https") {
    const d = await p.text({
      message: "ระบุชื่อโดเมน (เช่น village.example.com)",
      validate: (v) => (!v?.trim() ? "กรุณาระบุชื่อโดเมน" : undefined),
    });
    if (p.isCancel(d)) return;
    domainName = d.trim();
    const tpl = fs.readFileSync("deploy/caddy/Caddyfile.template", "utf8");
    fs.writeFileSync("deploy/caddy/Caddyfile", tpl.replace("{$DOMAIN_NAME}", domainName), "utf8");
  } else if (proxyMode === "tunnel") {
    const t = await p.text({
      message: "ระบุ CLOUDFLARE_TUNNEL_TOKEN",
      validate: (v) => (!v?.trim() ? "กรุณาระบุ Tunnel Token" : undefined),
    });
    if (p.isCancel(t)) return;
    tunnelToken = t.trim();
  }

  const webWrite = await p.confirm({
    message: "เปิดสิทธิ์ให้แก้ไขข้อมูลผ่าน Browser Web View หรือไม่? (ค่าเริ่มต้น: ปิด Read-Only)",
    initialValue: false,
  });
  if (p.isCancel(webWrite)) return;

  const jwtSecret = randomSecret(48);
  const envLines = [
    `IMAGE_SOURCE=${imageSource}`,
    `DB_MODE=${dbMode}`,
    `PROXY_MODE=${proxyMode}`,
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
    `BACKUP_CRON=0 2 * * *`,
    `BACKUP_RETENTION_DAYS=14`,
    ...(domainName ? [`DOMAIN_NAME=${domainName}`, `CORS_ORIGINS=https://${domainName}`] : []),
    ...(tunnelToken ? [`CLOUDFLARE_TUNNEL_TOKEN=${tunnelToken}`] : []),
  ];

  fs.writeFileSync(".env.docker", envLines.join("\n") + "\n", { mode: 0o600 });
  p.log.success("สร้างไฟล์ .env.docker เรียบร้อยแล้ว (JWT_SECRET 48 ตัวอักษร, mode 0600)");

  const env = readEnvDocker();
  printOnboardingCard(env);

  const startNow = await p.confirm({
    message: "เริ่มรัน Docker Compose Stack ทันทีหรือไม่?",
    initialValue: true,
  });
  if (!p.isCancel(startNow) && startNow) {
    const args = buildComposeArgs(env);
    spawnSync("docker", ["compose", ...args, "up", "-d", "--build"], { stdio: "inherit" });
  }
}

async function bootstrapTenant() {
  const env = readEnvDocker();
  const port = env.HOST_PORT || "8080";
  const baseUrl =
    env.PROXY_MODE === "https" && env.DOMAIN_NAME
      ? `https://${env.DOMAIN_NAME}`
      : `http://127.0.0.1:${port}`;

  const villageName = await p.text({ message: "ชื่อหมู่บ้าน", initialValue: "บ้านตัวอย่าง" });
  if (p.isCancel(villageName)) return;
  const adminUsername = await p.text({ message: "ชื่อผู้ใช้ผู้ดูแลระบบ", initialValue: "admin" });
  if (p.isCancel(adminUsername)) return;
  const adminFullName = await p.text({ message: "ชื่อ-นามสกุลผู้ดูแลระบบ", initialValue: "ผู้ดูแลระบบ" });
  if (p.isCancel(adminFullName)) return;
  const adminPassword = await p.password({ message: "รหัสผ่าน (อย่างน้อย 6 ตัวอักษร)" });
  if (p.isCancel(adminPassword)) return;

  try {
    const res = await fetch(`${baseUrl}/api/v1/setup/bootstrap`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        village_name: villageName,
        admin_username: adminUsername,
        admin_full_name: adminFullName,
        admin_password: adminPassword,
      }),
    });
    const data = await res.json();
    if (!res.ok) {
      p.log.error(`Bootstrap ไม่สำเร็จ: ${data?.error?.message || res.status}`);
    } else {
      p.log.success(`ตั้งค่า Tenant และผู้ดูแลระบบบน Server เรียบร้อยแล้ว (${data.admin_username})`);
    }
  } catch (err) {
    p.log.error(`ไม่สามารถเชื่อมต่อ ${baseUrl} ได้: ${err.message}`);
  }
}

async function main() {
  p.intro("The Village — Self-Hosting Manager (pnpm host)");

  const missing = REQUIRED_FILES.filter((f) => !fs.existsSync(f));
  if (missing.length > 0) {
    p.log.warn(`ไม่พบไฟล์ deploy บางรายการ: ${missing.join(", ")}`);
  }
  if (!checkDocker()) {
    p.log.warn("ไม่พบ Docker Compose v2 ในเครื่อง กรุณาติดตั้ง Docker Desktop ก่อนใช้งาน");
  }

  const env = readEnvDocker();
  const args = buildComposeArgs(env);

  const action = await p.select({
    message: "เลือกคำสั่งที่ต้องการดำเนินการ",
    options: [
      { value: "setup", label: "ตั้งค่าและเริ่มรัน Cloud Server (.env.docker + Docker Compose)" },
      { value: "bootstrap", label: "สร้างข้อมูลหมู่บ้าน + บัญชี Admin แรกบน Server (One-Shot Bootstrap)" },
      { value: "card", label: "แสดง Station Onboarding Card (URL & วิธีเชื่อม Desktop)" },
      { value: "status", label: "ตรวจสอบสถานะ Container (docker compose ps)" },
      { value: "logs", label: "ดู Log ล่าสุดของ API Server" },
      { value: "backup", label: "สั่งสำรองฐานข้อมูล PostgreSQL ทันที (--once)" },
      { value: "stop", label: "หยุดการทำงานของ Stack" },
    ],
  });
  if (p.isCancel(action)) {
    p.outro("ยกเลิกการทำงาน");
    return;
  }

  if (action === "setup") {
    await setupWizard();
  } else if (action === "bootstrap") {
    await bootstrapTenant();
  } else if (action === "card") {
    printOnboardingCard(env);
  } else if (action === "status") {
    spawnSync("docker", ["compose", ...args, "ps"], { stdio: "inherit" });
  } else if (action === "logs") {
    spawnSync("docker", ["compose", ...args, "logs", "--tail", "100", "api"], { stdio: "inherit" });
  } else if (action === "backup") {
    spawnSync("docker", ["compose", ...args, "run", "--rm", "auto-backup", "--once"], { stdio: "inherit" });
  } else if (action === "stop") {
    spawnSync("docker", ["compose", ...args, "down"], { stdio: "inherit" });
  }

  p.outro("เสร็จสิ้นการทำงาน");
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
