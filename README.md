# The Village — ระบบบริหารจัดการหมู่บ้าน

[![Release v1.0.0](https://img.shields.io/badge/release-v1.0.0-1d4ed8)](https://github.com/Phongphat-ohm/the-village/releases/tag/v1.0.0)

แอปพลิเคชันบริหารจัดการข้อมูลหมู่บ้านแบบ **Offline-First Desktop (Tauri v2 + Rust + SQLite WAL + React 19 + Tailwind CSS v4)** พร้อม **Hybrid Cloud Sync (Axum 0.8 + PostgreSQL 16 + SSE)** และ **Browser Web View**

## ดาวน์โหลดตัวติดตั้ง (Windows Desktop)
- **เวอร์ชันล่าสุด**: [The Village v1.0.0 (`The Village_1.0.0_x64-setup.exe`)](https://github.com/Phongphat-ohm/the-village/releases/tag/v1.0.0)
- **ประวัติเวอร์ชัน**: [CHANGELOG.md](./CHANGELOG.md)

---

## ติดตั้งและเปิดใช้งาน Server แบบคำสั่งเดียว (Zero-Setup จาก GitHub)

ตรวจสอบความพร้อมของระบบ (**CPU, RAM, Disk ว่าง, Node.js, Git, Docker, Compose v2 และ pnpm**) แสดงรายงานคำเตือน `[WARN]` และ **ติดตั้งสิ่งที่ไม่มีให้อัตโนมัติ** ก่อนเปิดหน้าตัวจัดการ `pnpm host`

**Linux / macOS (Bash):**
```bash
curl -fsSL https://raw.githubusercontent.com/Phongphat-ohm/the-village/main/deploy/install.sh | bash
```

**Windows (PowerShell):**
```powershell
irm https://raw.githubusercontent.com/Phongphat-ohm/the-village/main/deploy/install.ps1 | iex
```

> **ความต้องการขั้นต่ำของ Server**: CPU ≥ 1 core (แนะนำ 2+), RAM ≥ 1.5 GB (แนะนำ 2 GB+), Disk ว่าง ≥ 5 GB (แนะนำ 10 GB+), Node.js ≥ 18 (แนะนำ 20/22 LTS) และ Docker + Compose v2

---

## ความสามารถหลัก
- **ทะเบียนคุ้ม / โซน (`Zones`)** และ **ทะเบียนบ้านเลขที่ (`Households`)** พร้อมรหัสครัวเรือนอัตโนมัติ (`HH-0001`) และ `<MasterDataReadinessBanner>`
- **ทะเบียนประชากร / ครัวเรือน (`Residents`)** ตรวจ Checksum เลขบัตรประชาชน 13 หลัก, เข้ารหัส `AES-256-GCM` + `HMAC-SHA256` blind index, ปิดบังเลขบัตรประชาชนตาม PDPA (`x-xxxx-xxxxx-12-3`) ระดับ Backend, กฎเจ้าบ้าน 1 คนต่อบ้าน และประวัติย้ายเข้า-ย้ายออกแบบ Append-Only (`resident_movements`)
- **ระบบประปาหมู่บ้าน (`Waterworks`)**: ทะเบียนขนาดมิเตอร์, แผนอัตราค่าน้ำ (คงที่/เหมาจ่าย/ขั้นบันได), ทะเบียนมิเตอร์ (รองรับหลายมิเตอร์ต่อบ้าน + ประวัติเปลี่ยนมิเตอร์), จดมิเตอร์รายคุ้ม และรายงานประจำเดือน
- **ระบบสแกน QR จดมิเตอร์และรับชำระค่าน้ำ (`Alt+S`, Server-Only)**: บังคับทำงานผ่าน **Public HTTPS Domain** (`PUBLIC_BASE_URL` — บล็อก LAN IP/`http://`/`localhost`), รองรับทั้ง **กล้องมือถือ/แท็บเล็ต (`html5-qrcode`)** และ **เครื่องยิง USB QR/Barcode**, PostgreSQL row-level lock (`FOR UPDATE`) ป้องกันจด/จ่ายซ้ำ และ **PromptPay EMVCo QR** ระบุยอดเงินอัตโนมัติ
- **ระบบเอกสาร PDF ภาษาไทย (`pdfmake` + SIL OFL Offline Fonts)**:
  - ใช้ฟอนต์ **Sarabun** (`Regular`/`Bold`) สำหรับหนังสือราชการ และ **IBM Plex Sans Thai** (`Regular`/`Bold`) สำหรับใบจดมิเตอร์/ใบเสร็จ
  - Vector-exact QR Code (`pdfQr.ts`), ตราประทับยางความละเอียดสูง 3× DPI (`pdfStamp.ts`), และ Unified Preview Modal (`Ctrl+P`/`Ctrl+S`)
  - ใบทะเบียนประวัติครัวเรือน (A4), หนังสือรับรองการอยู่อาศัย (A4 + QR ตรวจสอบ), ใบจดเลขมิเตอร์ (A4), สติกเกอร์ QR มิเตอร์ (A4, 3 คอลัมน์), และใบแจ้งหนี้/ใบเสร็จค่าน้ำ (A5 แนวนอน + PromptPay QR)
- **รายงานสถิติ (`Recharts`) และส่งออก `.xlsx`/`.csv`** แยกตามคุ้ม ช่วงอายุ เพศ และกลุ่มเปราะบาง
- **ความปลอดภัย RBAC (`super_admin`, `village_head`, `registrar`) + 3-State User Overrides**, Argon2id, First-Run Setup Wizard, Dual Error Log, Audit Log, SQLite Online Backup/Restore และ Two-Tier Reset
- **Cloud Sync & Self-Hosting Stack**: `crates/village-server` (`pnpm server:dev` zero-Docker embedded Postgres), Docker Compose + Caddy Auto-HTTPS / Cloudflare Tunnel / Nginx SSE + Auto PG Backup + `pnpm host` CLI + GitHub Actions CI/CD

## คำสั่งสำหรับนักพัฒนา
```bash
pnpm install
pnpm dev               # Frontend Desktop Dev (port 1420)
pnpm tauri dev         # รัน Desktop App (Tauri v2)
pnpm server:dev        # รัน Local Cloud Server (postgresql_embedded)
pnpm dev:web           # รัน Browser Web View (port 5173)
pnpm host              # เครื่องมือจัดการ Docker Self-Hosting + ตรวจสอบความพร้อมระบบ
pnpm build             # Build Desktop Frontend
pnpm build:web         # Build Browser Web View (dist-web/)
pnpm build:installer   # Build Windows NSIS Installer (.exe)
cargo test --workspace # รัน Unit Tests ทั้ง 3 Crates
```

## เอกสารโครงการ
- [สารบัญเอกสาร (`docs/README.md`)](./docs/README.md)
- [คู่มือการโฮสต์เซิร์ฟเวอร์ (`docs/hosting-guide.md`)](./docs/hosting-guide.md)
- [ประวัติเวอร์ชัน (`CHANGELOG.md`)](./CHANGELOG.md)
- [กระดานติดตามงาน (`plans.html`)](./plans.html)
- [Design System (`DESIGN.md`)](./DESIGN.md)
- [Engineering Rules (`AGENTS.md`)](./AGENTS.md)
