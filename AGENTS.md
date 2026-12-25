# AGENTS.md — Engineering Rules for The Village

เอกสารนี้คือกฎเหล็กสำหรับการพัฒนาและบำรุงรักษาโปรเจกต์ **The Village (ระบบบริหารจัดการหมู่บ้าน)** ในทุกเซสชัน

---

## 1. Workflow & Discipline Rules

1. **Docs-First Targeted Navigation**:
   - ก่อนแก้ไขหรือพัฒนาทุกครั้ง ให้อ่าน `docs/README.md`, ไฟล์ `docs/*.md` ที่เกี่ยวข้อง, `plans.html`, และ `DESIGN.md` ก่อนเพื่อระบุไฟล์เป้าหมาย
   - เปิดอ่านเฉพาะไฟล์เป้าหมายที่ต้องแก้ไข — ห้ามสแกนทั้ง repo โดยไม่จำเป็น
2. **Strict Scope Discipline & Interactive `ask_question`**:
   - พัฒนาเฉพาะฟีเจอร์และหน้าจอที่ตกลงไว้ใน `plans.html` และได้รับอนุมัติจากผู้ใช้เท่านั้น
   - ห้ามเพิ่มฟังก์ชัน หน้าจอ ปุ่ม หรือฟีเจอร์ที่ยังไม่ได้ขอ หากมีจุดที่ต้องตัดสินใจหรือเห็นสิ่งที่ควรเพิ่มให้ถามผ่าน `ask_question` แบบกดเลือกพร้อม `(Recommended)` เสมอ และใช้ Companion Skills (`grilling`, `ponytail`, `impeccable`, `antislop`, `ui-ux-pro-max`) ในส่วนที่เกี่ยวข้อง
3. **Named Phase Commits & Per-Phase Verification Gate**:
   - ทุกเฟสต้องผ่าน `pnpm build`, `pnpm build:web`, และ `cargo test --workspace` รวมถึงตรวจสอบ edge cases ก่อน commit
   - อัปเดต `plans.html` และ `docs/*.md` ให้ตรงกับโค้ดจริงแล้วสร้าง Git commit แยกตามชื่อเฟสทุกครั้ง (`feat(phase-N): ...` หรือ `chore(phase-N): ...`)
4. **Latest Stable Dependencies & Mandatory Release Changelog**:
   - ใช้ dependency / crate / Docker base image / GitHub Action รุ่น latest stable และ commit lockfiles (`pnpm-lock.yaml`, `Cargo.lock`) หลังทดสอบผ่านเสมอ
   - ทุกครั้งที่ปรับเวอร์ชันหรือ build installer (`pnpm build:installer`) ต้องซิงก์ SemVer ใน `package.json`, `Cargo.toml`, `src-tauri/tauri.conf.json` และบันทึกการเปลี่ยนแปลงภาษาไทยใน `CHANGELOG.md` ก่อนเสมอ

---

## 2. Project UI Rules (`src/`)

- **Design Tokens**: ใช้โทน **Cool Slate (`#f8fafc` / `#f1f5f9`) + Deep Blue (`blue-700`/`blue-800`)**, ฟอนต์ `IBM Plex Sans Thai` offline, และ `.font-mono-num` สำหรับตัวเลข/รหัส/วันที่ทุกจุด
- **Tables**: ใช้ `<DataTable<T>>` กับตารางรายการทั้งหมด (ต้องใส่ `sortValue`, `searchValue`, `filterSlot`, `<TableSkeleton>`, `emptyText` ภาษาไทย)
- **Pickers**: ใช้ `<Autocomplete>` (portal `z-[70]`, flip-aware, capture `Esc`) สำหรับข้อมูล Dynamic/Master ทุกชนิด; ใช้ `<select>` เฉพาะ Closed Enums 2–6 ตัวเลือก
- **Dates**: ใช้ `<ThaiDateInput>` (แสดง พ.ศ. เก็บ ISO) เสมอ — ห้ามใช้ `<input type="date">`
- **Modals & Dialogs**: ใช้ `<Modal>` (มี `!saving` guard + `Enter`/`Ctrl+Enter`/`Esc`) และ `swal.*` (`.village-swal-*`) — ห้ามใช้ `window.alert`/`confirm`/`prompt`
- **Desktop Chrome**: รักษา `#app-splash`, `<TitleBar>` (Desktop-only, traffic lights + `F11`), และ `<SyncStatusBar>` (Desktop-only, ทั้ง LoginPage และ Main Shell)

---

## 3. Modular File Organization Rules (Zero God Files)

- `src/pages/`: 1 หน้าจอต่อ 1 ไฟล์ — แยกทุก Modal ออกเป็นไฟล์ของตัวเองภายใต้ `src/components/<domain>/`
- `src/components/`: เก็บ UI primitives ที่ root และแยก panel ใหญ่ลง subfolder (`settings/`, `households/`, `residents/`, `certificates/`, `zones/`)
- `src/lib/`: แยก 1 ไฟล์ต่อ 1 หน้าที่ (`api.ts`, `swal.ts`, `format.ts`, `permissions.ts`, `thaiPdfFonts.ts`, `pdfQr.ts`, `pdfHouseholdRecord.ts`, `pdfResidencyCert.ts`, `exportExcel.ts`) และแยก Transport Adapter ไว้ใน `src/lib/transport/`
- `crates/village-core/src/`: แยก `error.rs`, `auth.rs`, `validation.rs`, `models.rs`, `demographics.rs`, `sync_rules.rs` พร้อม unit tests
- `src-tauri/src/commands/`: แยกตามกลุ่มงาน (`setup_cmd.rs`, `auth_cmd.rs`, `role_cmd.rs`, `zone_cmd.rs`, `household_cmd.rs`, `resident_cmd.rs`, `certificate_cmd.rs`, `report_cmd.rs`, `system_cmd.rs`, `sync_cmd.rs`)
- `crates/village-server/src/`: แยก `config.rs`, `state.rs`, `error.rs`, `security/jwt.rs`, `middleware/auth.rs`, `services/`, `routes/` (1 ไฟล์ต่อ 1 กลุ่ม resource)

---

## 4. Security & Backend Rules (`crates/`, `src-tauri/`)

1. **Auth & Argon2id**: แฮชรหัสผ่านด้วย Argon2id + `OsRng` เท่านั้น ห้าม seed บัญชี/รหัสผ่านเริ่มต้น ต้องสร้างผ่าน Setup Wizard (`complete_initial_setup` / `POST /api/v1/setup/bootstrap`) และบังคับ `must_change_password = 1` เมื่อแอดมินสร้าง/รีเซ็ตรหัสผ่าน
2. **Backend-Authoritative RBAC**: ตรวจ `require_permission` / `require_any_permission` ใน Rust ทุก command/route; บังคับ 3 safety invariants (`validate_permission_keys`, `ensure_not_escalating`, `count_active_super_admins >= 1`)
3. **PDPA Encryption, On-Demand Reveal & Log Redaction**:
   - เข้ารหัสเลขบัตรประชาชน 13 หลักด้วย `AES-256-GCM` + `HMAC-SHA256` blind index (`crates/village-core/src/crypto.rs`) ห้ามเก็บ plaintext ใน DB
   - API รายการ (`list_residents`) ส่งเฉพาะเลขบัตรแบบปิดบัง (`x-xxxx-xxxxx-12-3`) เสมอ; การเปิดดูเลขบัตรเต็มต้องเรียก endpoint เฉพาะแบบ On-Demand (`reveal_resident_national_id` / `POST /api/v1/residents/:id/reveal-national-id`) ที่ตรวจสิทธิ์ `residents.view_national_id` และบันทึก `PII_REVEAL` ลง `audit_logs` ทุกครั้ง
   - คัดกรอง PII (`redact_pii`) ออกจาก `audit_logs` (`before_json`/`after_json`), `error_logs`, `logs/error.log` และ server logs ทั้งหมด; เก็บไฟล์เอกสารลับใน `vault/` เท่านั้น (ห้ามวางใน `public/`)
4. **Authoritative Rust Validation & Transactions**: ตรวจ Checksum เลขบัตร 13 หลัก, กฎเจ้าบ้าน 1 คนต่อบ้าน, และการคำนวณอายุ/สถิติใน `village-core`; เขียนหลายขั้นตอนใน `with_transaction` (`TransactionBehavior::Immediate`) พร้อม `audit_logs` (`before_json`/`after_json`) และ Dual Error Log (`logs/error.log` + `error_logs`)
5. **SQL, Filesystem & CSP**: ใช้ Parameterized SQL เสมอ, sanitize ชื่อไฟล์ส่งออก + canonicalize ตรวจ `starts_with(exports_dir)`, คง strict CSP ใน `tauri.conf.json` และ least-privilege `capabilities/default.json`
6. **Destructive & Online Safety**: `restore_backup` และ `reset_system` ต้องสร้าง safety backup ก่อนเสมอ (`rusqlite::backup::Backup`), `reset_system` ต้องยืนยัน `"RESET"` + Admin Password, และบล็อก local restore/reset เมื่ออยู่ในโหมด Online Sync
