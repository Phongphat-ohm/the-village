# The Village — Documentation Hub

สารบัญเอกสารหลักของโปรเจกต์ **The Village (ระบบบริหารจัดการหมู่บ้าน)** ใช้เป็นจุดเริ่มต้นก่อนเปิดไฟล์โค้ดเสมอ (**Docs-First Navigation**)

| เอกสาร | กลุ่มผู้อ่าน | เนื้อหาหลัก |
| :--- | :--- | :--- |
| [plans.html](../plans.html) | ทีมพัฒนา / ผู้บริหาร | กระดานติดตามความคืบหน้าโครงการรายเฟส (Phase 0–13) พร้อม Filter และสถานะราย Task |
| [CHANGELOG.md](../CHANGELOG.md) | ผู้ดูแลระบบ / ผู้ใช้งาน | บันทึกประวัติการเปลี่ยนแปลงทุกเวอร์ชัน (SemVer) และ Release Notes ก่อนออก Installer |
| [DESIGN.md](../DESIGN.md) | นักออกแบบ / Frontend | Design System Tokens (Cool Slate + Deep Blue), ฟอนต์, Custom Chrome และกฎ UI Component |
| [AGENTS.md](../AGENTS.md) | AI / นักพัฒนา | กฎเหล็กการเขียนโค้ด UI, File Separation, Workflow และ Security Guardrails |
| [architecture-and-api.md](./architecture-and-api.md) | นักพัฒนา Backend/Frontend | สถาปัตยกรรม 3-Crate Workspace, Shared Core, RBAC, Tauri IPC และ Cloud REST/SSE API |
| [database-schema.md](./database-schema.md) | นักพัฒนา DB / Sync | โครงสร้างตาราง SQLite + PostgreSQL, Indexes, Running Numbers, Append-Only Log และแนวทาง Migration ต่อยอดกองทุน/ประปา |
| [community-fund-brs.md](./community-fund-brs.md) | ทีมพัฒนา / คณะกรรมการกองทุน | เอกสาร BRS โมดูลกองทุนชุมชน (ผลสัมภาษณ์ Q1–Q28, กฎการเงิน Decimal-safe, ขอบเขตทางกฎหมาย และแผน Phase F0–F9) |
| [user-guide.md](./user-guide.md) | ผู้ใหญ่บ้าน / เจ้าหน้าที่ทะเบียน | คู่มือการใช้งานภาษาไทยแยกตามบทบาท การพิมพ์ PDF รายงาน คีย์ลัด และ Web View |
| [operations-guide.md](./operations-guide.md) | ผู้ดูแลระบบ / IT | การ Build Desktop & Web, Windows NSIS Installer, โครงสร้างโฟลเดอร์ข้อมูล และ Backup/Restore |
| [hosting-guide.md](./hosting-guide.md) | ผู้ดูแลเซิร์ฟเวอร์ | การโฮสต์ Cloud Sync ด้วย Docker Compose (`pnpm host`), Caddy HTTPS, Auto PG Backup และ CI/CD |
