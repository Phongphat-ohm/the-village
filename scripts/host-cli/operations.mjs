import * as p from "@clack/prompts";
import fs from "node:fs";
import path from "node:path";
import {
  getHealthCheckUrl,
  getLocalBaseUrl,
  maskDatabaseUrl,
  normalizeCloudflareTunnelToken,
  randomSecret,
  readEnvDocker,
  renderCaddyfile,
  validateCloudflareTunnelToken,
  writeEnvDocker,
} from "./env.mjs";
import { getLanIps } from "./network.mjs";
import {
  createManualBackup,
  downAllProfiles,
  findAllLocalPostgresVolumes,
  removeDockerVolume,
  restoreBackupFile,
  runCompose,
} from "./docker.mjs";
import { runSetupWizard } from "./wizard.mjs";

export function printOnboardingCard(env) {
  const lanIps = getLanIps();
  const port = env.HOST_PORT || "8080";
  const primaryUrl =
    env.PROXY_MODE === "https" && env.DOMAIN_NAME
      ? `https://${env.DOMAIN_NAME}`
      : env.PROXY_MODE === "tunnel" && env.PUBLIC_URL
        ? env.PUBLIC_URL
        : `http://${lanIps[0]}:${port}`;

  const lines = [
    `URL สำหรับเชื่อมต่อ Desktop App & Web View:`,
    ...(env.PROXY_MODE === "http"
      ? lanIps.map((ip) => `  • LAN / Local : http://${ip}:${port}`)
      : []),
    ...(env.DOMAIN_NAME ? [`  • Public HTTPS: https://${env.DOMAIN_NAME}`] : []),
    ...(env.PUBLIC_URL && !env.DOMAIN_NAME ? [`  • Public URL  : ${env.PUBLIC_URL}`] : []),
    `  • Web View Mode: ${env.WEB_WRITE_ENABLED === "true" ? "Read / Write" : "Read-Only (แนะนำ)"}`,
    `  • Database     : ${env.DB_MODE === "external" ? maskDatabaseUrl(env.DATABASE_URL) : "Local Docker PostgreSQL 16"}`,
    ``,
    `วิธีเชื่อมต่อเครื่องหน้างาน (Desktop App):`,
    `  1. เปิด The Village → ตั้งค่าระบบ → Cloud Sync และข้อขัดแย้ง`,
    `  2. กรอก URL: ${primaryUrl}`,
    `  3. กำหนดรหัสสถานี (S1, S2, ...) และล็อกอินด้วยบัญชีแอดมินบน Server`,
  ];
  p.note(lines.join("\n"), "Station Onboarding Card");
}

export async function bootstrapTenantInteractive(env) {
  const baseUrl = getLocalBaseUrl(env);
  try {
    const cfgRes = await fetch(`${baseUrl}/api/v1/web/config`);
    if (cfgRes.ok) {
      const cfg = await cfgRes.json();
      if (cfg.is_initialized) {
        p.log.info(`เซิร์ฟเวอร์ได้รับการตั้งค่าเริ่มต้นเรียบร้อยแล้ว (${cfg.village_name || "Initialized"})`);
        return;
      }
    }
  } catch {
    // proceed and let POST report connection error
  }

  const villageName = await p.text({ message: "ชื่อหมู่บ้าน", initialValue: "บ้านตัวอย่าง" });
  if (p.isCancel(villageName)) return;
  const adminUsername = await p.text({ message: "ชื่อผู้ใช้ผู้ดูแลระบบ", initialValue: "admin" });
  if (p.isCancel(adminUsername)) return;
  const adminFullName = await p.text({ message: "ชื่อ-นามสกุลผู้ดูแลระบบ", initialValue: "ผู้ดูแลระบบ" });
  if (p.isCancel(adminFullName)) return;
  const adminPassword = await p.password({
    message: "รหัสผ่าน (อย่างน้อย 8 ตัวอักษร)",
    validate: (v) => (!v || v.length < 8 ? "รหัสผ่านต้องมีอย่างน้อย 8 ตัวอักษร" : undefined),
  });
  if (p.isCancel(adminPassword)) return;

  const headers = { "Content-Type": "application/json" };
  if (env.BOOTSTRAP_TOKEN) {
    headers["X-Bootstrap-Token"] = env.BOOTSTRAP_TOKEN;
  }

  try {
    const res = await fetch(`${baseUrl}/api/v1/setup/bootstrap`, {
      method: "POST",
      headers,
      body: JSON.stringify({
        village_name: villageName.trim(),
        admin_username: adminUsername.trim(),
        admin_full_name: adminFullName.trim(),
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

async function editSingleSetting(env) {
  const field = await p.select({
    message: "เลือกการตั้งค่าที่ต้องการแก้ไข",
    options: [
      { value: "PROXY_MODE", label: `สลับโหมดการเข้าถึง (ปัจจุบัน: ${env.PROXY_MODE || "http"})` },
      { value: "WEB_WRITE_ENABLED", label: `สลับโหมด Web View (ปัจจุบัน: ${env.WEB_WRITE_ENABLED === "true" ? "Read/Write" : "Read-Only"})` },
      { value: "IMAGE_SOURCE", label: `แหล่ง Docker Image (ปัจจุบัน: ${env.IMAGE_SOURCE || "prebuilt"})` },
      { value: "AUTO_BACKUP_ENABLED", label: `สำรอง DB อัตโนมัติ (ปัจจุบัน: ${env.AUTO_BACKUP_ENABLED !== "false" ? "เปิด" : "ปิด"})` },
      { value: "HOST_PORT", label: `พอร์ต HTTP (ปัจจุบัน: ${env.HOST_PORT || "8080"})` },
      { value: "DOMAIN_NAME", label: `ชื่อโดเมน Caddy HTTPS (ปัจจุบัน: ${env.DOMAIN_NAME || "-"})` },
      { value: "CLOUDFLARE_TUNNEL_TOKEN", label: `แก้ไข CLOUDFLARE_TUNNEL_TOKEN (ปัจจุบัน: ${env.CLOUDFLARE_TUNNEL_TOKEN ? "ตั้งค่าแล้ว" : "-"})` },
      { value: "CORS_ORIGINS", label: `CORS_ORIGINS (ปัจจุบัน: ${env.CORS_ORIGINS || "-"})` },
      { value: "ROTATE_JWT", label: "สุ่ม JWT_SECRET ใหม่ (ผู้ใช้ทุกเครื่องต้องล็อกอินใหม่)" },
      { value: "LOG_FORMAT", label: `รูปแบบ Log (ปัจจุบัน: ${env.LOG_FORMAT || "json"})` },
    ],
  });
  if (p.isCancel(field)) return env;

  const updated = { ...env };
  if (field === "PROXY_MODE") {
    const mode = await p.select({
      message: "เลือกโหมดการเข้าถึงใหม่",
      initialValue: env.PROXY_MODE || "http",
      options: [
        { value: "http", label: "http — LAN / Local HTTP (หรือใช้ร่วมกับ cloudflared บนเครื่อง Host)" },
        { value: "https", label: "https — Public HTTPS อัตโนมัติด้วย Caddy" },
        { value: "tunnel", label: "tunnel — Cloudflare Tunnel ใน Docker (ต้องใช้ Tunnel แยกเฉพาะ)" },
      ],
    });
    if (p.isCancel(mode)) return env;
    updated.PROXY_MODE = mode;
    if (mode === "http") {
      delete updated.CLOUDFLARE_TUNNEL_TOKEN;
      if (!updated.HOST_PORT) updated.HOST_PORT = "8080";
    } else if (mode === "tunnel" && !updated.CLOUDFLARE_TUNNEL_TOKEN) {
      const val = await p.text({
        message: "ระบุ CLOUDFLARE_TUNNEL_TOKEN (วางเฉพาะ eyJ... หรือทั้งคำสั่ง docker run ก็ได้)",
        validate: (v) => validateCloudflareTunnelToken(v),
      });
      if (p.isCancel(val)) return env;
      updated.CLOUDFLARE_TUNNEL_TOKEN = normalizeCloudflareTunnelToken(val);
    }
  } else if (field === "WEB_WRITE_ENABLED") {
    updated.WEB_WRITE_ENABLED = env.WEB_WRITE_ENABLED === "true" ? "false" : "true";
  } else if (field === "IMAGE_SOURCE") {
    updated.IMAGE_SOURCE = env.IMAGE_SOURCE === "build" ? "prebuilt" : "build";
  } else if (field === "AUTO_BACKUP_ENABLED") {
    updated.AUTO_BACKUP_ENABLED = env.AUTO_BACKUP_ENABLED === "false" ? "true" : "false";
  } else if (field === "HOST_PORT") {
    const val = await p.text({ message: "ระบุพอร์ต HTTP ใหม่", initialValue: env.HOST_PORT || "8080" });
    if (p.isCancel(val)) return env;
    updated.HOST_PORT = val.trim();
  } else if (field === "DOMAIN_NAME") {
    const val = await p.text({ message: "ระบุโดเมนใหม่", initialValue: env.DOMAIN_NAME || "" });
    if (p.isCancel(val)) return env;
    updated.DOMAIN_NAME = val.trim();
    if (updated.DOMAIN_NAME) renderCaddyfile(updated.DOMAIN_NAME);
  } else if (field === "CLOUDFLARE_TUNNEL_TOKEN") {
    p.log.info(
      "คัดลอกเฉพาะข้อความหลัง --token (ขึ้นต้นด้วย eyJ..., ไม่ใช่ Replica ID) จาก Cloudflare Zero Trust → Tunnels → Configure → Docker"
    );
    const val = await p.text({
      message: "ระบุ CLOUDFLARE_TUNNEL_TOKEN ใหม่ (วางเฉพาะ eyJ... หรือทั้งคำสั่ง docker run ก็ได้)",
      validate: (v) => validateCloudflareTunnelToken(v),
    });
    if (p.isCancel(val)) return env;
    updated.CLOUDFLARE_TUNNEL_TOKEN = normalizeCloudflareTunnelToken(val);
    updated.PROXY_MODE = "tunnel";
  } else if (field === "CORS_ORIGINS") {
    const val = await p.text({ message: "ระบุ CORS_ORIGINS", initialValue: env.CORS_ORIGINS || "" });
    if (p.isCancel(val)) return env;
    updated.CORS_ORIGINS = val.trim();
  } else if (field === "ROTATE_JWT") {
    updated.JWT_SECRET = randomSecret(48);
  } else if (field === "LOG_FORMAT") {
    updated.LOG_FORMAT = env.LOG_FORMAT === "pretty" ? "json" : "pretty";
  }

  const saved = writeEnvDocker(updated);
  p.log.success("อัปเดต .env.docker แล้ว กำลังรีสตาร์ตบริการ...");
  runCompose(saved, ["up", "-d", "--force-recreate", "--remove-orphans"]);
  return saved;
}

async function handleBackupAndRestore(env) {
  const mode = await p.select({
    message: "สำรอง / กู้คืนฐานข้อมูล PostgreSQL",
    options: [
      { value: "manual", label: "สั่งสำรองฐานข้อมูลทันที (.sql, mode 0600)" },
      { value: "restore", label: "กู้คืนฐานข้อมูลจากไฟล์ .sql หรือ .sql.gz" },
    ],
  });
  if (p.isCancel(mode)) return;

  if (mode === "manual") {
    const s = p.spinner();
    s.start("กำลังสร้างไฟล์สำรองฐานข้อมูล PostgreSQL...");
    const res = createManualBackup(env);
    if (res.ok) s.stop(`สำรองข้อมูลสำเร็จ: ${res.file}`);
    else s.stop(`สำรองข้อมูลไม่สำเร็จ: ${res.error}`);
    return;
  }

  const dir = "deploy/backups";
  const files = fs.existsSync(dir)
    ? fs
        .readdirSync(dir)
        .filter((f) => f.endsWith(".sql") || f.endsWith(".sql.gz"))
        .sort()
        .reverse()
    : [];

  let chosen = "";
  if (files.length > 0) {
    const sel = await p.select({
      message: "เลือกไฟล์สำรองจาก deploy/backups/",
      options: [
        ...files.map((f) => ({ value: path.join(dir, f), label: f })),
        { value: "__custom__", label: "ระบุเส้นทางไฟล์เอง..." },
      ],
    });
    if (p.isCancel(sel)) return;
    chosen = sel === "__custom__" ? "" : sel;
  }
  if (!chosen) {
    const custom = await p.text({ message: "ระบุเส้นทางไฟล์ .sql หรือ .sql.gz" });
    if (p.isCancel(custom)) return;
    chosen = custom.trim();
  }

  const confirm = await p.confirm({
    message: `ยืนยันการกู้คืนฐานข้อมูลจาก ${chosen}? (ข้อมูลปัจจุบันจะถูกแทนที่)`,
    initialValue: false,
  });
  if (p.isCancel(confirm) || !confirm) return;

  const res = restoreBackupFile(env, chosen);
  if (res.ok) p.log.success("กู้คืนฐานข้อมูลเรียบร้อยแล้ว");
  else p.log.error(`กู้คืนฐานข้อมูลไม่สำเร็จ: ${res.error}`);
}

export async function runOperationsMenu() {
  let env = readEnvDocker();

  while (true) {
    const action = await p.select({
      message: "เมนูจัดการเซิร์ฟเวอร์ (Day-2 Operations)",
      options: [
        { value: "setup", label: "1. ตั้งค่าและ Deploy ใหม่ทั้งหมด (Day-1 Setup Wizard)" },
        { value: "edit_settings", label: "2. แก้ไขการตั้งค่ารายหัวข้อ (.env.docker + Restart)" },
        { value: "station_card", label: "3. แสดง Station Onboarding Card (URL & วิธีเชื่อม Desktop)" },
        { value: "status", label: "4. ตรวจสอบสถานะ Container + Live /health" },
        { value: "logs", label: "5. ดู Log บริการแบบ Real-Time" },
        { value: "services", label: "6. จัดการบริการ (Start / Restart / Stop / Down)" },
        { value: "backup", label: "7. สำรอง & กู้คืนฐานข้อมูล PostgreSQL (.sql / .sql.gz)" },
        { value: "bootstrap", label: "8. สร้างข้อมูลหมู่บ้าน + Admin แรก (One-Shot Bootstrap)" },
        { value: "update", label: "9. อัปเดต & Rebuild Image (--force-recreate)" },
        { value: "exit", label: "ออกจากโปรแกรม" },
      ],
    });

    if (p.isCancel(action) || action === "exit") break;

    if (action === "setup") {
      const next = await runSetupWizard();
      if (next) env = next;
    } else if (action === "edit_settings") {
      env = await editSingleSetting(env);
    } else if (action === "station_card") {
      printOnboardingCard(env);
    } else if (action === "status") {
      runCompose(env, ["ps"]);
      const hUrl = getHealthCheckUrl(env);
      try {
        const res = await fetch(hUrl);
        const body = await res.text();
        p.note(`HTTP ${res.status} — ${body}`, `Live Health (${hUrl})`);
      } catch (err) {
        p.log.warn(`ไม่สามารถเชื่อมต่อ ${hUrl}: ${err.message}`);
      }
    } else if (action === "logs") {
      const svc = await p.select({
        message: "เลือกบริการที่ต้องการดู Log",
        options: [
          { value: "", label: "ทุกบริการ (all)" },
          { value: "api", label: "api (Rust Axum)" },
          { value: "web", label: "web (Nginx Web View)" },
          { value: "postgres", label: "postgres" },
          { value: "caddy", label: "caddy" },
          { value: "cloudflared", label: "cloudflared" },
          { value: "auto-backup", label: "auto-backup" },
        ],
      });
      if (!p.isCancel(svc)) {
        const extra = svc ? ["logs", "-f", "--tail=100", svc] : ["logs", "-f", "--tail=100"];
        runCompose(env, extra);
      }
    } else if (action === "services") {
      const op = await p.select({
        message: "เลือกคำสั่งจัดการบริการ",
        options: [
          { value: "up", label: "Start (up -d)" },
          { value: "restart", label: "Restart" },
          { value: "stop", label: "Stop" },
          { value: "down", label: "Down (หยุดและลบ Container ทุก Profile — ข้อมูล DB Volume ยังคงอยู่)" },
          { value: "reset_db", label: "ล้างฐานข้อมูล Local PostgreSQL เริ่มใหม่ทั้งหมด (ลบ DB Volume!)" },
        ],
      });
      if (!p.isCancel(op)) {
        if (op === "up") runCompose(env, ["up", "-d", "--remove-orphans"]);
        else if (op === "restart") runCompose(env, ["restart"]);
        else if (op === "stop") runCompose(env, ["stop"]);
        else if (op === "down") {
          const ok = await p.confirm({
            message: "ยืนยันหยุดและลบ Container ทุก Profile? (Volume ฐานข้อมูลจะไม่ถูกลบ)",
            initialValue: false,
          });
          if (!p.isCancel(ok) && ok) downAllProfiles(env);
        } else if (op === "reset_db") {
          const vols = findAllLocalPostgresVolumes();
          if (vols.length === 0) {
            p.log.info("ไม่พบ Local PostgreSQL Volume ที่ต้องลบ");
          } else {
            const phrase = await p.text({
              message: `พิมพ์คำว่า RESET เพื่อยืนยันการลบฐานข้อมูลทั้งหมด (${vols.join(", ")})`,
              validate: (v) => (v?.trim() !== "RESET" ? "กรุณาพิมพ์ RESET ตัวพิมพ์ใหญ่เพื่อยืนยัน" : undefined),
            });
            if (!p.isCancel(phrase)) {
              downAllProfiles(env);
              for (const v of vols) removeDockerVolume(v);
              p.log.success("ลบ Volume ฐานข้อมูลเดิมทั้งหมดแล้ว กำลังเปิดระบบใหม่แบบฐานข้อมูลว่างเปล่า...");
              runCompose(env, ["up", "-d", "--force-recreate", "--remove-orphans"]);
            }
          }
        }
      }
    } else if (action === "backup") {
      await handleBackupAndRestore(env);
    } else if (action === "bootstrap") {
      await bootstrapTenantInteractive(env);
    } else if (action === "update") {
      const mode = await p.select({
        message: "เลือกรูปแบบการอัปเดต",
        options: [
          { value: "pull", label: "ดึง Image ล่าสุดจาก GHCR (pull + up -d --force-recreate)" },
          { value: "build", label: "Build ใหม่แบบใช้ Cache (up -d --build --force-recreate)" },
          { value: "clean", label: "Clean Build ไม่ใช้ Cache (build --no-cache + up -d --force-recreate)" },
        ],
      });
      if (!p.isCancel(mode)) {
        if (mode === "pull") {
          runCompose(env, ["pull"]);
          runCompose(env, ["up", "-d", "--force-recreate", "--remove-orphans"]);
        } else if (mode === "build") {
          const buildEnv = { ...env, IMAGE_SOURCE: "build" };
          runCompose(buildEnv, ["up", "-d", "--build", "--force-recreate", "--remove-orphans"]);
        } else if (mode === "clean") {
          const buildEnv = { ...env, IMAGE_SOURCE: "build" };
          runCompose(buildEnv, ["build", "--no-cache"]);
          runCompose(buildEnv, ["up", "-d", "--force-recreate", "--remove-orphans"]);
        }
      }
    }
  }
}
