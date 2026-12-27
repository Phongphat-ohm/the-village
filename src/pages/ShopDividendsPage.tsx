import { useCallback, useEffect, useState } from "react";
import { CheckCircle2, FileSpreadsheet, FileText, Plus, WalletCards } from "lucide-react";
import type { ShopDividendPeriodDto, ShopDividendPayoutDto, ShopSettings } from "../types/shop";
import { shopApi } from "../lib/shopApi";
import { getShopCache } from "../lib/shopCache";
import { formatBaht } from "../lib/pdfShopReceipt";
import { generateShopDividendPdfBytes } from "../lib/pdfShopDividend";
import { exportShopDividendExcel } from "../lib/exportShopExcel";
import { formatThaiDate } from "../lib/format";
import { swal } from "../lib/swal";
import { PdfDocumentModal } from "../components/certificates/PdfDocumentModal";
import { DataTable } from "../components/DataTable";
import { Modal } from "../components/Modal";
import { ShopModalFooter } from "../components/shop/ShopModalFooter";
import { ThaiDateInput } from "../components/ThaiDateInput";

export default function ShopDividendsPage() {
  const [periods, setPeriods] = useState<ShopDividendPeriodDto[]>(
    () => getShopCache<ShopDividendPeriodDto[]>("dividend_periods") ?? []
  );
  const [selectedId, setSelectedId] = useState<number | null>(
    () => getShopCache<ShopDividendPeriodDto[]>("dividend_periods")?.[0]?.id ?? null
  );
  const [settings, setSettings] = useState<ShopSettings | null>(
    () => getShopCache<ShopSettings>("settings")
  );
  const [loading, setLoading] = useState(
    () => getShopCache<ShopDividendPeriodDto[]>("dividend_periods") === null
  );
  const [saving, setSaving] = useState(false);
  const [modalOpen, setModalOpen] = useState(false);
  const [pdfOpen, setPdfOpen] = useState(false);

  const curYear = new Date().getFullYear();
  const [form, setForm] = useState({
    fiscal_year_be: String(curYear + 543),
    start_date: `${curYear}-01-01`,
    end_date: `${curYear}-12-31`,
    share_dividend_rate_pct: "5",
    patronage_refund_rate_pct: "3",
    note: "",
  });

  const load = useCallback(async () => {
    if (getShopCache<ShopDividendPeriodDto[]>("dividend_periods") === null) setLoading(true);
    try {
      const [p, s] = await Promise.all([shopApi.listDividendPeriods(), shopApi.getSettings()]);
      setPeriods(p);
      setSettings(s);
      if (p.length > 0) setSelectedId((prev) => prev ?? p[0].id);
    } catch (e) {
      swal.alertError("เกิดข้อผิดพลาด", String(e));
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    load();
  }, [load]);

  const selected = periods.find((p) => p.id === selectedId) ?? periods[0] ?? null;

  const handleCalculate = async () => {
    setSaving(true);
    try {
      const res = await shopApi.createOrRecalculateDividend({
        fiscal_year_be: Number(form.fiscal_year_be),
        start_date: form.start_date,
        end_date: form.end_date,
        share_dividend_rate_pct: Number(form.share_dividend_rate_pct) || 0,
        patronage_refund_rate_pct: Number(form.patronage_refund_rate_pct) || 0,
        note: form.note,
      });
      setSelectedId(res.id);
      setModalOpen(false);
      swal.toastSuccess(`คำนวณปันผลปี พ.ศ. ${res.fiscal_year_be} เรียบร้อยแล้ว`);
      await load();
    } catch (e) {
      swal.alertError("เกิดข้อผิดพลาด", String(e));
    } finally {
      setSaving(false);
    }
  };

  const handleApprove = async () => {
    if (!selected) return;
    const ok = await swal.confirm({ title: `อนุมัติรอบปันผล ${selected.period_code}?`, text: "หลังอนุมัติแล้วจะไม่สามารถคำนวณใหม่ได้ และสามารถเริ่มจ่ายเงินให้สมาชิกได้" });
    if (!ok) return;
    try {
      await shopApi.approveDividendPeriod(selected.id);
      swal.toastSuccess("อนุมัติรอบปันผลเรียบร้อยแล้ว");
      await load();
    } catch (e) {
      swal.alertError("เกิดข้อผิดพลาด", String(e));
    }
  };

  const handlePay = async (row: ShopDividendPayoutDto) => {
    const ok = await swal.confirm({ title: `บันทึกจ่ายเงินปันผล ${formatBaht(row.total_payout)} บาท?`, text: `ให้แก่ ${row.member_name_snapshot}` });
    if (!ok) return;
    try {
      await shopApi.payDividendPayout(row.id, "cash");
      swal.toastSuccess("บันทึกจ่ายเงินปันผลเรียบร้อยแล้ว");
      await load();
    } catch (e) {
      swal.alertError("เกิดข้อผิดพลาด", String(e));
    }
  };

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-xl font-bold text-slate-900 flex items-center gap-2">
            <WalletCards className="h-5 w-5 text-blue-700" />
            ระบบปันผลตามหุ้นและเฉลี่ยคืนตามยอดซื้อ
          </h1>
          <p className="text-sm text-slate-500">คำนวณรายปีบัญชี สถานะ ร่าง → อนุมัติ → จ่ายรายคน พร้อมพิมพ์ทะเบียนเซ็นรับเงิน A4</p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {selected && settings && (
            <button
              type="button"
              onClick={() => setPdfOpen(true)}
              className="inline-flex items-center gap-1.5 rounded-lg border border-red-200 bg-red-50 px-3.5 py-2 text-sm font-semibold text-red-700 hover:bg-red-100"
            >
              <FileText className="h-4 w-4" />
              พิมพ์ทะเบียนเซ็นรับ (PDF)
            </button>
          )}
          {selected && (
            <button
              type="button"
              onClick={() =>
                exportShopDividendExcel(selected).catch((e) =>
                  swal.alertError("ส่งออก Excel ไม่สำเร็จ", String(e))
                )
              }
              className="inline-flex items-center gap-1.5 rounded-lg border border-emerald-200 bg-emerald-50 px-3.5 py-2 text-sm font-semibold text-emerald-800 hover:bg-emerald-100"
            >
              <FileSpreadsheet className="h-4 w-4" />
              ส่งออก Excel
            </button>
          )}
          <button
            type="button"
            onClick={() => setModalOpen(true)}
            className="inline-flex items-center gap-2 rounded-lg bg-blue-700 px-4 py-2 text-sm font-medium text-white hover:bg-blue-800"
          >
            <Plus className="h-4 w-4" /> สร้าง / คำนวณรอบปันผล
          </button>
        </div>
      </div>

      {periods.length > 0 && (
        <div className="flex flex-wrap gap-2">
          {periods.map((p) => (
            <button
              key={p.id}
              type="button"
              onClick={() => setSelectedId(p.id)}
              className={`rounded-lg border px-3 py-1.5 text-sm font-mono-num font-medium ${selected?.id === p.id ? "border-blue-700 bg-blue-50 text-blue-700" : "border-slate-200 bg-white text-slate-600"}`}
            >
              {p.period_code} ({p.status === "draft" ? "ร่าง" : p.status === "approved" ? "อนุมัติแล้ว" : "จ่ายครบแล้ว"})
            </button>
          ))}
        </div>
      )}

      {selected && (
        <>
          <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
            <div className="rounded-xl border border-slate-200 bg-white p-4">
              <div className="text-xs text-slate-500">ทุนเรือนหุ้นรวม</div>
              <div className="mt-1 text-xl font-bold font-mono-num text-slate-900">{formatBaht(selected.total_share_capital)}</div>
            </div>
            <div className="rounded-xl border border-slate-200 bg-white p-4">
              <div className="text-xs text-slate-500">ยอดซื้อสุทธิที่เข้าเกณฑ์</div>
              <div className="mt-1 text-xl font-bold font-mono-num text-blue-700">{formatBaht(selected.total_eligible_purchases)}</div>
            </div>
            <div className="rounded-xl border border-slate-200 bg-white p-4">
              <div className="text-xs text-slate-500">ปันผลหุ้น ({selected.share_dividend_rate_pct}%) + เฉลี่ยคืน ({selected.patronage_refund_rate_pct}%)</div>
              <div className="mt-1 text-xl font-bold font-mono-num text-emerald-700">{formatBaht(selected.grand_total_payout)}</div>
            </div>
            <div className="rounded-xl border border-slate-200 bg-white p-4 flex flex-col justify-between gap-2">
              <div className="text-xs text-slate-500">{formatThaiDate(selected.start_date)} – {formatThaiDate(selected.end_date)}</div>
              <div className="flex flex-wrap gap-1.5">
                {selected.status === "draft" && (
                  <button type="button" onClick={handleApprove} className="inline-flex items-center gap-1 rounded-lg bg-emerald-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-emerald-700">
                    <CheckCircle2 className="h-3.5 w-3.5" /> อนุมัติงวดปันผล
                  </button>
                )}
                {selected.status === "approved" && (
                  <span className="inline-flex items-center rounded-lg bg-blue-50 px-2.5 py-1 text-xs font-semibold text-blue-700">
                    อนุมัติแล้ว • พร้อมจ่ายรายคน
                  </span>
                )}
                {selected.status === "completed" && (
                  <span className="inline-flex items-center rounded-lg bg-emerald-50 px-2.5 py-1 text-xs font-semibold text-emerald-700">
                    จ่ายครบทุกคนแล้ว
                  </span>
                )}
              </div>
            </div>
          </div>

          <DataTable<ShopDividendPayoutDto>
            data={selected.payouts}
            loading={loading}
            rowKey={(r) => String(r.id)}
            emptyText="ไม่มีสมาชิกในรอบปันผลนี้"
            columns={[
              { key: "code", header: "รหัส", searchValue: (r) => `${r.member_code_snapshot} ${r.member_name_snapshot}`, render: (r) => <span className="font-mono-num font-semibold text-blue-700">{r.member_code_snapshot}</span> },
              { key: "name", header: "ชื่อ-นามสกุล", render: (r) => r.member_name_snapshot },
              { key: "share", header: "ทุนเรือนหุ้น", render: (r) => <span className="font-mono-num">{formatBaht(r.share_capital_snapshot)}</span> },
              { key: "buy", header: "ยอดซื้อสุทธิ", render: (r) => <span className="font-mono-num">{formatBaht(r.eligible_purchase_amount)}</span> },
              { key: "sdiv", header: "ปันผลหุ้น", render: (r) => <span className="font-mono-num">{formatBaht(r.share_dividend_amount)}</span> },
              { key: "pat", header: "เฉลี่ยคืน", render: (r) => <span className="font-mono-num">{formatBaht(r.patronage_refund_amount)}</span> },
              { key: "tot", header: "รวมรับสุทธิ", render: (r) => <span className="font-mono-num font-bold text-emerald-700">{formatBaht(r.total_payout)}</span> },
              { key: "status", header: "การจ่าย", render: (r) => (
                r.status === "paid" ? (
                  <span className="rounded-full bg-emerald-50 px-2 py-0.5 text-xs font-medium text-emerald-700">จ่ายแล้ว</span>
                ) : selected.status === "approved" ? (
                  <button type="button" onClick={() => handlePay(r)} className="rounded bg-blue-700 px-2.5 py-1 text-xs text-white hover:bg-blue-800">บันทึกจ่าย</button>
                ) : (
                  <span className="text-xs text-slate-400">รออนุมัติ</span>
                )
              )},
            ]}
          />
        </>
      )}

      <Modal open={modalOpen} title="สร้าง / คำนวณรอบปันผลประจำปี" onClose={() => setModalOpen(false)} onSubmit={handleCalculate} footer={<ShopModalFooter onClose={() => setModalOpen(false)} onSubmit={handleCalculate} saving={saving} submitLabel="คำนวณปันผล" />}>
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          <div className="sm:col-span-2">
            <label className="text-xs font-medium text-slate-700">ปีบัญชี (พ.ศ.)</label>
            <input type="number" value={form.fiscal_year_be} onChange={(e) => setForm({ ...form, fiscal_year_be: e.target.value })} className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm font-mono-num" />
          </div>
          <div>
            <label className="text-xs font-medium text-slate-700">ตั้งแต่วันที่</label>
            <ThaiDateInput value={form.start_date} onChange={(v) => setForm({ ...form, start_date: v })} />
          </div>
          <div>
            <label className="text-xs font-medium text-slate-700">ถึงวันที่</label>
            <ThaiDateInput value={form.end_date} onChange={(v) => setForm({ ...form, end_date: v })} />
          </div>
          <div>
            <label className="text-xs font-medium text-slate-700">อัตราปันผลตามหุ้น (%)</label>
            <input type="number" step="0.1" min="0" max="100" value={form.share_dividend_rate_pct} onChange={(e) => setForm({ ...form, share_dividend_rate_pct: e.target.value })} className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm font-mono-num" />
          </div>
          <div>
            <label className="text-xs font-medium text-slate-700">อัตราเฉลี่ยคืนตามยอดซื้อ (%)</label>
            <input type="number" step="0.1" min="0" max="100" value={form.patronage_refund_rate_pct} onChange={(e) => setForm({ ...form, patronage_refund_rate_pct: e.target.value })} className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm font-mono-num" />
          </div>
        </div>
      </Modal>
      {selected && settings && (
        <PdfDocumentModal
          open={pdfOpen}
          title={`ทะเบียนจ่ายเงินปันผลและเฉลี่ยคืน ปี พ.ศ. ${selected.fiscal_year_be}`}
          subtitle={`${settings.shop_name} • ${selected.payouts.length} ราย • รวม ${formatBaht(selected.grand_total_payout)} บาท`}
          filename={`shop_dividend_${selected.fiscal_year_be}.pdf`}
          generateBytes={() => generateShopDividendPdfBytes(selected, settings)}
          onClose={() => setPdfOpen(false)}
        />
      )}
    </div>
  );
}
