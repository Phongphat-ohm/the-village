# Changelog — The Village (ระบบบริหารจัดการหมู่บ้าน)

บันทึกประวัติการเปลี่ยนแปลงเวอร์ชันทั้งหมดของโปรแกรม **The Village** (Tauri v2 Desktop + Axum/PostgreSQL Cloud Sync + Browser Web View)

---

## [1.4.1] — 2026-12-29

แพตช์แก้ไขระบบซิงก์ข้อมูล **กองทุนชุมชนจาก Cloud Server → Desktop** ให้ครบถ้วนสมบูรณ์ พร้อมระบบเติมข้อมูลเดิมอัตโนมัติ (Auto-Backfill) และรีเฟรชหน้าจอ Desktop ทันทีหลังซิงก์

### แก้ไข (Fixed)
- **Cloud → Desktop Fund Sync (`crates/village-server/src/routes/fund/sync_emit.rs`, `admin.rs`, `members.rs`, `deposits.rs`, `helper.rs`, `rbac.rs`)**:
  - เพิ่มการบันทึกเหตุการณ์ลง `sync_events` (`origin_device_id = 'CLOUD'`) และแจ้งเตือน SSE (`broadcaster.notify`) ทุกครั้งที่มีการสร้าง/แก้ไขกองทุน, บัญชีเงินสด/ธนาคาร, งวดบัญชี, สมาชิกกองทุน, ประเภทบัญชีเงินฝาก, บัญชีเงินฝาก, สมุดรายวัน และสิทธิ์เข้าถึงกองทุนผ่าน Web View
  - เพิ่มกลไก **Auto-Backfill (`ensure_fund_sync_backfill`)** ใน `GET /api/v1/sync/pull` เพื่อให้ข้อมูลกองทุนที่สร้างไว้บน Cloud ก่อนหน้านี้ถูกเติมลง `sync_events` และซิงก์ลงเครื่อง Desktop อัตโนมัติทันที
- **Desktop Fund Pull Apply & Auto-Refresh (`src-tauri/src/sync/fund_apply.rs`, `src/App.tsx`)**:
  - เพิ่มตัวรับการซิงก์สำหรับ `fund_deposit_products` และ `fund_deposit_accounts` ลง SQLite บนเครื่อง Desktop
  - เพิ่มการยิง event `the-village:funds-changed` เมื่อได้รับ `sync:status` เพื่อให้แถบเมนูด้านข้าง (Sidebar) และหน้ารวมกองทุนรีเฟรชข้อมูลใหม่โดยอัตโนมัติ

---

## [1.4.0] — 2026-12-29

เปิดตัว **ระบบกองทุนชุมชน (Community Fund — ออมทรัพย์และสินเชื่อ)** เต็มรูปแบบทั้ง **Offline-First Desktop** และ **Hybrid Cloud Sync / Browser Web View**, พร้อม **Per-Fund RBAC**, **Metro Tile Workspace + 2 เคาน์เตอร์ทำงานด่วน**, **คู่มือการใช้งาน 10 ขั้นตอนในหน้าเดียว**, และปรับปรุงหน้า **ล้างข้อมูลระบบ** + **Login UI**

### เพิ่มใหม่ (Added)
- **โมดูลกองทุนชุมชนครบวงจร (`crates/village-core/src/fund/*`, `src-tauri/src/commands/fund/*`, `src/pages/fund/*`)**:
  - เครื่องยนต์คำนวณทางการเงินแบบ Decimal-safe (`rust_decimal` + `i64` satang — ไม่มี floating-point) พร้อมระบบบัญชีคู่ (Double-Entry Ledger `Dr = Cr`) และ `idempotency_key` ป้องกันรายการซ้ำ
  - บริหารกองทุน ทุนตั้งต้น/บริจาค/โอนย้ายเงินสด-ธนาคาร รอบบัญชี และคิวอนุมัติ **Maker-Checker** (ห้ามผู้สร้างอนุมัติรายการตนเอง)
  - ทะเบียนสมาชิกกองทุนผูกกับทะเบียนประชากร (`residents`), ปิดบังเลขบัตรประชาชน PDPA + On-Demand Reveal, ค่าธรรมเนียมแรกเข้า และกฎ Clear-Before-Exit
  - ระบบเงินฝากและคำนวณดอกเบี้ยรายวัน (**Daily Balance**, ฐาน `Actual/365` & `Actual/Actual`, ประวัติอัตราดอกเบี้ยตามวันที่มีผล, ภาษีหัก ณ ที่จ่าย) พร้อม Maker-Checker
  - ระบบสินเชื่อ **4 เหตุการณ์** (คำขอกู้ + ตรวจคุณสมบัติ/ผู้ค้ำ → อนุมัติ → สร้าง/ลงนามสัญญา & ตารางงวด → เบิกจ่าย 3 ช่องทาง), รับชำระแบบ Waterfall (`ค่าปรับ → ดอกเบี้ย → เงินต้น`) + Advance Installment, คำนวณปิดยอดก่อนกำหนด, Aging/NPL Buckets และ LIFO Reversal
  - รายงานการเงิน งบทดลอง Dr/Cr ค่าใช้จ่ายดำเนินงาน การกระทบยอดเงินสด/ธนาคาร และส่งออก Excel (`.xlsx`)
- **Per-Fund RBAC Access Control (`fund_access_mode: 'all' | 'selected'` + `user_fund_access`)**:
  - กำหนดสิทธิ์รายกองทุนได้ในหน้าผู้ใช้และสิทธิ์ บังคับตรวจสิทธิ์ทั้ง Desktop และ Cloud Server (`require_fund_access`)
- **UI Redesign กองทุนชุมชนแบบ Modern Refined Metro Tiles + เคาน์เตอร์ทำงานด่วน**:
  - ยุบหมวดกองทุนใน Sidebar เหลือปุ่มหลัก `บริหารกองทุน` + ทางลัดกองทุนที่เข้าถึงได้สูงสุด 6 กองทุน
  - หน้าเลือกกองทุน (`FundHubPage`) + พื้นที่ทำงานกองทุน (`FundWorkspacePage`) พร้อม `<FundBreadcrumbBar>` (`← ย้อนกลับ` + Breadcrumbs)
  - **2 การ์ดเคาน์เตอร์ทำงานด่วนด้านหน้าสุดในกองทุน**: `ฝาก / ถอนเงินด่วน` (`FundQuickDepositPage`) และ `รับชำระเงินกู้ด่วน` (`FundQuickRepaymentPage`) พร้อมปุ่มจำนวนเงินด่วน, Preview ยอดคงเหลือเรียลไทม์, ตารางงวดถัดไป, กรอกเต็มงวด, ปิดยอดก่อนกำหนด และรายการล่าสุดด้านข้าง
  - UI Primitive `<CurrencyInput>` คั่นจุลภาค (`,`) หลักพันอัตโนมัติขณะพิมพ์พร้อมรักษาตำแหน่ง cursor ครบทุกช่องกรอกจำนวนเงินในระบบกองทุน (11 ไฟล์)
  - **คู่มือการใช้งานระบบกองทุน 10 ขั้นตอนในหน้าเดียว (`FundUserGuidePage`)** พร้อมปุ่มลัดข้ามขั้นตอน ลิงก์กระโดดไปทำงานจริง และตาราง Maker-Checker
- **Hybrid Online Mode & Cloud Sync สำหรับกองทุนชุมชน (`crates/village-server/src/routes/fund/*`, `fund_outbox.rs`, `fund_sync.rs`, `fund_apply.rs`)**:
  - เพิ่ม REST API `/api/v1/fund/*` ครบ **51 routes** และเชื่อม `fundApi.ts` รองรับ Browser Web View แบบ **Full Read + Write**
  - เพิ่มระบบซิงก์สองทิศทางแบบ UUID-resolved (LWW สำหรับ Master/Config, Append-Only Idempotency สำหรับสมุดรายวัน และซิงก์ `user_fund_access`)

### ปรับปรุงและแก้ไข (Changed & Fixed)
- **Redesign หน้าตั้งค่า > ล้างข้อมูลระบบ (`SystemResetPanel.tsx`) & แก้ไข `reset_system` ฝั่ง Backend (`system_cmd.rs`)**:
  - ออกแบบ UI ใหม่เป็นแถบรับรองความปลอดภัย 3 การ์ด, ตัวเลือกระดับ 1/2 แบบ 2 การ์ดคู่ และกล่องยืนยัน 2 ขั้นตอนพร้อมแสดง/ซ่อนรหัสผ่าน
  - แก้ไข `reset_local_tables_in_tx` ให้ลบข้อมูลครบทุกโมดูล (ทะเบียน + ประปา + ร้านค้า 19 ตาราง + กองทุน 23 ตาราง) ตามลำดับ FK-safe พร้อมเคลียร์ self-FK ก่อนลบทั้ง Tier 1 และ Tier 2
- **ปรับปรุงหน้า Login (`LoginPage.tsx`) และ `README.md`**: อัปเดตเนื้อหาและ Mockup Preview ให้ครอบคลุมครบทั้ง 4 โมดูล (ทะเบียน, ประปา, ร้านค้า POS, กองทุนชุมชน)
- **แก้ไขความเสถียรระบบ Cloud Sync (`sync.rs`, `sync_engine.rs`, `shop_sync.rs`, `fund_sync.rs`)**:
  - แก้ปัญหา `shop_settings_uuid_key` ซ้ำ, เพิ่ม FK parent guard ก่อน insert และเพิ่ม per-event `SAVEPOINT` ใน `push_batch` เพื่อไม่ให้ event เดี่ยวที่ผิดพลาดทำให้ทั้ง batch ล้มเหลว

### ฐานข้อมูล (Database)
- เพิ่ม SQLite migrations 20 ตาราง `fund_*` + `users.fund_access_mode` + `user_fund_access` และ 6 บทบาทกองทุนมาตรฐาน (รวม 11 บทบาทระบบ)
- เพิ่ม PostgreSQL migrations `0012_community_fund.sql` (`residents(uuid)` / `users(id)` UUID FKs + Multi-Tenant `UNIQUE(tenant_id, code)`) และ `0013_fund_rbac_scope.sql`

---

## [1.3.2] — 2026-12-28

เพิ่ม **ระบบออกแบบและพิมพ์บัตรสมาชิก 2 หน้า (CR80 หน้า–หลัง + Duplex Mirror A4)** พร้อมซิงก์ Desktop ↔ Web/Cloud และแก้ไขปัญหาหน้าต่าง **PDF Preview โหลดซ้ำ**

### เพิ่มใหม่ (Added)
- **ระบบออกแบบและพิมพ์บัตรสมาชิก 2 หน้า (`MemberCardDesignerModal`, `QuickPrintMemberCardModal`, `pdfMemberCardDomSheet.tsx`, `shop_member_card_templates`)**:
  - รองรับขนาดมาตรฐานบัตร **CR80 (85.6 × 54 มม.)** วาง 2×5 (10 ใบ/หน้า A4) และปรับขนาด/ระยะห่าง/เส้นประตัดได้ในสตูดิโอ
  - ออกแบบ **ด้านหน้า** และ **ด้านหลัง** แยกอิสระด้วยแท็บสลับบนแคนวาส พร้อมตัวแปรข้อมูลสมาชิก 12 ฟิลด์ และบาร์โค้ด Code128 / QR Code (`SHM-xxxx`) สแกนผูกสมาชิกที่หน้าขาย POS โหมด `F4` ได้ทันที
  - ส่งออก PDF A4 100% WYSIWYG รองรับโหมด **2 หน้า (สลับซ้าย–ขวา / Horizontal Mirror อัตโนมัติสำหรับพลิกกระดาษด้านยาว)**, เฉพาะด้านหน้า, และเฉพาะด้านหลัง
  - เพิ่มตาราง `shop_member_card_templates` (SQLite + PostgreSQL migration `0011`), REST API `/api/v1/shop/member-card-templates`, และซิงก์สองทิศทางครบวงจร
  - รวมประเภท **"บัตรสมาชิก"** ใน `ShopStudioPage` และเพิ่มปุ่ม **"พิมพ์บัตรสมาชิก"** + ปุ่มพิมพ์รายคนบนหน้า `ShopMembersPage`

### ปรับปรุงและแก้ไข (Changed & Fixed)
- **แก้ไขบั๊กหน้าต่าง PDF Preview โหลดซ้ำ (`PdfDocumentModal.tsx`, `WaterReceiptModal.tsx`)**:
  - ย้าย `generateBytes` และ `onClose` เข้า `useRef` และจัดการ `blobUrl` ด้วย `blobUrlRef` เพื่อไม่ให้ parent re-render รีเซ็ต iframe และขึ้นหน้าโหลดซ้ำอีก
  - เพิ่ม prop `refreshKey` แบบ optional ให้ `WaterReceiptModal` อัปเดตพรีวิวสดเมื่อปรับตำแหน่งตราประทับ X/Y ได้ตามเดิม
- **แก้ไขหน้าสตูดิโอออกแบบ (`ShopStudioPage.tsx`)**:
  - เพิ่มปุ่ม **`สร้างบัตรสมาชิก`** ในกล่อง Empty State ให้ครบทั้ง 3 ประเภท และปรับข้อความหัวข้อให้ตรงตามตัวกรองที่เลือก

---

## [1.3.1] — 2026-12-27

เพิ่มการรองรับ **ระบบกองทุนร้านค้าประจำหมู่บ้านครบวงจรบน Web View**, **ซิงก์ข้อมูลร้านค้าสองทิศทาง (Desktop ↔ Cloud Server)** แบบสมบูรณ์ครบทั้ง 14 ตาราง พร้อมปรับปรุงความเสถียรการเริ่มต้น Docker PostgreSQL

### เพิ่มใหม่ (Added)
- **Village Shop Cloud REST API & Web Transport (`crates/village-server/src/routes/shop/*`, `0010_shop_web_api_support.sql`, `src/lib/shopApi.ts`)**:
  - เพิ่ม REST API `/api/v1/shop/*` ครบทุกโมดูล (ตั้งค่าร้านค้า, สมาชิกและหุ้น, หมวดหมู่/สินค้า/บาร์โค้ด/สต็อก/แจ้งเตือน, คูปองและชุดคูปอง, แม่แบบบัตรคูปองและป้ายราคา, ขาย POS/ยกเลิกบิล/คืนสินค้า/รับชำระหนี้เงินเชื่อ, ปันผลและเฉลี่ยคืน, รายงานสรุป) พร้อม RBAC, `audit_logs` และ SSE broadcast
  - อัปเดต `shopApi.ts` ให้ตรวจจับ `isTauriRuntime()` อัตโนมัติ เปลี่ยนไปเรียก HTTP API บน Browser Web View (แก้ปัญหา `TypeError: Cannot read properties of undefined (reading 'invoke')` ทุกหน้าในระบบขายบนเว็บ)
- **ระบบนำเข้าข้อมูลสินค้าแบบจับคู่คอลัมน์อิสระ (Smart Product Import — `ProductImportModal.tsx`, `shopProductImport.ts`)**:
  - รองรับ `.xlsx`, `.xls`, `.csv` (UTF-8 ภาษาไทย) โดยไม่ต้องใช้ไฟล์ต้นแบบ พร้อมคู่มือคอลัมน์ (จำเป็น/แนะนำ/เพิ่มเติม), เลือก Sheet, เดาจับคู่คอลัมน์อัตโนมัติ (Auto-Map ไทย/อังกฤษ) และสลับแถวแรกเป็นหัวตารางได้
  - รองรับโหมดจัดการสินค้าซ้ำ (`ข้าม` / `อัปเดตทับ`), สร้างหมวดหมู่ใหม่อัตโนมัติ + หมวดหมู่ตั้งต้น, ตาราง Preview แยกแถวผ่าน/ซ้ำ/ผิดพลาด, และตัวเลือกบวกสต็อกเพิ่มเมื่ออัปเดต ใช้งานได้ครบทั้ง Desktop SQLite และ Web PostgreSQL พร้อม Sync อัตโนมัติ
- **ระบบ Sync กองทุนร้านค้าสองทิศทาง (`src-tauri/src/db/shop_outbox.rs`, `src-tauri/src/sync/shop_apply.rs`, `crates/village-server/src/services/shop_sync.rs`)**:
  - เพิ่ม UUID-based outbox payload และ full-snapshot sync ครบทั้ง 14 ตาราง `shop_*` ตามลำดับ FK พร้อม backfill อัตโนมัติเมื่อกด **ซิงก์ทันที** บนเครื่องที่ต่อ Online อยู่แล้ว
  - เพิ่ม Server materialization ครบทุกตาราง `shop_*` พร้อม natural-key reconciliation ป้องกันข้อผิดพลาดรหัสซ้ำ และ Desktop pull-apply สำหรับดึงข้อมูลร้านค้าที่แก้ไขจาก Web หรือเครื่องอื่นกลับมาลง SQLite

### ปรับปรุงและแก้ไข (Changed & Fixed)
- **ปรับปรุง UX หน้าขาย POS (`ShopPosPage.tsx`)**:
  - แสดงสินค้าที่สแกน/เพิ่มล่าสุดไว้บนสุดของตะกร้าอัตโนมัติ พร้อมป้าย `ล่าสุด`, ลำดับแถวนับจากรายการล่าสุด และเลื่อน scroll ขึ้นบนสุดให้มองเห็นทันที
  - แสดงรายการสินค้าด่วนด้านขวาแบบ Pagination หน้าละ 12 รายการ พร้อมปุ่มเปลี่ยนหน้าและรีเซ็ตกลับหน้า 1 อัตโนมัติเมื่อค้นหาหรือเปลี่ยนหมวดหมู่
- **ความเสถียรของ Docker Compose & PostgreSQL (`docker-compose.yml`, `crates/village-server`)**:
  - โหลด `.env.docker` บนบริการ PostgreSQL และซิงก์รหัสผ่านอัตโนมัติเพื่อแก้ปัญหา `28P01` auth mismatch
  - เพิ่ม startup retry loop สำหรับการเชื่อมต่อฐานข้อมูลใน `village-server` และปรับจูน healthcheck

---

## [1.3.0] — 2026-12-27

เปิดตัวโมดูล **ระบบกองทุนร้านค้าประจำหมู่บ้าน (Village Shop Fund)** ครบวงจร พร้อมหน้าขาย POS แบบ 60/40 สแกนไวสไตล์มินิมาร์ท, สมาชิกร้านค้าผูกทะเบียนประชากร, สินค้าขายตามน้ำหนัก/ปริมาตร/ความยาว, คูปองส่วนลดแบบสร้างเป็นชุด (Batch), ปันผลและเฉลี่ยคืน, รายงาน/กราฟวิเคราะห์ และ **สตูดิโอออกแบบป้ายราคาและบัตรคูปอง A4 (WYSIWYG PDF)**

### เพิ่มใหม่ (Added)
- **ระบบกองทุนร้านค้าประจำหมู่บ้านครบวงจร (`ShopPosPage`, `ShopMembersPage`, `ShopProductsPage`, `ShopCouponsPage`, `ShopSalesPage`, `ShopDividendsPage`, `ShopReportsPage`)**:
  - **สมาชิกร้านค้าและทุนเรือนหุ้น**: ผูกข้อมูลอัตโนมัติกับทะเบียนประชากรผ่าน `<Autocomplete>` (รองรับทั้งลูกบ้านและสมาชิกภายนอก), ซื้อ/ถอนหุ้น, พิมพ์ใบเสร็จหุ้น PDF, วงเงินเชื่อและรับชำระหนี้เงินเชื่อ, ส่งออก Excel/PDF
  - **สินค้า หมวดหมู่ และคลังสินค้า**: รองรับสินค้าขายเป็นชิ้นและชั่ง/ตวง/วัดหลายหน่วย (น้ำหนัก กก./ขีด/กรัม, ปริมาตร ลิตร/มล., ความยาว เมตร/ซม.) พร้อมหักน้ำหนักภาชนะ (Tare), ระบบแจ้งเตือนสินค้าหมด/เหลือน้อย/ค้างนาน, ฟิลด์ **รายละเอียดสินค้า (`description`)**, และประวัติเคลื่อนไหวสต็อก
  - **หน้าขาย POS สไตล์ 7-Eleven (60/40 Fast-Scan Layout)**: ช่องสแกนรวม 3 โหมด (`F2` สินค้า / `F4` สมาชิก / `F7` คูปอง), โหมดเต็มหน้าจอ (`F10`), พักบิล (`F8`), รับชำระเงิน (`F9` เงินสด/โอน/เงินเชื่อ), คีย์ลัดครบชุดรองรับทั้งคีย์บอร์ดไทยและอังกฤษ, หน้าต่างสรุป **จำนวนเงินทอนขนาดใหญ่คู่กับใบเสร็จรับเงิน** (กด `Enter` ปิดเพื่อเริ่มบิลใหม่ทันที) และรองรับพิมพ์ใบเสร็จความร้อน 58/80mm (Silent Print)
  - **ระบบคูปองส่วนลดและสร้างเป็นชุด (Coupon Batch Generator)**: สร้างโค้ดอัตโนมัติหลายรูปแบบ (เรียงเลข/สุ่มตัวอักษร/แบ่งกลุ่ม/ตัวเลขล้วน) พร้อมบาร์โค้ด Code128/QR และหน้าต่างพิมพ์ด่วนที่กรอง/เลือกคูปองก่อนพิมพ์พร้อมแบ่งหน้า A4 อัตโนมัติ
  - **ระบบปันผลและเฉลี่ยคืน (`ShopDividendsPage`)**: คำนวณเงินปันผลตามหุ้นและเงินเฉลี่ยคืนตามยอดซื้อ, อนุมัติงวด, บันทึกการจ่ายเงิน และออกรายงาน PDF/Excel
  - **รายงานและกราฟวิเคราะห์ร้านค้า (`ShopReportsPage`)**: กราฟยอดขาย-กำไรรายวัน, สัดส่วนหมวดหมู่, ช่องทางชำระเงิน, สินค้าขายดี Top 10 และส่งออก Excel
- **สตูดิโอออกแบบป้ายราคาสินค้าและบัตรคูปอง A4 (`ShopStudioPage`, `PriceTagDesignerModal`, `CouponCardDesignerModal`)**:
  - หน้าสตูดิโอรวมแม่แบบทั้งหมดพร้อมพรีวิวสัดส่วน 1:1 `mm` จริง และหน้ากระดาษเปล่าเมื่อสร้างแม่แบบใหม่
  - รองรับ Drag & Drop ด้วย Pointer Events, ซูมแคนวาส (`Ctrl + ล้อเมาส์`), **กล่องจัดวางแบบ Flex ซ้อนชั้นได้ (Recursive Nested Box)** พร้อม Layer Tree แบบพับ/กาง, เปลี่ยนชื่อคอมโพเนนต์, คีย์ลัดครบชุด + Undo/Redo (`Ctrl+Z`/`Ctrl+Y`)
  - รองรับ **อัปโหลดฟอนต์เอง + ชุดฟอนต์ในตัว**, **ชุดสีและตัวเลือกสีสไตล์ Canva**, **ภาพพื้นหลัง (Background Image)** ปรับ Fit/Scale/จุดวาง 9 ตำแหน่ง/X-Y/Repeat/Opacity/Blur/Overlay, ปรับขนาดพื้นที่เนื้อหาข้อความ (Line Height/Letter Spacing/จำกัดบรรทัด/ความกว้างกรอบ) และตัวแปร `{{description}}`
  - **ป้ายราคาสินค้าแบบวางชิดกัน 0mm มุมเหลี่ยม 0px** คำนวณความสูงอัตโนมัติจาก DOM จริง พร้อมส่งออก **PDF A4 แบบ 100% WYSIWYG** (`html-to-image` + `pdfmake`)

### ปรับปรุงและแก้ไข (Changed & Fixed)
- **เพิ่มความเร็วการโหลดทุกหน้าในระบบร้านค้า (`shopCache.ts`, `shop_sales_cmd.rs`, `shop_dividend_cmd.rs`, `shop_product_cmd.rs`)**:
  - แก้ N+1 SQL queries ใน `list_shop_sales` (จากสูงสุด 501 query เหลือ 2 query) และ `list_shop_dividend_periods` (เหลือ 2 query)
  - แยกโหลด `xlsx` และ Modal สตูดิโอ/พิมพ์ด่วนแบบ Lazy Loading (ลดขนาด `ShopStudioPage` จาก 145 kB เหลือ 16 kB) และเพิ่ม Stale-While-Revalidate Cache สำหรับการสลับแท็บทันที 0ms

---

## [1.2.1] — 2026-12-26

เปิดใช้งานการจัดการข้อมูลเต็มรูปแบบบน Web View, แสดงเลขเวอร์ชันอัตโนมัติทั้ง Desktop และ Web, แก้ไข CORS หน้าสแกนค่าน้ำบน Desktop ผ่าน Native Rust IPC, และ Redesign เอกสาร PDF ทั้ง 5 แบบพร้อมโหมดพิมพ์เฉพาะตราประทับ "ชำระแล้ว" ทับ PromptPay QR

### เพิ่มใหม่ (Added)
- **Full Web View Management (`crates/village-server` + `httpTransport.ts` + `uuidRegistry.ts`)**:
  - เพิ่ม Cloud REST Write APIs ครบทุกโมดูล (คุ้ม/บ้าน/ประชากร/ย้ายเข้า-ออก/หนังสือรับรอง/ประปาครบวงจร/ตั้งค่าหมู่บ้าน/RBAC ผู้ใช้และบทบาท) พร้อม `sync_events` + SSE broadcast ซิงค์กลับ Desktop อัตโนมัติและ `audit_logs` ที่คัดกรอง PDPA
  - เพิ่ม BiMap `UUID <-> Numeric ID` (`src/lib/transport/uuidRegistry.ts`) ให้ตัวกรองและ `<Autocomplete>` บนเว็บทำงานตรงกัน 100%
  - อนุญาตให้เปลี่ยนรหัสผ่านของตนเองได้เสมอแม้เว็บอยู่ในโหมด Read-Only (`WEB_WRITE_ENABLED=false`) และปรับ `SetupWizardPage` / `SettingsPage` / Session Expiry บนเว็บ
- **Auto-Synced Version Display (`src/lib/version.ts` + `scripts/sync-version.mjs`)**:
  - Inject `VITE_APP_VERSION` อัตโนมัติจาก `package.json` และแสดงเลขเวอร์ชัน (`.font-mono-num`) บน `Sidebar`, `LoginPage` และ `SyncStatusBar` พร้อมแจ้งเตือนสี amber เมื่อเวอร์ชันหน้าเว็บกับ Cloud API ไม่ตรงกัน
  - เพิ่มคำสั่ง `pnpm version:sync` สำหรับซิงก์ SemVer ข้าม `package.json`, `Cargo.toml` และ `src-tauri/tauri.conf.json` อัตโนมัติ
- **โหมดพิมพ์เฉพาะตราประทับ "ชำระแล้ว" ทับ PromptPay QR (`pdfWaterReceipt.ts` + `WaterReceiptModal.tsx`)**:
  - จัดพิกัด Fixed Footer คงที่ (`WATER_BILL_COORDS`) ให้ทั้งใบแจ้งหนี้ A5 แนวนอน และ A4 2-Up วาง PromptPay QR ตรงตำแหน่งเดียวกันทุกใบ
  - เพิ่มปุ่มสลับโหมด **"พิมพ์เฉพาะตราประทับ"** บนกระดาษว่างพร้อมตัวปรับชดเชยระยะเครื่องพิมพ์ X/Y (±0.5 มม., จำค่าใน `localStorage`) และพื้นขาวทึบ 96% เพื่อประทับทับ PromptPay QR ได้คมชัด

### ปรับปรุงและแก้ไข (Changed & Fixed)
- **แก้ไข CORS / CSP / Auth หน้าสแกนค่าน้ำบน Desktop (`water_scan_cmd.rs` + `waterScanClient.ts`)**:
  - ย้ายการเรียก Cloud API จาก WebView `fetch()` ไปผ่าน Tauri Rust IPC (`reqwest`) ใช้ Token ที่เข้ารหัสอยู่ใน SQLite พร้อม auto-refresh, ตรวจสิทธิ์ `water.*` แทน `settings.sync`, และปลุก `sync_notify` ให้ซิงค์บิลลงเครื่องทันที
- **Redesign เอกสาร PDF ทั้ง 5 แบบ (`pdfEngine.ts`, `pdfStamp.ts`, `pdfWaterReceipt.ts`, `pdfWaterMeterQrSheet.ts`, `pdfWaterReadingSheet.ts`, `pdfHouseholdRecord.ts`, `pdfResidencyCert.ts`)**:
  - ใช้ภาษาออกแบบ Cool Slate + Deep Blue, `buildStatusBadge`, `buildStandardTableLayout`, `buildPageFooter`, เส้นประตัดสติกเกอร์ และแก้ให้ `/api/v1/web/config` ส่ง `promptpay_id` เพื่อให้ PDF บนเว็บแสดง PromptPay QR ได้ครบ
- **แก้ไข Docker API Version (`Dockerfile`)**:
  - เปลี่ยนจากการสร้าง `Cargo.toml` ปลอมที่ hardcode `version = "0.1.0"` มาเป็น `COPY Cargo.toml` จริงแล้วตัด `"src-tauri",` เพื่อให้ Docker API ดึงเวอร์ชันตรงกับ workspace อัตโนมัติ

---

## [1.2.0] — 2026-12-25

เพิ่มโหมดเชื่อมต่อ Cloud Server ในหน้า Setup Wizard เพื่อดึงการตั้งค่าและข้อมูลเริ่มต้นจากเซิร์ฟเวอร์อัตโนมัติ และปรับปรุง Factory Reset ให้ล้างคืนค่าเริ่มต้นทั้งหมดกลับไปหน้า Setup Wizard

### เพิ่มใหม่ (Added)
- **Cloud-First Setup Wizard (`SetupWizardPage` + `complete_cloud_initial_setup`)**:
  - เพิ่มหน้าเลือกโหมดเริ่มต้นระหว่าง **เชื่อมต่อ Cloud Server (Online Station)** และ **ใช้งานออฟไลน์ในเครื่อง (Offline)**
  - เมื่อเลือกเชื่อมต่อ Cloud Server ระบบจะยืนยันตัวตน ดึงการตั้งค่าหมู่บ้าน (`/api/v1/settings`) สร้างบัญชีออฟไลน์ด้วยรหัสผ่านเดียวกัน (Argon2id) และดึงข้อมูลเริ่มต้นทั้งหมด (`/api/v1/sync/pull`) ลง SQLite อัตโนมัติ พร้อมเปิด Online Sync ทันที
- **พิมพ์ใบแจ้งหนี้ค่าน้ำประปาแบบชุด (`WaterBatchPrintModal` + `buildWaterReceiptBatchPdfBytes`)**:
  - เพิ่มปุ่ม **`พิมพ์ใบแจ้งหนี้แบบชุด`** ในหน้า `WaterBillsPage` รองรับพิมพ์ทั้งคุ้ม/ทั้งหมู่บ้าน (`<Autocomplete>`) หรือเลือกเฉพาะรายบุคคล/บ้านเลขที่ (Checkbox + ค้นหา)
  - กรองสถานะบิล (ค่าเริ่มต้น: เฉพาะรอชำระ / ชำระแล้ว / ทั้งหมดไม่รวมยกเลิก) และเลือกรูปแบบกระดาษได้ 2 แบบ: **A4 แนวตั้ง (2 ใบ/หน้า พร้อมเส้นประตัดกระดาษ)** และ **A5 แนวนอน (1 ใบ/หน้า)**

### ปรับปรุงและแก้ไข (Changed & Fixed)
- **Full Local Factory Reset (`reset_system` ระดับ `factory`)**:
  - ล้างข้อมูลบนเครื่องครบทุกตารางรวม `users`, `user_permission_overrides`, custom `roles` (`is_system = 0`), `audit_logs`, `error_logs` และรีเซ็ต `village_settings` + `device_config` กลับเป็นค่าเริ่มต้นทั้งหมด (โดยไม่กระทบข้อมูลบน Cloud Server และยังคงสร้าง Safety Snapshot ก่อนลบ)
  - เคลียร์ session ทันทีหลังล้างข้อมูล เพื่อให้แอปเด้งกลับสู่หน้า **Setup Wizard** โดยอัตโนมัติ
- **Sync Pull UUID Reconciliation (`sync/apply.rs`, `sync/worker.rs`, `sync_cmd.rs`)**:
  - ปรับ `uuid` ให้ตรงกับ Cloud อัตโนมัติเมื่อรหัสหลักซ้ำ (`zones.code`, `households.house_no`, `water_meter_sizes.code`, `water_rate_plans.code`)
  - แยก apply รายการขาลงด้วย `SAVEPOINT` ต่อรายการไม่ให้ข้อมูลชุดอื่นถูก rollback
  - เมื่อกด **ใช้ค่าจาก Cloud** (`resolved_remote`) ระบบจะรีเซ็ต `last_cursor = 0` และสั่งซิงค์ดึงข้อมูลใหม่ทันที
- **Web & Mobile Water Scan Readiness (`village-server`, `WaterScanPage`, `pnpm host`)**:
  - ตรวจจับ Public HTTPS Domain อัตโนมัติจาก `PUBLIC_BASE_URL` → `PUBLIC_URL` → `DOMAIN_NAME` และ Reverse Proxy Headers (`X-Forwarded-Proto`/`CF-Visitor` + `Host`) พร้อมซิงก์ `PUBLIC_BASE_URL` ใน `.env.docker` อัตโนมัติ
  - อนุญาตให้เจ้าหน้าที่ที่มีสิทธิ์ประปา (`water.readings.create` / `water.bills.pay`) สแกนจดและรับชำระค่าน้ำบนเว็บได้ทันทีโดยไม่ขึ้นแจ้งเตือน `WEB_WRITE_ENABLED=true` / `PUBLIC_BASE_URL` (หน้าแอดมินอื่นยังคง Read-Only ตามค่าเริ่มต้น)
  - หยุดการหมุน refresh token โดยไม่จำเป็นตอนเรียก public endpoint `/api/v1/web/config`

---

## [1.1.4] — 2026-12-25

ออกแบบระบบ Windows NSIS Installer ใหม่ทั้งหมดให้ทำงานแบบ Direct In-Place Update & Repair ในคลิกเดียวโดยไม่เด้งหน้าต่าง Uninstaller

### ปรับปรุงและแก้ไข (Changed & Fixed)
- **Direct In-Place Update & Repair (`src-tauri/nsis/installer.nsi` + `maintenance-page.nsh`)**:
  - **แก้ไขปัญหาเด้งหน้า Uninstall เมื่อกดอัปเดต**: เปลี่ยนการทำงานของโหมด **อัปเดต (Update)** และ **ซ่อมแซม (Repair)** ให้เขียนทับไฟล์ระบบในโฟลเดอร์เดิม (`$INSTDIR`) โดยตรงผ่าน `Section Install` โดย **ไม่เรียกหน้าต่าง `uninstall.exe` ขึ้นมาคั่น** และไม่แตะต้องฐานข้อมูล SQLite / ไฟล์สำรองใน `%LOCALAPPDATA%\com.thevillage.app\`
  - **ลดขั้นตอนที่ไม่จำเป็นเมื่อมีโปรแกรมในเครื่องแล้ว**: ตรวจจับการติดตั้งเดิมตั้งแต่ `.onInit` (`DetectExistingInstallation`) ข้ามหน้า Welcome และหน้าเลือกโฟลเดอร์อัตโนมัติ เข้าสู่หน้า **อัปเดต / ซ่อมแซม / ถอนการติดตั้ง** ทันทีตั้งแต่หน้าแรก และเปลี่ยนข้อความปุ่มหลักตามตัวเลือก (`อัปเดตทันที >`, `ซ่อมแซม >`, `ถอนการติดตั้ง >`)
  - **ติดตั้งครั้งแรก (Fresh Install)**: ยังคงแสดงหน้า Welcome → เลือกโฟลเดอร์ → ติดตั้ง → Finish พร้อมสร้าง Desktop Shortcut และเปิดแอปตามปกติ
  - **ถอนการติดตั้ง (Uninstall)**: เรียก Uninstaller เฉพาะเมื่อผู้ใช้เลือก "ถอนการติดตั้ง" เท่านั้น ถ้ายกเลิกจะย้อนกลับมาหน้าบำรุงรักษา และถ้าถอนเสร็จจะปิดตัวติดตั้งทันที (`Quit`)
  - เพิ่ม `installerIcon` (`icons/icon.ico`) และภาพ Header ให้ทั้งฝั่ง Installer และ Uninstaller

---

## [1.1.3] — 2026-12-25

ติดตั้งระบบ NSIS Custom Template (`installer.nsi`) และหน้าบำรุงรักษา (`maintenance-page.nsh`) ตามมาตรฐาน `the-project-blueprint` ครบชุด 5 ไฟล์

### เพิ่มใหม่ (Added)
- **Custom NSIS Maintenance Page (`src-tauri/nsis/installer.nsi` + `maintenance-page.nsh`)**:
  - ตรวจจับเวอร์ชันที่ติดตั้งอยู่เดิม (`$ExistingVersion`) เทียบกับเวอร์ชันตัวติดตั้ง (`${VERSION}`) อัตโนมัติ
  - **เมื่อมีเวอร์ชันใหม่กว่า**: แสดง 3 ตัวเลือกชัดเจน — **อัปเดตเป็นเวอร์ชันใหม่ (Update)**, **ซ่อมแซม/อัปเดตทับโดยตรง (Repair)**, และ **ถอนการติดตั้งเท่านั้น (Uninstall)**
  - **เมื่อติดตั้งเวอร์ชันเดียวกันอยู่แล้ว**: แสดงตัวเลือก **ซ่อมแซม (Repair)** และ **ถอนการติดตั้งเท่านั้น (Uninstall)**
  - แก้ไขพฤติกรรมปุ่ม **ถอนการติดตั้ง** ให้ปิดตัวติดตั้งทันทีหลังถอนเสร็จ (`Quit`) ไม่ไหลไปติดตั้งใหม่โดยไม่ตั้งใจ

---

## [1.1.2] — 2026-12-25

ปรับปรุงระบบจัดการคิวข้อขัดแย้งการซิงค์ และเพิ่มหน้าบำรุงรักษาภาษาไทยในตัวติดตั้ง Windows NSIS (ตรวจเวอร์ชัน อัปเดต ซ่อมแซม และถอนการติดตั้ง)

### เพิ่มใหม่ (Added)
- **Windows NSIS Maintenance Mode ภาษาไทย (`src-tauri/nsis/thai-strings.nsh`)**:
  - ตรวจจับเวอร์ชันเดิมในเครื่องอัตโนมัติ (`SemverCompare`)
  - เมื่อพบเวอร์ชันเก่ากว่า แสดงหน้า **อัปเดตเป็นเวอร์ชันใหม่** (คงข้อมูลฐานข้อมูลเดิมไว้ครบถ้วน)
  - เมื่อพบเวอร์ชันเดียวกัน แสดงตัวเลือก **ซ่อมแซม / ติดตั้งใหม่ (Repair)** หรือ **ถอนการติดตั้ง (Uninstall)** เป็นภาษาไทยสมบูรณ์

### แก้ไขบั๊ก (Fixed)
- **Sync Outbox → Conflict Queue (`src-tauri/src/sync/worker.rs`)**: แยกรายการที่ถูก Cloud Server ปฏิเสธ (`HTTP 409`/`400`/`422`) ออกจาก batch แล้วส่งเข้าตาราง `sync_conflicts` พร้อมข้อความสาเหตุจริงจากเซิร์ฟเวอร์และแจ้งเตือนผ่าน `sync:conflict` เพื่อไม่ให้รายการค้างใน `sync_outbox` ตลอดไป

---

## [1.1.1] — 2026-12-25

แพตช์ความปลอดภัย PDPA (Zero-Plaintext-on-Wire), รองรับ Windows Native TLS Roots, แก้ไขปุ่มล้างข้อมูลเฉพาะบนเครื่อง และปรับปรุงเสถียรภาพ `pnpm host`

### ความปลอดภัย (Security)
- **Zero-Plaintext National ID บนเครือข่าย Sync**: ตัดการถอดรหัสและส่ง `national_id` แบบ plaintext ออกจาก `POST /api/v1/sync/push` (`src-tauri/src/sync/worker.rs`) และ `GET /api/v1/sync/pull` (`crates/village-server/src/routes/sync.rs`) ส่งเฉพาะ `national_id_hash` (HMAC-SHA256), `national_id_masked`, และ `national_id_encrypted` (AEAD ciphertext) เท่านั้น
- ปิดการส่งเลขบัตรประชาชนแบบไม่ปิดบังใน `get_household_detail` ให้แสดงแบบปิดบัง (`x-xxxx-xxxxx-12-3`) เสมอเช่นเดียวกับ `list_residents`

### แก้ไขบั๊ก (Fixed)
- **Desktop Cloud Sync TLS**: เปิด `rustls-tls-native-roots` และ `http2` ใน `src-tauri/Cargo.toml` เพื่อให้แอป Desktop เชื่อถือใบรับรองจาก Windows Root Store (รองรับ Let's Encrypt `CN=YE2` / TLS 1.3) และแสดงสาเหตุละเอียดเมื่อเชื่อมต่อ Cloud ไม่ได้
- **Local Force Reset (`reset_system`)**: ล้างข้อมูลครบทุกตารางรวมตารางประปาหมู่บ้าน (`water_bills`, `water_meter_replacements`, `water_meters`, `water_rate_plans`, `water_meter_sizes`) ตามลำดับ FK พร้อมตัด `device_config` กลับเป็น `offline` อัตโนมัติเพื่อลบเฉพาะบนเครื่องโดยไม่กระทบ Cloud Server
- **Self-Hosting CLI (`pnpm host`)**: ตรวจสอบและแยก Cloudflare Tunnel Token อัตโนมัติ (ปฏิเสธ Replica ID/UUID), เพิ่มเมนูสลับ `PROXY_MODE`, เมนูแก้ `CLOUDFLARE_TUNNEL_TOKEN`, เมนูล้าง Local DB Volume และลบ container ของ profile ที่ไม่ได้ใช้งานอัตโนมัติ

---

## [1.1.0] — 2026-12-25

อัปเดตมาตรฐานโปรเจกต์ ความปลอดภัยข้อมูลส่วนบุคคล (PDPA) โลโก้/NSIS Branding สคริปต์ติดตั้งแบบขออนุญาตผู้ใช้ และอัปเดต dependencies รุ่นเสถียรล่าสุดให้สอดคล้องกับ `the-project-blueprint`

### เพิ่มใหม่ (Added)
- **PDPA On-Demand National ID Reveal**:
  - เพิ่มคำสั่ง `reveal_resident_national_id` (Desktop Tauri IPC) และ `POST /api/v1/residents/{uuid}/reveal-national-id` (Cloud Server) ตรวจสิทธิ์ `residents.view_national_id` และบันทึก `PII_REVEAL` ลง `audit_logs` ทุกครั้ง
  - เพิ่มปุ่มเปิด/ซ่อนเลขบัตรประชาชนแบบ On-Demand ในหน้าทะเบียนประชากร (`ResidentsPage`) โดยเก็บค่าที่เปิดดูไว้เฉพาะในหน่วยความจำชั่วคราวเท่านั้น
- **Windows NSIS Installer Branding**:
  - สร้างภาพ `src-tauri/nsis/header.bmp` (`150×57`) และ `src-tauri/nsis/sidebar.bmp` (`164×314`) โทน Deep Blue และเชื่อมใน `src-tauri/tauri.conf.json`
  - เพิ่มไฟล์ `logo.png` ที่ root ของโปรเจกต์ขนาด `256×256` RGBA

### ปรับปรุง (Changed)
- **ปรับขนาดโลโก้ Squircle**: ลดขนาด `public/logo.png` จาก `2048×2048` เป็น `256×256` 32-bit RGBA เพื่อลดเวลาโหลดบน Splash Screen และ Web View (คงไอคอน Tauri ความละเอียดสูงใน `src-tauri/icons/`)
- **One-Stop GitHub Installers (`deploy/install.sh` และ `deploy/install.ps1`)**:
  - แยกขั้นตอนตรวจสอบความพร้อมระบบแบบ Read-Only (`[OK]`/`[MISS]`) แสดงรายการที่ขาดทั้งหมดก่อน และ **ขออนุญาตผู้ใช้ (`[Y/n]`) ก่อนติดตั้งโปรแกรมที่ขาดอัตโนมัติทุกครั้ง** หากผู้ใช้ปฏิเสธจะแสดงคำสั่งติดตั้งเองและออกอย่างปลอดภัยโดยไม่เปลี่ยนแปลงเครื่อง
- **เอกสารและแผนงาน**: อัปเดต `plans.html` (ครบ Phase 0–13), `AGENTS.md`, `DESIGN.md`, `docs/README.md`, `docs/architecture-and-api.md`, `docs/operations-guide.md`, และ `docs/hosting-guide.md`
- **Dependencies**: อัปเดต patch/minor dependencies ของ npm (`pnpm-lock.yaml`) และ Rust (`Cargo.lock`) เป็นรุ่นเสถียรล่าสุด

### ความปลอดภัย (Security)
- บังคับให้ `list_residents` (ทั้ง Desktop และ Cloud API) ส่งคืนเฉพาะเลขบัตรประชาชนแบบปิดบัง (`x-xxxx-xxxxx-12-3`) เสมอ ไม่ส่งเลขบัตรเต็มในรายการแบบกลุ่ม (Bulk List) เพื่อยกระดับการปฏิบัติตาม พ.ร.บ. คุ้มครองข้อมูลส่วนบุคคล (PDPA)
- ยืนยันการคัดกรองข้อมูลส่วนบุคคล (`redact_pii`) ใน `audit_logs`, `error_logs`, และ `logs/error.log` พร้อม unit test ตรวจสอบการบันทึก `PII_REVEAL` โดยไม่หลุดเลขบัตรจริงลงใน log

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
