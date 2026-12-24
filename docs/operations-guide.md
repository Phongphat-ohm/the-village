# Operations & Build Guide

## 1. คำสั่ง Build และทดสอบมาตรฐาน

```bash
# 1. พัฒนา Desktop App (Tauri v2 + Vite port 1420)
pnpm dev
pnpm tauri dev

# 2. พัฒนา Cloud Server แบบไม่ต้องใช้ Docker (postgresql_embedded)
pnpm server:dev

# 3. พัฒนา Web View (Vite port 5173 -> proxy /api ไป 127.0.0.1:8080)
pnpm dev:web

# 4. ตรวจสอบ Build และ Test ก่อนส่งมอบ
pnpm build
pnpm build:web
cargo test --workspace
```

## 2. โครงสร้างโฟลเดอร์ข้อมูลเครื่อง (Data Directory Isolation)

- **Production (Release)**: `%LOCALAPPDATA%\com.thevillage.app\`
- **Development (Debug)**: `%LOCALAPPDATA%\com.thevillage.app.dev\` (แยกจากข้อมูลจริง 100%)
- โฟลเดอร์ย่อยภายใน:
  - `db/the_village.db` (SQLite WAL)
  - `backups/` (สำรองอัตโนมัติรายวัน `village_auto_YYYYMMDD_HHMMSS.db` และ Safety Snapshots ก่อน Restore/Reset)
  - `exports/` (ไฟล์ `.pdf`, `.xlsx`, `.csv` ที่บันทึกจากระบบ)
  - `logs/error.log` (Dual Error Log ที่ทำงานได้แม้ฐานข้อมูลถูกล็อก)

## 3. การสร้างตัวติดตั้ง Windows NSIS Installer

```bash
pnpm build:installer
```
ตัวติดตั้งจะถูกสร้างภายใต้ `src-tauri/target/release/bundle/nsis/` รองรับภาษาไทยและอังกฤษ (`currentUser`, `lzma`)

## 4. การสำรอง กู้คืน และล้างระบบ (Backup, Restore & Two-Tier Reset)

- ระบบสำรองฐานข้อมูลอัตโนมัติวันละ 1 ครั้งด้วย `rusqlite::backup::Backup`
- การกู้คืนไฟล์ `.db` จะตรวจความถูกต้องของ Schema และสร้างไฟล์ Safety Snapshot (`village_prerestore_*.db`) อัตโนมัติก่อนเขียนทับ
- การล้างระบบต้องกรอกคำว่า `"RESET"` + รหัสผ่าน Admin และสร้าง Safety Snapshot (`village_prereset_*.db`) อัตโนมัติ
- **โหมด Online Sync**: บล็อกการกู้คืน `.db` และล้างระบบบนเครื่องลูก เพื่อป้องกันข้อมูลเก่าทับ Cloud Server (ให้ใช้ `ซิงค์ใหม่จาก Cloud` แทน)
