import type { ComponentType } from "react";
import {
  ArrowDownUp,
  ArrowRight,
  Banknote,
  BarChart3,
  BookOpen,
  Calculator,
  CheckCircle2,
  ClipboardList,
  Info,
  Landmark,
  Settings2,
  ShieldCheck,
  UserPlus,
  Users,
  Wallet,
} from "lucide-react";
import { FundBreadcrumbBar } from "../../components/fund/FundBreadcrumbBar";
import type { FundWorkspaceSection } from "./FundWorkspacePage";

interface FundUserGuidePageProps {
  onBack?: () => void;
  onNavigateSection?: (section: FundWorkspaceSection) => void;
  embedded?: boolean;
}

interface GuideStep {
  num: number;
  id: string;
  title: string;
  subtitle: string;
  who: string;
  Icon: ComponentType<{ className?: string }>;
  accentClass: string;
  badgeClass: string;
  actions: string[];
  note?: string;
  targetSection?: FundWorkspaceSection;
  targetLabel?: string;
}

const GUIDE_STEPS: GuideStep[] = [
  {
    num: 1,
    id: "step-1",
    title: "สร้างกองทุนและตั้งค่านโยบายเริ่มต้น",
    subtitle: "กำหนดโครงสร้างพื้นฐานของกองทุนก่อนเริ่มรับสมาชิกหรือทำรายการการเงิน",
    who: "ผู้ดูแลกองทุน (fund.manage)",
    Icon: Settings2,
    accentClass: "border-l-4 border-l-blue-700",
    badgeClass: "bg-blue-700 text-white",
    actions: [
      "จากหน้า “บริหารกองทุน” กดปุ่ม “สร้างกองทุนใหม่”",
      "กำหนดรหัสกองทุน (เช่น F01), ชื่อกองทุน และรายละเอียด/ข้อบังคับย่อ",
      "ตั้งค่ารอบปีบัญชี (เดือน/วันเริ่มต้น), ค่าธรรมเนียมแรกเข้า และนโยบายเงินสำรองสภาพคล่องขั้นต่ำ",
      "ตั้งเพดานถอนเงินที่ต้องส่งอนุมัติ Maker-Checker และเกณฑ์จัดชั้นหนี้ผิดนัดชำระ (NPL) เช่น 90 วัน",
      "ระบบจะสร้างบัญชีเงินสดเริ่มต้นให้อัตโนมัติ และนำกองทุนไปแสดงเป็นทางลัดใน Sidebar ทันที",
    ],
  },
  {
    num: 2,
    id: "step-2",
    title: "กำหนดสิทธิ์ผู้ใช้งานและขอบเขตรายกองทุน (RBAC)",
    subtitle: "แยกหน้าที่ผู้ทำรายการ (Maker) และผู้อนุมัติ (Checker) เพื่อความปลอดภัยทางการเงิน",
    who: "ผู้ดูแลระบบ / Super Admin",
    Icon: ShieldCheck,
    accentClass: "border-l-4 border-l-indigo-600",
    badgeClass: "bg-indigo-600 text-white",
    actions: [
      "ไปที่เมนู “ผู้ใช้และสิทธิ์” → เลือกแก้ไขบัญชีผู้ใช้ที่ต้องการ",
      "กำหนดบทบาทตามหน้าที่ เช่น เจ้าหน้าที่การเงิน (Maker), เหรัญญิก, คณะกรรมการ (Checker) หรือผู้ตรวจสอบ (ดูอย่างเดียว)",
      "เลือกรูปแบบการเข้าถึงกองทุน: “ทุกกองทุน (all)” หรือ “เลือกเฉพาะกองทุน (selected)” แล้วติ๊กกองทุนที่อนุญาต",
      "หลัก Maker-Checker: ผู้สร้างคำขอจะไม่สามารถกดอนุมัติรายการของตนเองได้ ต้องให้ผู้มีสิทธิ์อนุมัติอีกคนเป็นผู้อนุมัติ",
    ],
    note: "บัญชี Super Admin จะเข้าถึงและดูแลได้ทุกกองทุนเสมอ",
  },
  {
    num: 3,
    id: "step-3",
    title: "ตั้งค่าบัญชีเงินสด/ธนาคาร ทุนตั้งต้น และรอบบัญชี",
    subtitle: "เตรียมบัญชีเงินสด/บัญชีธนาคาร และบันทึกเงินทุนเริ่มต้นเข้าสู่ระบบบัญชีคู่",
    who: "ผู้ดูแลกองทุน / เหรัญญิก",
    Icon: Wallet,
    accentClass: "border-l-4 border-l-cyan-600",
    badgeClass: "bg-cyan-600 text-white",
    actions: [
      "เข้าสู่กองทุน → เลือกการ์ด “ทุนกองทุน เงินสด/ธนาคาร และรอบบัญชี”",
      "เพิ่มบัญชีธนาคารของกองทุน (หากมี) ควบคู่กับบัญชีเงินสดเริ่มต้น",
      "บันทึก “เพิ่มทุนตั้งต้น / เงินสมทบ” หรือ “รับเงินบริจาค” พร้อมกรอกจำนวนเงิน (ระบบคั่นจุลภาคหลักพันให้อัตโนมัติ)",
      "สร้าง/เปิดรอบบัญชีประจำปีให้ตรงกับรอบที่กำหนดไว้ เพื่อให้สามารถโพสต์รายการได้",
      "กรณีต้องการโอนเงินระหว่างเงินสดกับธนาคาร ใช้เมนูโอนย้ายเงิน ส่วนการลด/ถอนทุนจะส่งเข้าคิว Maker-Checker เสมอ",
    ],
    targetSection: "capital",
    targetLabel: "ไปที่ทุนกองทุน & รอบบัญชี",
  },
  {
    num: 4,
    id: "step-4",
    title: "รับสมัครสมาชิกกองทุน",
    subtitle: "ดึงข้อมูลลูกบ้านจากทะเบียนประชากรหลักของหมู่บ้านโดยไม่กรอกข้อมูลซ้ำซ้อน",
    who: "เจ้าหน้าที่สมาชิก / เจ้าหน้าที่การเงิน",
    Icon: UserPlus,
    accentClass: "border-l-4 border-l-blue-600",
    badgeClass: "bg-blue-600 text-white",
    actions: [
      "เข้าสู่กองทุน → เลือกการ์ด “สมาชิกกองทุน”",
      "กดรับสมัครสมาชิกใหม่ → ค้นหาชื่อลูกบ้านจากทะเบียนประชากร (1 ลูกบ้านสมัครได้ 1 รหัสสมาชิกต่อ 1 กองทุน)",
      "เลือกบัญชีรับเงินค่าธรรมเนียมแรกเข้า (หากกองทุนกำหนดไว้) และวันที่สมัคร ระบบจะลงบัญชีให้อัตโนมัติ",
      "ข้อมูลเลขบัตรประชาชนจะถูกปิดบังตาม PDPA การกดเปิดดูเต็มระบบจะตรวจสอบสิทธิ์และบันทึก Audit Log ทุกครั้ง",
      "เมื่อต้องการลาออก ระบบบังคับกฎ Clear-Before-Exit (ต้องไม่มีเงินฝากคงเหลือและไม่มีหนี้สินค้างชำระ)",
    ],
    targetSection: "members",
    targetLabel: "ไปที่สมาชิกกองทุน",
  },
  {
    num: 5,
    id: "step-5",
    title: "สร้างประเภทบัญชีเงินฝากและเปิดบัญชีให้สมาชิก",
    subtitle: "กำหนดเงื่อนไขบัญชีออมทรัพย์/สัจจะ และอัตราดอกเบี้ยตามวันที่มีผลบังคับใช้",
    who: "ผู้ดูแลกองทุน / เจ้าหน้าที่การเงิน",
    Icon: Landmark,
    accentClass: "border-l-4 border-l-emerald-600",
    badgeClass: "bg-emerald-600 text-white",
    actions: [
      "เข้าสู่กองทุน → เลือกการ์ด “เงินฝากและดอกเบี้ย”",
      "แท็บประเภทบัญชี: สร้างประเภทบัญชี เช่น ออมทรัพย์ทั่วไป หรือออมทรัพย์สัจจะ กำหนดยอดเปิดขั้นต่ำ ยอดคงเหลือขั้นต่ำ ฐานวันคำนวณ (Actual/365 หรือ Actual/Actual) และภาษีหัก ณ ที่จ่าย",
      "หากมีการปรับอัตราดอกเบี้ยในอนาคต ให้เพิ่มอัตราใหม่พร้อมระบุวันที่มีผล ระบบจะเก็บประวัติย้อนหลังเพื่อความแม่นยำ",
      "แท็บบัญชีสมาชิก: กดเปิดบัญชีใหม่ เลือกสมาชิก ประเภทบัญชี และกรอกยอดฝากเปิดบัญชี (ถ้ามี)",
    ],
    targetSection: "deposits",
    targetLabel: "ไปที่เงินฝากและดอกเบี้ย",
  },
  {
    num: 6,
    id: "step-6",
    title: "ฝากเงิน / ถอนเงินประจำวัน (เคาน์เตอร์ด่วน)",
    subtitle: "ใช้การ์ดแรกของกองทุนเพื่อทำรายการฝาก-ถอนได้อย่างรวดเร็วโดยไม่ต้องเลื่อนตาราง",
    who: "เจ้าหน้าที่การเงิน / เหรัญญิก (fund.deposits.transact)",
    Icon: ArrowDownUp,
    accentClass: "border-l-4 border-l-emerald-500",
    badgeClass: "bg-emerald-500 text-white",
    actions: [
      "เข้าสู่กองทุน → เลือกการ์ดแรก “ฝาก / ถอนเงินด่วน”",
      "ค้นหาสมาชิกด้วยชื่อ, รหัสสมาชิก หรือเลขบัญชี แล้วคลิกเลือกบัญชีเงินฝากที่ต้องการ",
      "สลับโหมด “ฝากเงิน” หรือ “ถอนเงิน” กรอกจำนวนเงิน หรือกดปุ่มลัด +100 / +500 / +1,000 / +5,000",
      "ตรวจสอบ Preview ยอดคงเหลือหลังทำรายการ (และดูแถบแจ้งเตือนหากยอดถอนเกินเพดาน Maker-Checker)",
      "กดยืนยัน → ตรวจกล่องสรุปข้อมูล → หลังบันทึกสำเร็จรายการจะขึ้นในแผงด้านข้างและล้างช่องจำนวนเงินพร้อมรับรายถัดไปทันที",
    ],
    note: "สำหรับการปิดบัญชีเงินฝาก ให้ทำผ่านการ์ด “เงินฝากและดอกเบี้ย” โดยระบบจะส่งเข้าคิวอนุมัติ Maker-Checker เสมอ",
    targetSection: "quick_deposit",
    targetLabel: "ไปที่ฝาก / ถอนเงินด่วน",
  },
  {
    num: 7,
    id: "step-7",
    title: "คำนวณและจ่ายดอกเบี้ยเงินฝาก",
    subtitle: "คำนวณดอกเบี้ยแบบ Daily Balance ที่ตรวจสอบย้อนหลังได้ทุกวัน",
    who: "เจ้าหน้าที่การเงิน (Maker) + ผู้อนุมัติ (Checker)",
    Icon: Calculator,
    accentClass: "border-l-4 border-l-teal-600",
    badgeClass: "bg-teal-600 text-white",
    actions: [
      "เข้าสู่การ์ด “เงินฝากและดอกเบี้ย” → กดปุ่มคำนวณดอกเบี้ยเงินฝาก",
      "เลือกประเภทบัญชี และช่วงวันที่ (เริ่ม–สิ้นสุด) → กด “ดูตัวอย่างคำนวณ (Preview)” เพื่อตรวจสอบยอดรวมดอกเบี้ยและภาษีหัก ณ ที่จ่าย",
      "เมื่อตรวจสอบถูกต้อง กดส่งคำขอจ่ายดอกเบี้ยเข้าคิว Maker-Checker",
      "ให้ผู้อนุมัติอีกคนเข้าไปที่การ์ด “คิวอนุมัติ Maker-Checker” → ตรวจสอบและกดอนุมัติเพื่อลงยอดเข้าบัญชีสมาชิกพร้อมบันทึกบัญชีคู่",
    ],
    targetSection: "approvals",
    targetLabel: "ไปที่คิวอนุมัติ Maker-Checker",
  },
  {
    num: 8,
    id: "step-8",
    title: "ตั้งค่าผลิตภัณฑ์สินเชื่อ และปล่อยกู้ 4 เหตุการณ์",
    subtitle: "แยกขั้นตอนการพิจารณาสินเชื่อและการจ่ายเงินจริงอย่างชัดเจนเพื่อความโปร่งใส",
    who: "เจ้าหน้าที่สินเชื่อ / คณะกรรมการ / เหรัญญิก",
    Icon: ClipboardList,
    accentClass: "border-l-4 border-l-indigo-500",
    badgeClass: "bg-indigo-500 text-white",
    actions: [
      "สร้างผลิตภัณฑ์สินเชื่อ: กำหนดวิธีคำนวณ (ลดต้นลดดอก PMT / เงินต้นเท่ากัน / Flat Rate), อัตราดอกเบี้ย, วงเงิน, ผู้ค้ำประกัน และค่าปรับ",
      "เหตุการณ์ที่ 1 (ยื่นคำขอกู้): บันทึกคำขอและผู้ค้ำประกัน ระบบตรวจคุณสมบัติสมาชิกให้อัตโนมัติ (ยังไม่เกิดผลทางการเงิน)",
      "เหตุการณ์ที่ 2 (พิจารณาอนุมัติ): คณะกรรมการกดอนุมัติเต็มจำนวน, อนุมัติบางส่วน หรือปฏิเสธพร้อมระบุเหตุผล",
      "เหตุการณ์ที่ 3 (สร้างและลงนามสัญญา): สร้างเลขสัญญากู้และตารางงวดชำระ แล้วกดยืนยันการลงนามสัญญา",
      "เหตุการณ์ที่ 4 (เบิกจ่ายเงินกู้): เลือกช่องทางจ่าย (เงินสด / โอนธนาคาร / โอนเข้าบัญชีเงินฝาก) ระบบจะลงบัญชีลูกหนี้เงินกู้ทันที",
    ],
    note: "คำเตือนทางกฎหมาย: หากกำหนดอัตราดอกเบี้ยเกิน 15.00% ต่อปี ระบบจะแสดงคำเตือนตาม ป.พ.พ. มาตรา 654",
    targetSection: "loans",
    targetLabel: "ไปที่สินเชื่อและรับชำระ",
  },
  {
    num: 9,
    id: "step-9",
    title: "รับชำระเงินกู้และปิดยอดก่อนกำหนด (เคาน์เตอร์ด่วน)",
    subtitle: "ตัดยอดตามลำดับมาตรฐานการเงิน พร้อมรองรับครบ 3 ช่องทาง",
    who: "เจ้าหน้าที่การเงิน / เหรัญญิก (fund.loans.repay)",
    Icon: Banknote,
    accentClass: "border-l-4 border-l-blue-500",
    badgeClass: "bg-blue-500 text-white",
    actions: [
      "เข้าสู่กองทุน → เลือกการ์ดที่ 2 “รับชำระเงินกู้ด่วน”",
      "ค้นหาสมาชิกด้วยชื่อ, รหัสสมาชิก หรือเลขสัญญากู้ → เลือกสัญญาที่เปิดอยู่",
      "ดูตารางงวดถัดไปด้านขวา แล้วใช้ปุ่มลัด “กรอกเต็มงวด” หรือ “คำนวณปิดยอดก่อนกำหนด” ตามต้องการ",
      "เลือกช่องทางรับชำระ: เงินสด / โอนธนาคารกองทุน / หักจากบัญชีเงินฝากสมาชิก (ในกองทุนเดียวกัน)",
      "ระบบตัดยอดตามลำดับ: 1. ค่าปรับ → 2. ดอกเบี้ย → 3. เงินต้น (ยอดเกินจะพักไว้เป็น Advance Installment ตัดงวดถัดไป)",
      "หากคีย์ผิดห้ามแก้ไขรายการเก่าโดยตรง ให้ส่งคำขอกลับรายการ (LIFO Reversal) เพื่ออนุมัติผ่าน Maker-Checker",
    ],
    targetSection: "quick_repay",
    targetLabel: "ไปที่รับชำระเงินกู้ด่วน",
  },
  {
    num: 10,
    id: "step-10",
    title: "ตรวจสอบรายงาน งบทดลอง กระทบยอด และปิดรอบบัญชี",
    subtitle: "ยืนยันความถูกต้องของบัญชีคู่และส่งออกเอกสารสรุปให้คณะกรรมการ",
    who: "เหรัญญิก / ผู้ตรวจสอบ / คณะกรรมการ",
    Icon: BarChart3,
    accentClass: "border-l-4 border-l-slate-700",
    badgeClass: "bg-slate-700 text-white",
    actions: [
      "เข้าสู่การ์ด “รายงาน งบทดลอง และกระทบยอด”",
      "ตรวจภาพรวมการเงินและลูกหนี้ค้างชำระตามช่วงอายุหนี้ (Aging Buckets: ปกติ, 1–30, 31–60, 61–90, เกิน 90 วัน/NPL)",
      "แท็บงบทดลอง: ตรวจสอบให้แน่ใจว่ายอดรวม เดบิต (Dr) = เครดิต (Cr) สมดุลกันเสมอ",
      "แท็บค่าใช้จ่ายดำเนินงาน: บันทึกค่าใช้จ่ายทั่วไปของกองทุน เช่น ค่าเอกสาร ค่าประชุม",
      "แท็บกระทบยอด: ตรวจนับเงินสด/ยอดบัญชีธนาคารจริงเทียบกับยอดในระบบ (หากมีผลต่างต้องระบุหมายเหตุทุกครั้ง)",
      "ส่งออกรายงานเป็นไฟล์ Excel (.xlsx) เพื่อเก็บหลักฐานหรือเสนอที่ประชุมคณะกรรมการ",
    ],
    targetSection: "reports",
    targetLabel: "ไปที่รายงาน & กระทบยอด",
  },
];

export function FundUserGuidePage({
  onBack,
  onNavigateSection,
  embedded = false,
}: FundUserGuidePageProps) {
  function scrollToStep(id: string) {
    const el = document.getElementById(id);
    if (el) {
      el.scrollIntoView({ behavior: "smooth", block: "start" });
    }
  }

  return (
    <div className={embedded ? "space-y-5" : "mx-auto max-w-5xl space-y-5"}>
      {!embedded && onBack && (
        <FundBreadcrumbBar
          items={[{ label: "บริหารกองทุน", onClick: onBack }, { label: "คู่มือการใช้งาน" }]}
          onBack={onBack}
          backLabel="กลับไปบริหารกองทุน"
        />
      )}

      {/* Header */}
      <div className="rounded-2xl border border-slate-200/90 bg-white p-6 shadow-xs">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div className="flex items-start gap-3.5">
            <div className="flex h-12 w-12 shrink-0 items-center justify-center rounded-2xl bg-blue-50 text-blue-700 ring-1 ring-blue-200/70">
              <BookOpen className="h-6 w-6" />
            </div>
            <div>
              <h1 className="text-xl font-bold text-slate-900">
                คู่มือการใช้งานระบบกองทุนชุมชน (Step-by-Step)
              </h1>
              <p className="mt-1 text-sm text-slate-600">
                ขั้นตอนการตั้งค่าและใช้งานตั้งแต่เริ่มต้นจนปิดรอบบัญชี รวมไว้ในหน้าเดียว เรียงตามลำดับที่ต้องทำจริง
              </p>
            </div>
          </div>
        </div>

        {/* Quick Jump Pills */}
        <div className="mt-5 border-t border-slate-100 pt-4">
          <div className="mb-2 text-[11px] font-bold tracking-wide text-slate-500">
            ข้ามไปยังขั้นตอน (คลิกเพื่อเลื่อน)
          </div>
          <div className="flex flex-wrap gap-2">
            {GUIDE_STEPS.map((s) => (
              <button
                key={s.id}
                type="button"
                onClick={() => scrollToStep(s.id)}
                className="font-mono-num inline-flex items-center gap-1.5 rounded-xl border border-slate-200 bg-slate-50 px-2.5 py-1 text-xs font-semibold text-slate-700 transition hover:border-blue-300 hover:bg-blue-50 hover:text-blue-800"
              >
                <span className="text-blue-700">{s.num}.</span>
                <span className="font-sans max-w-[180px] truncate">{s.title}</span>
              </button>
            ))}
          </div>
        </div>
      </div>

      {/* All Steps on a Single Page */}
      <div className="space-y-4">
        {GUIDE_STEPS.map((step) => {
          const Icon = step.Icon;
          return (
            <section
              key={step.id}
              id={step.id}
              className={`scroll-mt-4 rounded-2xl border border-slate-200/90 bg-white p-5 shadow-xs ${step.accentClass}`}
            >
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div className="flex items-start gap-3">
                  <div
                    className={`font-mono-num flex h-9 w-9 shrink-0 items-center justify-center rounded-xl text-sm font-bold shadow-xs ${step.badgeClass}`}
                  >
                    {step.num}
                  </div>
                  <div>
                    <div className="flex flex-wrap items-center gap-2">
                      <Icon className="h-4 w-4 text-slate-500" />
                      <h2 className="text-base font-bold text-slate-900">{step.title}</h2>
                    </div>
                    <p className="mt-0.5 text-xs text-slate-600">{step.subtitle}</p>
                    <div className="mt-1.5 inline-flex items-center gap-1 rounded-full bg-slate-100 px-2.5 py-0.5 text-[11px] font-medium text-slate-700">
                      <Users className="h-3 w-3 text-slate-500" />
                      <span>ผู้รับผิดชอบ: {step.who}</span>
                    </div>
                  </div>
                </div>

                {step.targetSection && onNavigateSection && (
                  <button
                    type="button"
                    onClick={() => onNavigateSection(step.targetSection!)}
                    className="inline-flex items-center gap-1.5 rounded-xl border border-blue-200 bg-blue-50 px-3 py-1.5 text-xs font-semibold text-blue-700 transition hover:bg-blue-700 hover:text-white"
                  >
                    <span>{step.targetLabel ?? "ไปยังหน้านี้"}</span>
                    <ArrowRight className="h-3.5 w-3.5" />
                  </button>
                )}
              </div>

              <ul className="mt-4 space-y-2 border-t border-slate-100 pt-3.5 text-sm text-slate-700">
                {step.actions.map((action, idx) => (
                  <li key={idx} className="flex items-start gap-2.5">
                    <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-emerald-600" />
                    <span>{action}</span>
                  </li>
                ))}
              </ul>

              {step.note && (
                <div className="mt-3.5 flex items-start gap-2 rounded-xl border border-amber-200 bg-amber-50/80 px-3.5 py-2.5 text-xs text-amber-900">
                  <Info className="mt-0.5 h-4 w-4 shrink-0 text-amber-600" />
                  <span>{step.note}</span>
                </div>
              )}
            </section>
          );
        })}
      </div>

      {/* Maker-Checker & Best Practices Footer */}
      <div className="rounded-2xl border border-slate-200/90 bg-white p-5 shadow-xs">
        <h2 className="text-sm font-bold text-slate-900">
          สรุปหลักการควบคุมภายใน (Maker-Checker) ที่ระบบบังคับใช้อัตโนมัติ
        </h2>
        <div className="mt-3 overflow-x-auto">
          <table className="w-full text-xs">
            <thead>
              <tr className="border-b border-slate-200 text-slate-500">
                <th className="py-2 text-left font-semibold">รายการที่ต้องควบคุม</th>
                <th className="py-2 text-left font-semibold">ผู้สร้างคำขอ (Maker)</th>
                <th className="py-2 text-left font-semibold">ผู้อนุมัติ (Checker)</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 text-slate-700">
              <tr>
                <td className="py-2 font-medium">ลด / ถอนทุนกองทุน</td>
                <td className="py-2">ผู้ดูแลกองทุน / เหรัญญิก</td>
                <td className="py-2">ผู้อนุมัติอีกคนที่มีสิทธิ์อนุมัติ</td>
              </tr>
              <tr>
                <td className="py-2 font-medium">ถอนเงินฝากเกินเพดาน หรือปิดบัญชีเงินฝาก</td>
                <td className="py-2">เจ้าหน้าที่การเงิน / เหรัญญิก</td>
                <td className="py-2">ผู้อนุมัติอีกคนที่มีสิทธิ์อนุมัติ</td>
              </tr>
              <tr>
                <td className="py-2 font-medium">คำนวณและโพสต์ดอกเบี้ยเงินฝากประจำงวด</td>
                <td className="py-2">เจ้าหน้าที่การเงิน / เหรัญญิก</td>
                <td className="py-2">ผู้อนุมัติอีกคนที่มีสิทธิ์อนุมัติ</td>
              </tr>
              <tr>
                <td className="py-2 font-medium">อนุมัติคำขอกู้ (เต็มจำนวน / บางส่วน / ปฏิเสธ)</td>
                <td className="py-2">เจ้าหน้าที่สินเชื่อ (ยื่นคำขอ)</td>
                <td className="py-2">คณะกรรมการเงินกู้</td>
              </tr>
              <tr>
                <td className="py-2 font-medium">กลับรายการรับชำระเงินกู้ (LIFO Reversal)</td>
                <td className="py-2">เจ้าหน้าที่การเงิน / เหรัญญิก</td>
                <td className="py-2">ผู้อนุมัติอีกคนที่มีสิทธิ์อนุมัติ</td>
              </tr>
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}

export default FundUserGuidePage;
