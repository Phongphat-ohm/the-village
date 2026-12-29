# The Village — ระบบบริหารจัดการหมู่บ้าน

[![Version v1.3.2](https://img.shields.io/badge/version-v1.3.2-1d4ed8)](./CHANGELOG.md)

แอปพลิเคชันบริหารจัดการข้อมูลหมู่บ้านครบวงจร (**ทะเบียนหมู่บ้าน • ประปา • ร้านค้าชุมชน • กองทุนชุมชน**) แบบ **Offline-First Desktop (Tauri v2 + Rust + SQLite WAL + React 19 + Tailwind CSS v4)** พร้อม **Hybrid Cloud Sync (Axum 0.8 + PostgreSQL 16 + SSE)** และ **Browser Web View (Full Read + Write)**

## ดาวน์โหลดตัวติดตั้งและประวัติเวอร์ชัน
- **Releases**: [GitHub Releases](https://github.com/Phongphat-ohm/the-village/releases)
- **ประวัติเวอร์ชันล่าสุด (`v1.3.2`)**: [CHANGELOG.md](./CHANGELOG.md)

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

### 1. ทะเบียนหมู่บ้านและประชากร (`Registry`)
- **ทะเบียนคุ้ม / โซน (`Zones`)** และ **ทะเบียนบ้านเลขที่ (`Households`)** พร้อมรหัสครัวเรือนอัตโนมัติ (`HH-0001`) และ `<MasterDataReadinessBanner>`
- **ทะเบียนประชากร (`Residents`)**: ตรวจ Checksum เลขบัตรประชาชน 13 หลัก, เข้ารหัส `AES-256-GCM` + `HMAC-SHA256` blind index, ปิดบังเลขบัตรตาม PDPA (`x-xxxx-xxxxx-12-3`) และเปิดดูเต็มแบบ On-Demand (`residents.view_national_id` + บันทึก `PII_REVEAL` Audit Log), กฎเจ้าบ้าน 1 คนต่อบ้าน และประวัติย้ายเข้า-ออกแบบ Append-Only (`resident_movements`)

### 2. ระบบประปาหมู่บ้าน (`Waterworks`)
- ทะเบียนขนาดมิเตอร์, แผนอัตราค่าน้ำ (คงที่ / เหมาจ่าย / ขั้นบันได), ทะเบียนมิเตอร์ (รองรับหลายมิเตอร์ต่อบ้าน + ประวัติเปลี่ยนมิเตอร์), จดมิเตอร์รายคุ้ม และรายงานประจำเดือน
- **ระบบสแกน QR จดมิเตอร์และรับชำระค่าน้ำ (`Alt+S`, Server-Only)**: บังคับทำงานผ่าน Public HTTPS Domain, รองรับกล้องมือถือ/แท็บเล็ต (`html5-qrcode`) และเครื่องยิง USB, PostgreSQL row-level lock (`FOR UPDATE`), และ **PromptPay EMVCo QR** ระบุยอดเงินอัตโนมัติ

### 3. กองทุนร้านค้าหมู่บ้าน (`Village Shop & POS`)
- ขายสินค้าหน้าร้าน (`POS`, `F2`) พร้อมรองรับใบเสร็จความร้อน `58/80mm`, สมาชิกร้านค้าและทุนเรือนหุ้น, สินค้า/หมวดหมู่/คลังสินค้า (รวมนำเข้าจาก Excel), คูปองส่วนลด, สตูดิโอออกแบบบัตรสมาชิก/คูปอง/ป้ายราคา, ประวัติขาย/คืน/เงินเชื่อ, คำนวณปันผลและเฉลี่ยคืน, และรายงานกราฟร้านค้า

### 4. กองทุนชุมชน — ออมทรัพย์และสินเชื่อ (`Community Fund`)
- **ศูนย์กลางกองทุนแบบ Dynamic Sidebar & Metro Tile Workspace**: หมวดกองทุนชุมชนใน Sidebar แสดงปุ่มหลัก `บริหารกองทุน` + ทางลัดกองทุนที่เข้าถึงได้ (สูงสุด 6 กองทุน), หน้าเลือกกองทุน (`FundHubPage`), หน้าพื้นที่ทำงาน (`FundWorkspacePage`) พร้อม `<FundBreadcrumbBar>` (`← ย้อนกลับ` + Breadcrumbs)
- **เคาน์เตอร์ทำงานด่วน (2 การ์ดแรกในกองทุน)**:
  - **ฝาก / ถอนเงินด่วน**: ค้นหาสมาชิกด้วยชื่อ/รหัส/เลขบัญชี, ปุ่มจำนวนเงินด่วน (`+100`/`+500`/`+1,000`/`+5,000`), Preview ยอดคงเหลือเรียลไทม์, แจ้งเตือนเกณฑ์ Maker-Checker, และ `<CurrencyInput>` คั่นจุลภาคหลักพันอัตโนมัติทุกช่องจำนวนเงิน
  - **รับชำระเงินกู้ด่วน**: ค้นหาสมาชิกหรือเลขสัญญา, ตารางงวดถัดไป, ปุ่ม `กรอกเต็มงวด`, `คำนวณปิดยอดก่อนกำหนด`, และรองรับครบ 3 ช่องทาง (เงินสด / โอนธนาคาร / หักบัญชีเงินฝาก)
- **การเงินและบัญชีคู่ที่แม่นยำ**: คำนวณด้วย `rust_decimal` / `i64` satang (Zero Floating-Point), Double-Entry Ledger (`Dr = Cr`), Idempotency Key, คำนวณดอกเบี้ยเงินฝาก Daily Balance (`Actual/365` & `Actual/Actual`), สินเชื่อ 4 เหตุการณ์ (คำขอ → อนุมัติ → สัญญา → เบิกจ่าย), Waterfall + Advance Installment, LIFO Reversal, Aging/NPL Buckets, กระทบยอดเงินสด/ธนาคาร และส่งออก Excel (`.xlsx`)
- **คู่มือการใช้งานในตัว**: หน้าคู่มือ 10 ขั้นตอนในหน้าเดียว (`FundUserGuidePage`) พร้อมปุ่มลัดข้ามขั้นตอนและตาราง Maker-Checker
- **Hybrid Online / Cloud Sync เต็มรูปแบบ**: REST API `/api/v1/fund/*` (51 routes) ใช้งานได้ครบทั้ง Desktop และ Browser Web View (Full Read + Write), ระบบซิงก์ `fund_outbox` ↔ `fund_sync` ↔ `fund_apply` (UUID-resolved, LWW สำหรับ Master, Append-Only Idempotency สำหรับสมุดรายวัน)

### 5. ความปลอดภัย เอกสาร PDF และบำรุงรักษา
- **RBAC 11 บทบาทมาตรฐาน + 3-State User Overrides + Per-Fund RBAC (`fund_access_mode`: `all` | `selected` + `user_fund_access`)** ซิงก์ตรงกันทั้ง Desktop และ Web View
- **Argon2id + `OsRng`**, First-Run Setup Wizard, บังคับเปลี่ยนรหัสผ่านเมื่อแอดมินสร้าง/รีเซ็ต, Dual Error Log, Audit Log (กรอง PII อัตโนมัติ)
- **PDF ภาษาไทย (`pdfmake` Offline Fonts)**: Sarabun & IBM Plex Sans Thai, Vector QR (`pdfQr.ts`), ตราประทับยาง (`pdfStamp.ts`), หนังสือรับรอง (A4), ทะเบียนประวัติครัวเรือน (A4), บิล/ใบเสร็จค่าน้ำ (A5 + PromptPay QR)
- **SQLite Online Backup/Restore & Two-Tier Reset**: `SystemResetPanel` รองรับล้างข้อมูลการดำเนินงาน (ระดับ 1) และรีเซ็ตโรงงานทั้งหมด (ระดับ 2) ครบทุกโมดูล (ทะเบียน + ประปา + ร้านค้า + กองทุน) พร้อม Safety Snapshot อัตโนมัติและตัดการเชื่อมต่อ Online Sync ก่อนลบ

---

## คำสั่งสำหรับนักพัฒนา
```bash
pnpm install
pnpm dev               # Frontend Desktop Dev (port 1420)
pnpm tauri dev         # รัน Desktop App (Tauri v2)
pnpm server:dev        # รัน Local Cloud Server (postgresql_embedded)
pnpm dev:web           # รัน Browser Web View (port 5173)
pnpm host              # เครื่องมือจัดการ Docker Self-Hosting + ตรวจสอบความพร้อมระบบ
pnpm build             # Typecheck & Build Desktop Frontend (dist/)
pnpm build:web         # Typecheck & Build Browser Web View (dist-web/)
pnpm build:installer   # Build Windows NSIS Installer (.exe)
cargo test --workspace # รัน Unit Tests ทั้ง 3 Crates (village-core, the-village, village-server)
```

## เอกสารโครงการ
- [สารบัญเอกสาร (`docs/README.md`)](./docs/README.md)
- [สถาปัตยกรรมและ API (`docs/architecture-and-api.md`)](./docs/architecture-and-api.md)
- [โครงสร้างฐานข้อมูล (`docs/database-schema.md`)](./docs/database-schema.md)
- [คู่มือการโฮสต์เซิร์ฟเวอร์ (`docs/hosting-guide.md`)](./docs/hosting-guide.md)
- [ประวัติเวอร์ชัน (`CHANGELOG.md`)](./CHANGELOG.md)
- [กระดานติดตามงาน (`plans.html`)](./plans.html)
- [Design System (`DESIGN.md`)](./DESIGN.md)
- [Engineering Rules (`AGENTS.md`)](./AGENTS.md)
