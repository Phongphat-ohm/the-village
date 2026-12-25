# DESIGN.md — The Village Design System Specification

> **Single Source of Truth** สำหรับภาษาออกแบบ โทนสี ฟอนต์ Custom Desktop Chrome และข้อกำหนด UI Component ของโปรแกรม **The Village — ระบบบริหารจัดการหมู่บ้าน**

---

## 1. Visual Identity & Surface Mode

- **Surface Mode**: **Operate** — ออกแบบเพื่อการปฏิบัติงานทะเบียนบ้านและประชากรที่ต้องอ่านข้อมูลจำนวนมากได้อย่างรวดเร็ว แม่นยำ ลดความล้าสายตา และตรวจสอบตัวเลข/สถานะได้ทันที
- **Brand Theme**: **Cool Slate + Deep Blue** (ทางการ สะอาดตา ทันสมัย เชื่อถือได้)

### 1.1 Brand Logo, Squircle Artwork & Desktop Icon Standard
- **รูปทรงและสัดส่วน**: โลโก้แนว **macOS/iOS Squircle** (`32-bit RGBA PNG`, มุมนอกโปร่งใส, มุมโค้ง ~22–24%, พื้น gradient Deep Blue ไล่เฉดบน→ล่าง + ขอบ inner bevel บาง + สัญลักษณ์ศาลาไทย/ใบไม้สีครีมออฟไวท์กลางภาพพร้อม safe padding 16–18%)
- **ขนาดไฟล์มาตรฐาน**:
  - `logo.png` (root) และ `public/logo.png`: **`256×256` RGBA PNG** สำหรับ UI, `#app-splash` และ `<AppLogo size={16..64} />`
  - `src-tauri/icons/`: ครบชุด Tauri (`32x32.png`, `128x128.png`, `128x128@2x.png`, `icon.png`, `icon.ico`, `icon.icns`)
  - `src-tauri/nsis/`: ภาพ Windows NSIS Installer Branding โทน Deep Blue (`header.bmp` **`150×57`**, `sidebar.bmp` **`164×314`**)

---

## 2. Color Tokens

| Token Role | Hex / Value | Tailwind Class | การใช้งาน |
| :--- | :--- | :--- | :--- |
| **App Canvas** | `#f8fafc` | `bg-[#f8fafc]` / `bg-slate-50` | พื้นหลังพื้นที่ทำงานหลัก และ `#app-splash` |
| **Recessed Desktop Chrome** | `#f1f5f9` | `bg-[#f1f5f9]` / `bg-[#f1f5f9]/95` / `bg-[#f1f5f9]/75` | `<TitleBar>` (frosted), Desktop Sidebar, Bottom `<SyncStatusBar>`, Mobile Header |
| **Elevated Surface** | `#ffffff` | `bg-white rounded-2xl border border-slate-200/90 shadow-xs` | Cards, `<DataTable>`, `<Modal>`, Settings Panels, Login Card |
| **Border Default / Input** | `#e2e8f0` / `#cbd5e1` | `border-slate-200/90` / `border-slate-300` | เส้นขอบการ์ด / เส้นขอบ Input |
| **Primary Brand Accent** | `#1d4ed8` | `bg-blue-700 hover:bg-blue-800 text-white` | ปุ่มหลัก (Primary CTA), Active Nav, Active Tab, Focus Border (`focus:border-blue-600`) |
| **Primary Soft Tint** | `#eff6ff` / `#dbeafe` | `bg-blue-50` / `bg-blue-100 text-blue-800` | Row Hover (`hover:bg-blue-50/40`), Active Pill, Selection |
| **Primary Ink** | `#0f172a` / `#475569` | `text-slate-900` / `text-slate-600` | หัวข้อหลัก / ข้อความรอง |
| **Danger / Destructive** | `#dc2626` | `bg-red-600 hover:bg-red-700 text-white` | ยกเลิกเอกสาร, แจ้งเสียชีวิต/ย้ายออก, ล้างระบบ |

### Semantic Status Badges (Color-Never-Alone — ต้องมีข้อความภาษาไทยกำกับเสมอ)
- **ปกติ / อาศัยอยู่ / สำเร็จ / ออนไลน์**: `bg-emerald-100 text-emerald-800`
- **รอดำเนินการ / แจ้งเตือน / กำลังซิงค์ / ค้างส่ง**: `bg-amber-100 text-amber-800`
- **ข้อมูล / ย้ายเข้า / หนังสือรับรอง**: `bg-blue-100 text-blue-800`
- **เสียชีวิต / ยกเลิก / ขัดแย้ง / ขาดการเชื่อมต่อ**: `bg-red-100 text-red-700`
- **ย้ายออก / ปิดใช้งาน / ออฟไลน์**: `bg-slate-100 text-slate-600`

---

## 3. Typography & Numeric Discipline

- **Font Family**: `IBM Plex Sans Thai` (400, 500, 600, 700) โหลดแบบ Offline 100% ผ่าน `@fontsource/ibm-plex-sans-thai` ใน `src/main.tsx` (ห้ามใช้ Google Fonts CDN ใน Desktop Build)
- **Tabular Numerals (`.font-mono-num`)**:
  ```css
  .font-mono-num {
    font-variant-numeric: tabular-nums;
  }
  ```
  ต้องใช้ `.font-mono-num` กับตัวเลขทุกชนิด: รหัสบ้าน (`HH-0001`), รหัสลูกบ้าน (`RES-000001`), เลขที่หนังสือรับรอง, เลขบัตร 13 หลัก (ทั้งแบบ PDPA-masked และเลขเต็ม), อายุ, จำนวนคน, วันที่ พ.ศ., เวลา และยอดรวม
- **Slim Scrollbars**: กว้าง `8px`, พื้นหลัง `transparent`, thumb `#cbd5e1` (hover `#94a3b8`) `border-radius: 9999px`

---

## 4. Custom Frameless Desktop Chrome

1. **Zero-Flash Inline Splash (`index.html`)**:
   - `tauri.conf.json`: `"decorations": false, "visible": false, "center": true, "width": 1380, "height": 880, "minWidth": 1080, "minHeight": 720`.
   - `#app-splash`: `linear-gradient(135deg, #f8fafc 0%, #e2e8f0 100%)`, โลโก้ 64x64, ชื่อแอป, CSS spinner ring (`border-top-color: #1d4ed8`), เคารพ `@media (prefers-reduced-motion: reduce)`.
   - เรียก `getCurrentWindow().show()` ใน `App.tsx` เมื่อ mount (เฉพาะ Desktop Runtime).
2. **Custom Title Bar (`src/components/TitleBar.tsx`)**:
   - Desktop-only (`if (!isTauriRuntime()) return null`).
   - `h-10 bg-[#f1f5f9]/95 backdrop-blur-md border-b border-slate-200/90` พร้อม `data-tauri-drag-region` และ double-click maximize.
   - ด้านซ้าย: `<AppLogo size={20} />` + **The Village** + ชื่อหมู่บ้าน (truncate).
   - ด้านขวา: Active User Pill (dot สีน้ำเงินสำหรับ `super_admin`, สีเขียวสำหรับบทบาทอื่น) + ปุ่ม `F11` Fullscreen + ปุ่ม macOS-style traffic lights (`#febc2e`, `#28c840`, `#ff5f57`) แสดงไอคอนเมื่อ hover กลุ่มปุ่ม.
3. **Custom Recessed Bottom Status Bar (`src/components/SyncStatusBar.tsx`)**:
   - Desktop-only (`h-8 bg-[#f1f5f9] border-t border-slate-200/90`), แสดงทั้งบน **LoginPage** (`showSyncButton={false}`) และ **Main Shell**.
   - `role="status" aria-live="polite"`, แสดงสถานะ Offline/Syncing/Online/Error, ป้ายสถานี (`สถานี S1`), จำนวนค้างส่ง (`ค้างส่ง N รายการ`), ป้ายข้อขัดแย้งคลิกได้ (`พบข้อขัดแย้ง N รายการ`), เวลาซิงค์ล่าสุด และปุ่มซิงค์/ตั้งค่า.
4. **Navigation Shell**:
   - Desktop Sidebar `w-64 bg-[#f1f5f9]/75 border-r border-slate-200/90` พร้อมการ์ดข้อมูลหมู่บ้าน, ปุ่ม Dashboard และ Collapsible Groups (`grid-rows-[1fr]` / `grid-rows-[0fr]` + vertical guide rail).
   - Mobile Top Bar `h-14 bg-[#f1f5f9]` + Slide-over Drawer (`w-72 max-w-[85vw]`, ปิดด้วย `Esc`).

---

## 5. Mandatory UI Component Contracts

- **`<DataTable<T>>`**: ใช้กับตารางรายการ/ประวัติ/Master/Audit/Error/Backup/Report ทุกหน้า พร้อม `rowKey`, `sortValue`, `searchValue`, `filterSlot`, `<TableSkeleton>`, pagination และ right-aligned `.font-mono-num`.
- **`<Autocomplete>`**: Portal (`z-[70]`), flip-aware, capture-phase `Esc` (ไม่ปิด `<Modal>` แม่), `sublabel`/`keywords` — ใช้กับตัวเลือก Dynamic/Master Data ทุกจุด (`zones`, `households`, `residents`, `users`, `roles`); ใช้ `<select>` เฉพาะ Closed Enums 2–6 ตัวเลือกเท่านั้น.
- **`<Modal>`**: Portal (`z-50`), backdrop blur, `Enter`/`Ctrl+Enter`/`Esc`, บังคับ `!saving` guard ทุก form submit.
- **`<ThaiDateInput>`**: รับ/ส่ง ISO (`YYYY-MM-DD`), แสดงผล พ.ศ. (`DD ม.ค. 2569`), Portal popover `z-[9999]`, flip-aware, capture-phase `Esc` — ห้ามใช้ `<input type="date">`.
- **`swal` (`src/lib/swal.ts`)**: Custom SweetAlert2 `.village-swal-*` — ห้ามใช้ `window.alert`, `window.confirm`, `window.prompt`.
- **`<MasterDataReadinessBanner>`**: แสดงบน Dashboard เมื่อยังไม่มีข้อมูลคุ้ม (`zones`) หรือบ้านเลขที่ (`households`) และซ่อนอัตโนมัติเมื่อพร้อม.

---

## 6. Thai PDF, Canvas Rubber Stamp & Accessibility

- Lazy-load `pdfmake` + `thaiPdfFonts.ts` (Regular + Bold TTF) เฉพาะตอนเปิด Preview Modal.
- **Canvas Rubber Stamp**: วาดตราประทับรับรองบน `<canvas>` เป็น PNG data URL พร้อมแอนิเมชัน `.animate-rubber-stamp` (`prefers-reduced-motion` safe).
- **Preview Modal**: Debounced `200ms` iframe preview, `URL.revokeObjectURL` เมื่อปิด, คีย์ลัด `Ctrl+P` (เปิด/พิมพ์) และ `Ctrl+S` (บันทึกไฟล์).
- **Accessibility**: อัตราส่วนความคมชัดตามมาตรฐาน WCAG AA, ขนาดปุ่มบนมือถือไม่ต่ำกว่า `44px`, มี `aria-label` และข้อความภาษาไทยครบถ้วนทุกสถานะ.
