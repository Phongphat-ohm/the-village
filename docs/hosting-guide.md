# Self-Hosting & Cloud Sync Guide

คู่มือสำหรับติดตั้งและดูแล **The Village Cloud Server** (`crates/village-server` + PostgreSQL 16 + Web View)

## 1. การตั้งค่าด้วย Interactive CLI (`pnpm host`)

```bash
pnpm host
```
เครื่องมือ `@clack/prompts` จะช่วยตรวจสอบ Docker/Compose, สร้าง `.env.docker` (`mode 0o600`), สุ่ม `JWT_SECRET` ความยาว 48 ตัวอักษร, เลือกโหมดฐานข้อมูล (`local` Docker Postgres หรือ `external` URL), เลือกโหมดการเข้าถึง (`http` LAN / `https` Caddy / `tunnel` Cloudflare Tunnel), เปิดการสำรองฐานข้อมูลอัตโนมัติ (`auto-backup.sh`) และแสดง **Station Onboarding Card** สำหรับเชื่อมต่อเครื่องลูก

## 2. Composable Docker Stack

- `docker-compose.yml`: บริการหลัก `api` (`Dockerfile`), `web` (`Dockerfile.web`) พร้อม Profiles (`local-db`, `https`, `tunnel`, `auto-backup`)
- Overlays ภายใต้ `deploy/`:
  - `deploy/docker-compose.build.yml` (build จากซอร์สโค้ดในเครื่อง)
  - `deploy/docker-compose.http.yml` (เปิดพอร์ต HTTP LAN)
  - `deploy/docker-compose.local-db.yml` (รอ `postgres` healthy)
- **Reverse Proxy SSE Rules**:
  - Nginx (`deploy/nginx/default.conf`): ปิด `proxy_buffering off` และตั้ง `X-Accel-Buffering no` บน `/api/v1/sync/stream`, ตั้ง `Cache-Control: no-cache` บน `/index.html`
  - Caddy (`deploy/caddy/Caddyfile.template`): ตั้ง `flush_interval -1` บน `/api/v1/sync/stream`

## 3. Environment Variables สำคัญ (`.env.example`)

- `DATABASE_URL` (จำเป็น)
- `JWT_SECRET` (จำเป็น, อย่างน้อย 32 ตัวอักษร)
- `CORS_ORIGINS` (ระบุโดเมนอนุญาตใน Production)
- `WEB_WRITE_ENABLED` (`false` เป็นค่าเริ่มต้น — Web View Read-Only)
- `BOOTSTRAP_TOKEN` (ป้องกันการเรียก `POST /api/v1/setup/bootstrap` จากภายนอก)
- `RUN_MIGRATIONS=true`, `LOG_FORMAT=json`

## 4. GitHub Actions CI/CD

- `.github/workflows/ci.yml`: ตรวจ `pnpm build`, `pnpm build:web`, `cargo test -p village-core`, `cargo test -p village-server` (พร้อม PostgreSQL 16 service), `cargo test -p the-village`, และ Docker build check
- `.github/workflows/docker-publish.yml`: สร้างและเผยแพร่ image `api` และ `web` ไปยัง GHCR เมื่อ push ขึ้น `main` หรือสร้าง tag `v*`
