# Self-Hosting & Cloud Sync Guide

คู่มือสำหรับติดตั้งและดูแล **The Village Cloud Server** (`crates/village-server` + PostgreSQL 16 + Web View)

## 0. คำสั่งเดียวรันจาก GitHub โดยไม่ต้องโหลดก่อน (Zero-Setup Bootstrap)

คำสั่งจะตรวจสอบ **CPU, RAM, พื้นที่ Disk ขั้นต่ำ, Node.js, Git, Docker, Compose v2 และ pnpm** แสดงรายงาน `[OK]`/`[MISS]` พร้อม **ขออนุญาตผู้ใช้ก่อนติดตั้งโปรแกรมที่ขาดอัตโนมัติทุกครั้ง** (หากปฏิเสธจะแสดงคำสั่งติดตั้งเองและออกอย่างปลอดภัยโดยไม่แก้ระบบ) แล้วเข้าสู่ตัวจัดการ `pnpm host`

**Linux / macOS (Bash):**
```bash
curl -fsSL https://raw.githubusercontent.com/Phongphat-ohm/the-village/main/deploy/install.sh | bash
```

**Windows (PowerShell):**
```powershell
irm https://raw.githubusercontent.com/Phongphat-ohm/the-village/main/deploy/install.ps1 | iex
```

## 1. การตั้งค่าด้วย Interactive CLI (`pnpm host`)

```bash
pnpm host
```
เครื่องมือ `@clack/prompts` แบบแยกโมดูล (`scripts/host-cli/{env,network,docker,wizard,operations}.mjs`) จะตรวจสอบ Pre-Flight (Node >= 18, Docker CLI/Compose v2/Daemon + เปิด Docker Desktop อัตโนมัติ, ไฟล์ deploy ครบ 9 ไฟล์), สร้าง `.env.docker` (`mode 0o600`), สุ่ม `JWT_SECRET`, `PII_ENCRYPTION_KEY`, และ `PII_HMAC_KEY` ความยาว 48 ตัวอักษร, ทดสอบการเชื่อมต่อ External PostgreSQL จากในเครือข่าย Docker จริง, ตรวจสอบ Public IPv4/DNS/UFW สำหรับ Caddy HTTPS, รอ `/health`, เรียก One-Shot Bootstrap (พร้อม `X-Bootstrap-Token`), รองรับ Day-2 Ops 9 คำสั่ง (รวมกู้คืน `.sql`/`.sql.gz`) และแสดง **Station Onboarding Card** สำหรับเชื่อมต่อเครื่องลูก
ทุกคำสั่ง Docker Compose ส่ง `--env-file .env.docker` เสมอเพื่อให้ค่าตัวแปร (`POSTGRES_PASSWORD`, `HOST_PORT`, `CLOUDFLARE_TUNNEL_TOKEN`) ถูกแทนค่าอย่างถูกต้อง

## 2. Composable Docker Stack

- `.dockerignore`: ป้องกันไม่ให้ `.env*`, `vault/`, `*.db*`, `logs/`, `deploy/backups/` และ `target/` หลุดเข้า Docker build context
- `docker-compose.yml`: บริการหลัก `api` (`Dockerfile`), `web` (`Dockerfile.web`) พร้อม Profiles (`local-db`, `https`, `tunnel`, `auto-backup`) และบังคับ `POSTGRES_PASSWORD` (ไม่มีรหัสผ่านเริ่มต้น `changeme`)
- Overlays ภายใต้ `deploy/`:
  - `deploy/docker-compose.build.yml` (build จากซอร์สโค้ดในเครื่อง)
  - `deploy/docker-compose.http.yml` (เปิดพอร์ต HTTP LAN)
  - `deploy/docker-compose.local-db.yml` (รอ `postgres` healthy)
- **Reverse Proxy SSE & Security Headers**:
  - Nginx (`deploy/nginx/default.conf`): `server_tokens off`, security headers (`X-Content-Type-Options`, `X-Frame-Options`, `Referrer-Policy`, `Permissions-Policy`), ปิด `proxy_buffering off` และตั้ง `X-Accel-Buffering no` บน `/api/v1/sync/stream`, ตั้ง `Cache-Control: no-cache` บน `/index.html`
  - Caddy (`deploy/caddy/Caddyfile.template`): security headers (`-Server`, `X-Frame-Options`, `X-Content-Type-Options`) และตั้ง `flush_interval -1` บน `/api/v1/sync/stream`
- **Auto Backup (`deploy/scripts/auto-backup.sh`)**: เขียนแบบ Atomic `.tmp -> .sql.gz` พร้อม `chmod 600`

## 3. Environment Variables สำคัญ (`.env.example`)

- `DATABASE_URL` (จำเป็น)
- `JWT_SECRET` (จำเป็น, อย่างน้อย 32 ตัวอักษร)
- `PII_ENCRYPTION_KEY` (จำเป็น, อย่างน้อย 32 ตัวอักษร — สำหรับเข้ารหัสเลขบัตรประชาชน AES-256-GCM บน Cloud)
- `PII_HMAC_KEY` (จำเป็น, อย่างน้อย 32 ตัวอักษร — สำหรับ HMAC-SHA256 Blind Index ป้องกันเลขบัตรซ้ำ)
- `CORS_ORIGINS` (ระบุโดเมนอนุญาตใน Production)
- `WEB_WRITE_ENABLED` (`false` เป็นค่าเริ่มต้น — Web View Read-Only)
- `BOOTSTRAP_TOKEN` (ป้องกันการเรียก `POST /api/v1/setup/bootstrap` จากภายนอก)
- `RUN_MIGRATIONS=true`, `LOG_FORMAT=json`

## 4. GitHub Actions CI/CD

- `.github/workflows/ci.yml`: ตรวจ `pnpm build`, `pnpm build:web`, `cargo test -p village-core`, `cargo test -p village-server` (พร้อม PostgreSQL 16 service), `cargo test -p the-village`, และ Docker build check
- `.github/workflows/docker-publish.yml`: สร้างและเผยแพร่ image `api` และ `web` ไปยัง GHCR เมื่อ push ขึ้น `main` หรือสร้าง tag `v*`
