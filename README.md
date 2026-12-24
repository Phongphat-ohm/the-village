# The Village — ระบบบริหารจัดการหมู่บ้าน

แอปพลิเคชันบริหารจัดการข้อมูลหมู่บ้านแบบ **Offline-First Desktop (Tauri v2 + Rust + SQLite WAL + React 19 + Tailwind CSS v4)** พร้อม **Hybrid Cloud Sync (Axum 0.8 + PostgreSQL 16 + SSE)** และ **Browser Web View (Read-Only Default)**

## ความสามารถหลัก
- **ทะเบียนคุ้ม / โซน (`Zones`)** และ **ทะเบียนบ้านเลขที่ (`Households`)** พร้อมรหัสครัวเรือนอัตโนมัติ (`HH-0001`) และ `<MasterDataReadinessBanner>`
- **ทะเบียนประชากร / ครัวเรือน (`Residents`)** ตรวจ Checksum เลขบัตรประชาชน 13 หลัก, ปิดบังเลขบัตรประชาชนตาม PDPA (`x-xxxx-xxxxx-12-3`) ระดับ Backend, กฎเจ้าบ้าน 1 คนต่อบ้าน และ **ประวัติย้ายเข้า-ย้ายออกแบบ Append-Only (`resident_movements`)**
- **เอกสาร PDF ภาษาไทย (`pdfmake` + ฟอนต์ไทย Offline + ตราประทับยาง Canvas)**: ใบทะเบียนประวัติครัวเรือน A4 และหนังสือรับรองการอยู่อาศัย A4 พร้อมคีย์ลัด `Ctrl+P`/`Ctrl+S`
- **รายงานสถิติ (`Recharts`) และส่งออก `.xlsx`/`.csv`** แยกตามคุ้ม ช่วงอายุ เพศ และกลุ่มเปราะบาง
- **ความปลอดภัย RBAC 3 บทบาทเริ่มต้น (`super_admin`, `village_head`, `registrar`) + 3-State User Overrides**, Argon2id, First-Run Setup Wizard, Dual Error Log, Audit Log, SQLite Online Backup/Restore และ Two-Tier Reset
- **Cloud Sync & Self-Hosting Stack**: `crates/village-server` (`pnpm server:dev` zero-Docker embedded Postgres), Docker Compose + Caddy/Nginx SSE + Auto PG Backup + `pnpm host` CLI + GitHub Actions CI/CD

## คำสั่งเริ่มต้นใช้งาน
```bash
pnpm install
pnpm dev              # Frontend Desktop Dev (port 1420)
pnpm tauri dev        # รัน Desktop App (Tauri v2)
pnpm server:dev       # รัน Local Cloud Server (postgresql_embedded)
pnpm dev:web          # รัน Browser Web View (port 5173)
pnpm host             # เครื่องมือติดตั้ง Docker Self-Hosting แบบ Interactive
pnpm build            # Build Desktop Frontend
pnpm build:web        # Build Browser Web View (dist-web/)
cargo test --workspace # รัน Unit Tests ทั้ง 3 Crates
```

## เอกสารโครงการ
- [สารบัญเอกสาร (`docs/README.md`)](./docs/README.md)
- [กระดานติดตามงาน (`plans.html`)](./plans.html)
- [Design System (`DESIGN.md`)](./DESIGN.md)
- [Engineering Rules (`AGENTS.md`)](./AGENTS.md)
