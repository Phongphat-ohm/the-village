# Changelog — The Village (ระบบบริหารจัดการหมู่บ้าน)

บันทึกประวัติการเปลี่ยนแปลงเวอร์ชันทั้งหมดของโปรแกรม **The Village** (Tauri v2 Desktop + Axum/PostgreSQL Cloud Sync + Browser Web View)

---

## [1.0.0] — 2026-12-24

เวอร์ชันเสถียรแรก (Initial Production Release) ครอบคลุมงานทะเบียนบ้าน ประชากร เอกสารราชการ ระบบประปาหมู่บ้าน ระบบสแกน QR จดมิเตอร์/รับชำระค่าน้ำ และระบบ Cloud Sync

### ฟีเจอร์หลัก (Added)
- **ระบบบริหารหมู่บ้านหลัก (Desktop Offline-First + SQLite WAL)**:
  - Setup Wizard เริ่มต้น (ไม่มีรหัสผ่านเริ่มต้น), Argon2id Auth, บังคับเปลี่ยนรหัสผ่านครั้งแรก
  - RBAC เชิงสิทธิ์ (`roles`, `role_permissions`, `user_permission_overrides`) พร้อม guard ป้องกัน privilege escalation และลบ `super_admin` คนสุดท้าย
  - ทะเบียนคุ้ม/โซน, ทะเบียนบ้านเลขที่, ทะเบียนประชากร (กฎเจ้าบ้าน 1 คนต่อบ้าน + Checksum เลขบัตรประชาชน 13 หลัก), ประวัติย้ายเข้า-ออก/เสียชีวิต
  - Dashboard สรุปสถิติ, รายงานประชากร (`recharts`), และส่งออก Excel (`.xlsx`) / PDF
  - ระบบ Backup/Restore อัตโนมัติรายวัน และ Two-Tier Reset พร้อม Safety Backup
  - Custom Frameless Desktop Chrome (`TitleBar`, macOS traffic lights, `F11`, `SyncStatusBar`, Zero-Flash `#app-splash`)
- **ระบบประปาหมู่บ้าน (Village Waterworks)**:
  - ทะเบียนขนาดมิเตอร์และค่ารักษามิเตอร์รายเดือน, แผนอัตราค่าน้ำ (คงที่ต่อหน่วย / เหมาจ่ายรายเดือน / ขั้นบันได Progressive)
  - ทะเบียนมิเตอร์น้ำประปา (รองรับหลายมิเตอร์ต่อบ้าน + ประวัติเปลี่ยนมิเตอร์)
  - หน้าจดมิเตอร์รายคุ้ม, ออกบิล, รับชำระเงิน, ยกเลิกบิล, และรายงานประจำเดือนแยกตามคุ้ม
- **ระบบสแกนจดมิเตอร์และรับชำระค่าน้ำ (Server-Only / Public HTTPS Domain)**:
  - `domain_guard.rs`: บังคับใช้ `https://<public-domain>` เท่านั้น (บล็อก `http://`, `localhost`, `.local`/`.lan`, และ LAN IP)
  - `promptpay.rs`: สร้าง **PromptPay EMVCo QR** (ระบุยอดเงินอัตโนมัติพร้อม CRC16-CCITT)
  - Cloud API ใหม่ (`GET /api/v1/water/scan/lookup`, `POST /api/v1/water/scan/record-reading`, `POST /api/v1/water/scan/pay-bill`) พร้อม PostgreSQL row-level lock (`FOR UPDATE`) ป้องกันจด/จ่ายซ้ำ และกระจายสถานะผ่าน SSE
  - หน้า `WaterScanPage` (`Alt+S`) สำหรับเจ้าหน้าที่เท่านั้น รองรับทั้ง **กล้องมือถือ/แท็บเล็ต (`html5-qrcode`)** และ **เครื่องยิง USB QR/Barcode** พร้อมเสียง Web Audio API
  - พิมพ์ **สติกเกอร์ QR ติดหน้ามิเตอร์ (A4, 3 คอลัมน์)** และแสดง **PromptPay QR** บนใบแจ้งหนี้ A5
- **ความปลอดภัย PDPA & Hybrid Cloud Sync**:
  - เข้ารหัสเลขบัตรประชาชนด้วย `AES-256-GCM` + `HMAC-SHA256` blind index และ masking ตามสิทธิ์ `residents.view_national_id`
  - Cloud Server (`village-server` Axum 0.8 + PostgreSQL 16+), Transactional Outbox, SSE Real-Time Sync, Docker Compose + `pnpm host` CLI (รองรับ Cloudflare Tunnel & Caddy Auto-HTTPS)

### การปรับปรุงและแก้ไข (Changed & Fixed)
- **ออกแบบระบบสร้างเอกสาร PDF ใหม่ทั้งหมด**:
  - เปลี่ยนจากฟอนต์ Windows `Leelawadee` (ซึ่งขาด glyph `→`) เป็นฟอนต์ไทย **SIL OFL 1.1** แบบ offline lazy-load: **Sarabun** (`Regular`/`Bold`) สำหรับหนังสือราชการ และ **IBM Plex Sans Thai** (`Regular`/`Bold`) สำหรับใบจดมิเตอร์/ใบเสร็จ
  - เพิ่ม `pdfEngine.ts`, vector-exact `pdfQr.ts`, และตราประทับยางความละเอียดสูง 3× DPI (`pdfStamp.ts`)
  - ออกแบบใบทะเบียนประวัติครัวเรือน (A4), หนังสือรับรอง (A4 กรอบสองชั้น + QR ตรวจสอบ), ใบจดเลขมิเตอร์ (A4), และใบเสร็จ/ใบแจ้งหนี้ค่าน้ำ (A5 แนวนอน) ใหม่ทั้งหมด
  - รวมศูนย์ Preview Modal ผ่าน `PdfDocumentModal` (`Ctrl+P` / `Ctrl+S`, `URL.revokeObjectURL`, stamp animation)
- ปรับปรุง Nginx reverse proxy header buffer limits และรักษาชื่อ Docker project `the-village`
- แก้ไขการตรวจ scheme `HTTPS://` แบบ case-insensitive ใน `domain_guard.rs`
