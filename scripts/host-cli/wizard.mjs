import * as p from "@clack/prompts";
import {
  buildPostgresUrl,
  getHealthCheckUrl,
  getLocalBaseUrl,
  maskDatabaseUrl,
  normalizeCloudflareTunnelToken,
  randomSecret,
  readEnvDocker,
  renderCaddyfile,
  rewriteLocalhostForDocker,
  validateCloudflareTunnelToken,
  writeEnvDocker,
} from "./env.mjs";
import {
  allowUfwHttpHttps,
  checkPortAvailable,
  detectLinuxUfw,
  getPublicIpv4,
  resolveDomainIpv4,
} from "./network.mjs";
import {
  findAllLocalPostgresVolumes,
  removeDockerVolume,
  runCompose,
  testExternalPostgres,
  waitForHealth,
} from "./docker.mjs";
import { bootstrapTenantInteractive, printOnboardingCard } from "./operations.mjs";

export async function runSetupWizard() {
  const existing = readEnvDocker();

  // Group 1 — Docker Image Source
  const imageSource = await p.select({
    message: "[1/5] เลือกแหล่ง Docker Image",
    initialValue: existing.IMAGE_SOURCE || "prebuilt",
    options: [
      {
        value: "prebuilt",
        label: "ดึง Image สำเร็จรูปจาก GHCR (แนะนำ — ใช้เวลา ~30 วินาที, ใช้ RAM น้อย)",
      },
      {
        value: "build",
        label: "Build จากซอร์สโค้ดในเครื่องนี้ (deploy/docker-compose.build.yml)",
      },
    ],
  });
  if (p.isCancel(imageSource)) return null;

  // Group 2 — PostgreSQL Database + Live Connection Test + Auto Backup
  const dbMode = await p.select({
    message: "[2/5] เลือกฐานข้อมูล PostgreSQL",
    initialValue: existing.DB_MODE || "local",
    options: [
      { value: "local", label: "Local Docker PostgreSQL 16 (แนะนำ — พร้อมใช้งานทันที)" },
      { value: "external", label: "External PostgreSQL (Supabase / Neon / RDS / Host PG)" },
    ],
  });
  if (p.isCancel(dbMode)) return null;

  let pgUser = existing.POSTGRES_USER || "village";
  let pgDb = existing.POSTGRES_DB || "the_village";
  let pgPass = existing.POSTGRES_PASSWORD || randomSecret(24);
  let databaseUrl = `postgres://${pgUser}:${pgPass}@postgres:5432/${pgDb}`;
  let finalDbMode = dbMode;

  if (dbMode === "local") {
    const existingVols = findAllLocalPostgresVolumes();
    if (existingVols.length > 0) {
      p.log.warn(
        `ตรวจพบฐานข้อมูล Local PostgreSQL เดิม (${existingVols.join(", ")}) — หากเก็บไว้ระบบจะใช้ข้อมูลเดิมต่อ`
      );
      const rmVol = await p.confirm({
        message: `ต้องการล้าง Volume เดิม (${existingVols.join(", ")}) เพื่อเริ่มฐานข้อมูลเปล่าใหม่ทั้งหมดหรือไม่? (ข้อมูลเก่าจะหาย!)`,
        initialValue: !existing.POSTGRES_PASSWORD,
      });
      if (!p.isCancel(rmVol) && rmVol) {
        for (const v of existingVols) {
          removeDockerVolume(v);
        }
        pgPass = randomSecret(24);
        databaseUrl = `postgres://${pgUser}:${pgPass}@postgres:5432/${pgDb}`;
        p.log.success("ลบ Volume ฐานข้อมูลเดิมแล้ว ระบบจะสร้างฐานข้อมูลใหม่ว่างเปล่าเมื่อเริ่มรัน");
      }
    }
  } else {
    while (true) {
      const inputMode = await p.select({
        message: "รูปแบบการกรอกข้อมูลเชื่อมต่อ External PostgreSQL",
        options: [
          { value: "url", label: "วาง DATABASE_URL เต็มรูปแบบ" },
          { value: "fields", label: "กรอกทีละช่อง (Host, Port, DB, User, Password, SSL)" },
        ],
      });
      if (p.isCancel(inputMode)) return null;

      let candidateUrl = "";
      if (inputMode === "url") {
        const raw = await p.text({
          message: "DATABASE_URL (เช่น postgres://user:pass@host:5432/db?sslmode=require)",
          initialValue: existing.DATABASE_URL || "",
          validate: (v) => (!v?.trim() ? "กรุณาระบุ DATABASE_URL" : undefined),
        });
        if (p.isCancel(raw)) return null;
        candidateUrl = raw.trim();
      } else {
        const host = await p.text({ message: "Host", initialValue: "localhost" });
        if (p.isCancel(host)) return null;
        const port = await p.text({ message: "Port", initialValue: "5432" });
        if (p.isCancel(port)) return null;
        const db = await p.text({ message: "Database name", initialValue: "the_village" });
        if (p.isCancel(db)) return null;
        const user = await p.text({ message: "Username", initialValue: "postgres" });
        if (p.isCancel(user)) return null;
        const password = await p.password({ message: "Password" });
        if (p.isCancel(password)) return null;
        const sslmode = await p.select({
          message: "SSL Mode",
          options: [
            { value: "prefer", label: "prefer (แนะนำ)" },
            { value: "require", label: "require (Managed Cloud DB)" },
            { value: "disable", label: "disable (LAN/Local)" },
          ],
        });
        if (p.isCancel(sslmode)) return null;
        candidateUrl = buildPostgresUrl({
          host: host.trim(),
          port: port.trim(),
          db: db.trim(),
          user: user.trim(),
          password,
          sslmode,
        });
      }

      const rw = rewriteLocalhostForDocker(candidateUrl);
      if (rw.rewritten) {
        const useRewrite = await p.confirm({
          message: "ตรวจพบ localhost/127.0.0.1 — เปลี่ยนเป็น host.docker.internal เพื่อให้ Container เข้าถึงได้หรือไม่?",
          initialValue: true,
        });
        if (!p.isCancel(useRewrite) && useRewrite) {
          candidateUrl = rw.url;
        }
      }

      const s = p.spinner();
      s.start(`กำลังทดสอบเชื่อมต่อ PostgreSQL (${maskDatabaseUrl(candidateUrl)}) จากในเครือข่าย Docker...`);
      const testRes = testExternalPostgres(candidateUrl);
      if (testRes.ok) {
        s.stop(`เชื่อมต่อสำเร็จ: ${testRes.version.split(",")[0]}`);
        databaseUrl = candidateUrl;
        break;
      }
      s.stop(`เชื่อมต่อไม่สำเร็จ: ${testRes.error}`);
      const nextStep = await p.select({
        message: "ต้องการดำเนินการอย่างไรต่อ?",
        options: [
          { value: "retry", label: "แก้ไขข้อมูลเชื่อมต่อและทดสอบใหม่" },
          { value: "local", label: "สลับไปใช้ Local Docker PostgreSQL 16 แทน" },
          { value: "continue", label: "บันทึก URL นี้โดยข้ามการทดสอบ" },
        ],
      });
      if (p.isCancel(nextStep)) return null;
      if (nextStep === "local") {
        finalDbMode = "local";
        databaseUrl = `postgres://${pgUser}:${pgPass}@postgres:5432/${pgDb}`;
        break;
      }
      if (nextStep === "continue") {
        databaseUrl = candidateUrl;
        break;
      }
    }
  }

  const autoBackup = await p.confirm({
    message: "เปิดระบบสำรองฐานข้อมูล PostgreSQL อัตโนมัติรายวัน (02:00 น., เก็บ 14 วัน) หรือไม่?",
    initialValue: existing.AUTO_BACKUP_ENABLED !== "false",
  });
  if (p.isCancel(autoBackup)) return null;

  let backupRetention = existing.BACKUP_RETENTION_DAYS || "14";
  if (autoBackup) {
    const ret = await p.text({
      message: "จำนวนวันที่เก็บไฟล์สำรองอัตโนมัติ (1–365 วัน)",
      initialValue: backupRetention,
      validate: (v) => {
        const n = Number(v);
        if (!Number.isInteger(n) || n < 1 || n > 365) return "กรุณาระบุตัวเลข 1–365";
      },
    });
    if (p.isCancel(ret)) return null;
    backupRetention = ret.trim();
  }

  // Group 3 — Access Mode, Domain & HTTPS
  const proxyMode = await p.select({
    message: "[3/5] เลือกโหมดการเข้าถึงเซิร์ฟเวอร์",
    initialValue: existing.PROXY_MODE || "http",
    options: [
      { value: "http", label: "LAN / Local HTTP (เปิดพอร์ตเดียว เช่น 8080)" },
      { value: "https", label: "Public HTTPS อัตโนมัติด้วย Caddy (VPS + Domain)" },
      { value: "tunnel", label: "Cloudflare Tunnel (หลัง Router/NAT ไม่ต้องเปิดพอร์ต)" },
    ],
  });
  if (p.isCancel(proxyMode)) return null;

  let hostPort = existing.HOST_PORT || "8080";
  let domainName = "";
  let publicUrl = "";
  let tunnelToken = "";

  if (proxyMode === "http") {
    while (true) {
      const portInput = await p.text({
        message: "ระบุพอร์ต HTTP สำหรับเปิดใช้งาน",
        initialValue: hostPort,
        validate: (v) => {
          const n = Number(v);
          if (!Number.isInteger(n) || n < 1 || n > 65535) return "กรุณาระบุพอร์ต 1–65535";
        },
      });
      if (p.isCancel(portInput)) return null;
      hostPort = portInput.trim();
      const avail = await checkPortAvailable(hostPort);
      if (avail) break;
      const keep = await p.confirm({
        message: `พอร์ต ${hostPort} กำลังถูกใช้งานอยู่ (อาจเป็น Container เดิมของระบบนี้) ต้องการใช้พอร์ตนี้ต่อหรือไม่?`,
        initialValue: true,
      });
      if (!p.isCancel(keep) && keep) break;
    }
  } else if (proxyMode === "https") {
    const pubIp = await getPublicIpv4();
    if (pubIp) {
      p.log.info(`Public IPv4 ของเซิร์ฟเวอร์นี้คือ: ${pubIp} (กรุณาชี้ DNS A Record ของโดเมนมายัง IP นี้)`);
    }
    const d = await p.text({
      message: "ระบุชื่อโดเมน (เช่น village.example.com)",
      initialValue: existing.DOMAIN_NAME || "",
      validate: (v) => (!v?.trim() ? "กรุณาระบุชื่อโดเมน" : undefined),
    });
    if (p.isCancel(d)) return null;
    domainName = d.trim();
    publicUrl = `https://${domainName}`;

    const resolved = await resolveDomainIpv4(domainName);
    if (pubIp && !resolved.includes(pubIp)) {
      p.log.warn(
        `DNS A Record ของ ${domainName} ปัจจุบันคือ [${resolved.join(", ") || "ยังไม่พบ"}] (ยังไม่ตรงกับ ${pubIp}) Caddy จะออกใบรับรอง SSL ได้เมื่อ DNS ชี้ตรงแล้ว`
      );
    } else if (resolved.length > 0) {
      p.log.success(`ตรวจสอบ DNS สำเร็จ: ${domainName} → ${resolved.join(", ")}`);
    }

    const ufw = detectLinuxUfw();
    if (ufw.active) {
      const openUfw = await p.confirm({
        message: "ตรวจพบ Linux UFW Firewall เปิดอยู่ ต้องการเปิดพอร์ต 80/tcp และ 443/tcp อัตโนมัติหรือไม่?",
        initialValue: true,
      });
      if (!p.isCancel(openUfw) && openUfw) {
        allowUfwHttpHttps();
      }
    }
    renderCaddyfile(domainName);
  } else if (proxyMode === "tunnel") {
    p.log.info(
      "วิธีเอา Token: Cloudflare Zero Trust → Networks → Tunnels → เลือก Tunnel → Configure → Docker → คัดลอกค่าหลัง --token (ขึ้นต้นด้วย eyJ..., ไม่ใช่ Replica ID) และตั้ง Public Hostname ชี้มาที่ http://web:80"
    );
    const t = await p.text({
      message: "ระบุ CLOUDFLARE_TUNNEL_TOKEN (วางเฉพาะ eyJ... หรือทั้งคำสั่ง docker run ก็ได้)",
      initialValue: existing.CLOUDFLARE_TUNNEL_TOKEN || "",
      validate: (v) => validateCloudflareTunnelToken(v),
    });
    if (p.isCancel(t)) return null;
    tunnelToken = normalizeCloudflareTunnelToken(t);
    const pu = await p.text({
      message: "ระบุ Public URL ของ Tunnel (เช่น https://village.example.com)",
      initialValue: existing.PUBLIC_URL || "",
    });
    if (p.isCancel(pu)) return null;
    publicUrl = pu.trim();
  }

  // Group 4 — Security, PDPA Keys & Web Capabilities
  const webWrite = await p.confirm({
    message: "[4/5] เปิดสิทธิ์ให้แก้ไขข้อมูลผ่าน Browser Web View หรือไม่? (แนะนำ: ปิดไว้เป็น Read-Only)",
    initialValue: existing.WEB_WRITE_ENABLED === "true",
  });
  if (p.isCancel(webWrite)) return null;

  const bootstrapToken = await p.text({
    message: "BOOTSTRAP_TOKEN สำหรับป้องกัน endpoint ตั้งค่าครั้งแรก (เว้นว่างได้)",
    initialValue: existing.BOOTSTRAP_TOKEN || "",
  });
  if (p.isCancel(bootstrapToken)) return null;

  const defaultCors = publicUrl || (domainName ? `https://${domainName}` : "");
  const corsOrigins = await p.text({
    message: "CORS_ORIGINS (คั่นด้วยจุลภาค, เว้นว่างหากใช้งานผ่าน Nginx/Caddy โดเมนเดียวกัน)",
    initialValue: existing.CORS_ORIGINS || defaultCors,
  });
  if (p.isCancel(corsOrigins)) return null;

  // Group 5 — Write .env.docker (0600), Deploy, Health Poll & First-Tenant Bootstrap
  const env = writeEnvDocker({
    IMAGE_SOURCE: imageSource,
    DB_MODE: finalDbMode,
    PROXY_MODE: proxyMode,
    HOST_PORT: hostPort,
    DOMAIN_NAME: domainName,
    PUBLIC_URL: publicUrl,
    CLOUDFLARE_TUNNEL_TOKEN: tunnelToken,
    POSTGRES_USER: pgUser,
    POSTGRES_PASSWORD: pgPass,
    POSTGRES_DB: pgDb,
    DATABASE_URL: databaseUrl,
    JWT_SECRET: existing.JWT_SECRET,
    PII_ENCRYPTION_KEY: existing.PII_ENCRYPTION_KEY,
    PII_HMAC_KEY: existing.PII_HMAC_KEY,
    BOOTSTRAP_TOKEN: bootstrapToken.trim(),
    CORS_ORIGINS: corsOrigins.trim(),
    BIND_ADDR: "0.0.0.0:8080",
    RUN_MIGRATIONS: "true",
    WEB_WRITE_ENABLED: webWrite ? "true" : "false",
    LOG_FORMAT: "json",
    RUST_LOG: "village_server=info,tower_http=info",
    AUTO_BACKUP_ENABLED: autoBackup ? "true" : "false",
    BACKUP_CRON: existing.BACKUP_CRON || "0 2 * * *",
    BACKUP_RETENTION_DAYS: backupRetention,
  });

  p.log.success(
    "บันทึก .env.docker เรียบร้อยแล้ว (mode 0600 — สร้าง JWT_SECRET, PII_ENCRYPTION_KEY, PII_HMAC_KEY ความยาว 48 ตัวอักษร)"
  );

  const startNow = await p.confirm({
    message: "[5/5] เริ่มรัน Docker Compose Stack ทันทีหรือไม่?",
    initialValue: true,
  });
  if (!p.isCancel(startNow) && startNow) {
    let upArgs = imageSource === "build" ? ["up", "-d", "--build"] : ["up", "-d"];
    let ok = runCompose(env, upArgs);
    if (!ok && imageSource === "prebuilt") {
      const fallback = await p.confirm({
        message: "ดึง Prebuilt Image ไม่สำเร็จ ต้องการสลับไป Build จากซอร์สโค้ดในเครื่องแทนหรือไม่?",
        initialValue: true,
      });
      if (!p.isCancel(fallback) && fallback) {
        const buildEnv = writeEnvDocker({ ...env, IMAGE_SOURCE: "build" });
        ok = runCompose(buildEnv, ["up", "-d", "--build"]);
      }
    }

    if (ok) {
      const healthUrl = getHealthCheckUrl(env);
      const s = p.spinner();
      s.start(`กำลังรอ API Server พร้อมใช้งาน (${healthUrl})...`);
      const healthy = await waitForHealth(healthUrl, 60000, 2000);
      if (healthy) {
        s.stop("API Server และ PostgreSQL พร้อมใช้งานแล้ว!");
        try {
          const cfgRes = await fetch(`${getLocalBaseUrl(env)}/api/v1/web/config`);
          if (cfgRes.ok) {
            const cfgData = await cfgRes.json();
            if (!cfgData.is_initialized) {
              const doBoot = await p.confirm({
                message: "เซิร์ฟเวอร์ยังไม่ได้ตั้งค่าหมู่บ้านและบัญชี Admin แรก ต้องการตั้งค่าเลยหรือไม่?",
                initialValue: true,
              });
              if (!p.isCancel(doBoot) && doBoot) {
                await bootstrapTenantInteractive(env);
              }
            }
          }
        } catch {
          // ignore optional config check failure
        }
      } else {
        s.stop("ยังไม่พบการตอบกลับจาก /health ภายใน 60 วินาที สามารถตรวจ Log ได้จากเมนูหลัก");
      }
    }
  }

  printOnboardingCard(env);
  return env;
}
