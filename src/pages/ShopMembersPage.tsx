import { useCallback, useEffect, useState } from "react";
import { Plus, Coins, CreditCard, Edit3, Users } from "lucide-react";
import type { ShopMemberDto, ShopSettings } from "../types/shop";
import { shopApi } from "../lib/shopApi";
import { formatBaht } from "../lib/pdfShopReceipt";
import { formatThaiDate } from "../lib/format";
import { swal } from "../lib/swal";
import { DataTable } from "../components/DataTable";
import { Modal } from "../components/Modal";
import { ShopModalFooter } from "../components/shop/ShopModalFooter";

export default function ShopMembersPage() {
  const [members, setMembers] = useState<ShopMemberDto[]>([]);
  const [settings, setSettings] = useState<ShopSettings | null>(null);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);

  const [memberModalOpen, setMemberModalOpen] = useState(false);
  const [editing, setEditing] = useState<ShopMemberDto | null>(null);
  const [form, setForm] = useState({
    full_name: "",
    phone: "",
    address_note: "",
    registration_fee_paid: "0",
    initial_share_units: "1",
    credit_limit: "0",
    status: "active" as "active" | "inactive" | "resigned",
    note: "",
  });

  const [shareModal, setShareModal] = useState<ShopMemberDto | null>(null);
  const [shareForm, setShareForm] = useState({ tx_type: "buy" as "buy" | "withdraw", units: "1", note: "" });

  const [creditModal, setCreditModal] = useState<ShopMemberDto | null>(null);
  const [creditForm, setCreditForm] = useState({
    amount: "",
    payment_method: "cash" as "cash" | "transfer",
    transfer_ref: "",
    note: "",
  });

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const [m, s] = await Promise.all([shopApi.listMembers(), shopApi.getSettings()]);
      setMembers(m);
      setSettings(s);
    } catch (e) {
      swal.alertError("เกิดข้อผิดพลาด", String(e));
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    load();
  }, [load]);

  const openCreate = () => {
    setEditing(null);
    setForm({
      full_name: "",
      phone: "",
      address_note: "",
      registration_fee_paid: String(settings?.registration_fee ?? 0),
      initial_share_units: "1",
      credit_limit: String(settings?.default_credit_limit ?? 0),
      status: "active",
      note: "",
    });
    setMemberModalOpen(true);
  };

  const openEdit = (m: ShopMemberDto) => {
    setEditing(m);
    setForm({
      full_name: m.full_name,
      phone: m.phone,
      address_note: m.address_note,
      registration_fee_paid: String(m.registration_fee_paid),
      initial_share_units: String(m.share_units),
      credit_limit: String(m.credit_limit),
      status: m.status,
      note: m.note,
    });
    setMemberModalOpen(true);
  };

  const handleSaveMember = async () => {
    if (!form.full_name.trim()) return swal.alertError("ข้อมูลไม่ครบ", "กรุณาระบุชื่อ-นามสกุลสมาชิก");
    setSaving(true);
    try {
      if (editing) {
        await shopApi.updateMember({
          id: editing.id,
          full_name: form.full_name,
          phone: form.phone,
          address_note: form.address_note,
          credit_limit: Number(form.credit_limit) || 0,
          status: form.status,
          note: form.note,
        });
        swal.toastSuccess("แก้ไขข้อมูลสมาชิกเรียบร้อยแล้ว");
      } else {
        await shopApi.createMember({
          resident_id: null,
          full_name: form.full_name,
          phone: form.phone,
          address_note: form.address_note,
          registration_fee_paid: Number(form.registration_fee_paid) || 0,
          initial_share_units: Number(form.initial_share_units) || 0,
          credit_limit: Number(form.credit_limit) || 0,
          note: form.note,
        });
        swal.toastSuccess("สมัครสมาชิกร้านค้าเรียบร้อยแล้ว");
      }
      setMemberModalOpen(false);
      await load();
    } catch (e) {
      swal.alertError("เกิดข้อผิดพลาด", String(e));
    } finally {
      setSaving(false);
    }
  };

  const handleShareSubmit = async () => {
    if (!shareModal) return;
    setSaving(true);
    try {
      await shopApi.recordShareTx({
        member_id: shareModal.id,
        tx_type: shareForm.tx_type,
        units: Number(shareForm.units) || 0,
        note: shareForm.note,
      });
      swal.toastSuccess("บันทึกรายการหุ้นเรียบร้อยแล้ว");
      setShareModal(null);
      await load();
    } catch (e) {
      swal.alertError("เกิดข้อผิดพลาด", String(e));
    } finally {
      setSaving(false);
    }
  };

  const handleCreditSubmit = async () => {
    if (!creditModal) return;
    setSaving(true);
    try {
      await shopApi.collectCreditPayment({
        member_id: creditModal.id,
        amount: Number(creditForm.amount) || 0,
        payment_method: creditForm.payment_method,
        transfer_ref: creditForm.transfer_ref,
        note: creditForm.note,
      });
      swal.toastSuccess("รับชำระหนี้เงินเชื่อเรียบร้อยแล้ว");
      setCreditModal(null);
      await load();
    } catch (e) {
      swal.alertError("เกิดข้อผิดพลาด", String(e));
    } finally {
      setSaving(false);
    }
  };

  const activeCount = members.filter((m) => m.status === "active").length;
  const totalShares = members.reduce((a, b) => a + b.share_units, 0);
  const totalCapital = members.reduce((a, b) => a + b.share_capital, 0);
  const totalCredit = members.reduce((a, b) => a + b.credit_balance, 0);

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-xl font-bold text-slate-900 flex items-center gap-2">
            <Users className="h-5 w-5 text-blue-700" />
            สมาชิกร้านค้าและทุนเรือนหุ้น
          </h1>
          <p className="text-sm text-slate-500">
            ราคาต่อหุ้นปัจจุบัน <span className="font-mono-num font-semibold text-slate-700">{formatBaht(settings?.share_price ?? 100)}</span> บาท
          </p>
        </div>
        <button
          type="button"
          onClick={openCreate}
          className="inline-flex items-center gap-2 rounded-lg bg-blue-700 px-4 py-2 text-sm font-medium text-white hover:bg-blue-800"
        >
          <Plus className="h-4 w-4" />
          สมัครสมาชิกใหม่
        </button>
      </div>

      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
        <div className="rounded-xl border border-slate-200 bg-white p-4">
          <div className="text-xs text-slate-500">สมาชิกที่ใช้งานอยู่</div>
          <div className="mt-1 text-2xl font-bold font-mono-num text-slate-900">{activeCount}</div>
        </div>
        <div className="rounded-xl border border-slate-200 bg-white p-4">
          <div className="text-xs text-slate-500">จำนวนหุ้นรวม</div>
          <div className="mt-1 text-2xl font-bold font-mono-num text-blue-700">{totalShares.toLocaleString("th-TH")}</div>
        </div>
        <div className="rounded-xl border border-slate-200 bg-white p-4">
          <div className="text-xs text-slate-500">ทุนเรือนหุ้นรวม (บาท)</div>
          <div className="mt-1 text-2xl font-bold font-mono-num text-emerald-700">{formatBaht(totalCapital)}</div>
        </div>
        <div className="rounded-xl border border-slate-200 bg-white p-4">
          <div className="text-xs text-slate-500">ลูกหนี้เงินเชื่อคงค้าง (บาท)</div>
          <div className="mt-1 text-2xl font-bold font-mono-num text-amber-700">{formatBaht(totalCredit)}</div>
        </div>
      </div>

      <DataTable<ShopMemberDto>
        data={members}
        loading={loading}
        rowKey={(r) => String(r.id)}
        searchPlaceholder="ค้นหารหัสสมาชิก, ชื่อ-นามสกุล, เบอร์โทร..."
        emptyText="ยังไม่มีข้อมูลสมาชิกร้านค้า"
        columns={[
          { key: "code", header: "รหัส", sortValue: (r) => r.member_code, searchValue: (r) => r.member_code, render: (r) => <span className="font-mono-num font-semibold text-blue-700">{r.member_code}</span> },
          { key: "name", header: "ชื่อ-นามสกุล", sortValue: (r) => r.full_name, searchValue: (r) => `${r.full_name} ${r.phone} ${r.house_no ?? ""}`, render: (r) => (
            <div>
              <div className="font-medium text-slate-900">{r.full_name}</div>
              <div className="text-xs text-slate-500">{r.phone || "-"} {r.house_no ? `• บ้าน ${r.house_no}` : ""}</div>
            </div>
          )},
          { key: "joined", header: "วันที่สมัคร", sortValue: (r) => r.joined_date, render: (r) => <span className="font-mono-num text-xs">{formatThaiDate(r.joined_date)}</span> },
          { key: "shares", header: "หุ้น (มูลค่า)", sortValue: (r) => r.share_capital, render: (r) => (
            <div className="font-mono-num text-right">
              <div className="font-semibold text-slate-900">{r.share_units} หุ้น</div>
              <div className="text-xs text-emerald-700">{formatBaht(r.share_capital)} บ.</div>
            </div>
          )},
          { key: "credit", header: "เงินเชื่อคงค้าง", sortValue: (r) => r.credit_balance, render: (r) => (
            <div className="font-mono-num text-right">
              <div className={r.credit_balance > 0 ? "font-semibold text-amber-700" : "text-slate-500"}>{formatBaht(r.credit_balance)}</div>
              <div className="text-xs text-slate-400">วงเงิน {formatBaht(r.credit_limit)}</div>
            </div>
          )},
          { key: "status", header: "สถานะ", render: (r) => (
            <span className={`inline-flex rounded-full px-2 py-0.5 text-xs font-medium ${r.status === "active" ? "bg-emerald-50 text-emerald-700" : r.status === "inactive" ? "bg-amber-50 text-amber-700" : "bg-slate-100 text-slate-600"}`}>
              {r.status === "active" ? "ปกติ" : r.status === "inactive" ? "พักใช้งาน" : "ลาออก"}
            </span>
          )},
          { key: "actions", header: "จัดการ", render: (r) => (
            <div className="flex items-center gap-1">
              <button type="button" onClick={() => { setShareModal(r); setShareForm({ tx_type: "buy", units: "1", note: "" }); }} className="rounded px-2 py-1 text-xs bg-emerald-50 text-emerald-700 hover:bg-emerald-100" title="ซื้อ/ถอนหุ้น"><Coins className="h-3.5 w-3.5 inline mr-1" />หุ้น</button>
              {r.credit_balance > 0 && (
                <button type="button" onClick={() => { setCreditModal(r); setCreditForm({ amount: String(r.credit_balance), payment_method: "cash", transfer_ref: "", note: "" }); }} className="rounded px-2 py-1 text-xs bg-amber-50 text-amber-700 hover:bg-amber-100" title="รับชำระหนี้เงินเชื่อ"><CreditCard className="h-3.5 w-3.5 inline mr-1" />รับชำระ</button>
              )}
              <button type="button" onClick={() => openEdit(r)} className="rounded p-1.5 text-slate-500 hover:bg-slate-100" title="แก้ไข"><Edit3 className="h-3.5 w-3.5" /></button>
            </div>
          )},
        ]}
      />

      <Modal open={memberModalOpen} title={editing ? `แก้ไขสมาชิก ${editing.member_code}` : "สมัครสมาชิกร้านค้าใหม่"} onClose={() => setMemberModalOpen(false)} onSubmit={handleSaveMember} footer={<ShopModalFooter onClose={() => setMemberModalOpen(false)} onSubmit={handleSaveMember} saving={saving} />}>
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          <div className="sm:col-span-2">
            <label className="text-xs font-medium text-slate-700">ชื่อ-นามสกุล *</label>
            <input value={form.full_name} onChange={(e) => setForm({ ...form, full_name: e.target.value })} className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm" />
          </div>
          <div>
            <label className="text-xs font-medium text-slate-700">เบอร์โทรศัพท์</label>
            <input value={form.phone} onChange={(e) => setForm({ ...form, phone: e.target.value })} className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm font-mono-num" />
          </div>
          <div>
            <label className="text-xs font-medium text-slate-700">วงเงินเชื่อสูงสุด (บาท)</label>
            <input type="number" min="0" value={form.credit_limit} onChange={(e) => setForm({ ...form, credit_limit: e.target.value })} className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm font-mono-num" />
          </div>
          {!editing && (
            <>
              <div>
                <label className="text-xs font-medium text-slate-700">ค่าธรรมเนียมแรกเข้า (บาท)</label>
                <input type="number" min="0" value={form.registration_fee_paid} onChange={(e) => setForm({ ...form, registration_fee_paid: e.target.value })} className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm font-mono-num" />
              </div>
              <div>
                <label className="text-xs font-medium text-slate-700">จำนวนหุ้นแรกเข้า (หุ้น)</label>
                <input type="number" min="0" value={form.initial_share_units} onChange={(e) => setForm({ ...form, initial_share_units: e.target.value })} className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm font-mono-num" />
              </div>
            </>
          )}
          {editing && (
            <div>
              <label className="text-xs font-medium text-slate-700">สถานะสมาชิก</label>
              <select value={form.status} onChange={(e) => setForm({ ...form, status: e.target.value as "active" | "inactive" | "resigned" })} className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm">
                <option value="active">ปกติ</option>
                <option value="inactive">พักใช้งาน</option>
                <option value="resigned">ลาออก</option>
              </select>
            </div>
          )}
          <div className="sm:col-span-2">
            <label className="text-xs font-medium text-slate-700">ที่อยู่ / หมายเหตุ</label>
            <input value={form.address_note} onChange={(e) => setForm({ ...form, address_note: e.target.value })} className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm" />
          </div>
        </div>
      </Modal>

      <Modal open={!!shareModal} title={`ซื้อ/ถอนหุ้น — ${shareModal?.full_name ?? ""}`} onClose={() => setShareModal(null)} onSubmit={handleShareSubmit} footer={<ShopModalFooter onClose={() => setShareModal(null)} onSubmit={handleShareSubmit} saving={saving} />}>
        <div className="space-y-3">
          <div className="rounded-lg bg-slate-50 p-3 text-sm">
            คงเหลือปัจจุบัน: <span className="font-mono-num font-bold text-emerald-700">{shareModal?.share_units ?? 0} หุ้น</span> ({formatBaht(shareModal?.share_capital ?? 0)} บาท)
          </div>
          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="text-xs font-medium text-slate-700">ประเภทรายการ</label>
              <select value={shareForm.tx_type} onChange={(e) => setShareForm({ ...shareForm, tx_type: e.target.value as "buy" | "withdraw" })} className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm">
                <option value="buy">ซื้อหุ้นเพิ่ม</option>
                <option value="withdraw">ถอนหุ้น</option>
              </select>
            </div>
            <div>
              <label className="text-xs font-medium text-slate-700">จำนวนหุ้น</label>
              <input type="number" min="1" value={shareForm.units} onChange={(e) => setShareForm({ ...shareForm, units: e.target.value })} className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm font-mono-num" />
            </div>
          </div>
          <div className="text-sm text-right font-mono-num text-slate-700">
            มูลค่ารวม: <span className="font-bold text-blue-700">{formatBaht((Number(shareForm.units) || 0) * (settings?.share_price ?? 100))}</span> บาท
          </div>
          <div>
            <label className="text-xs font-medium text-slate-700">หมายเหตุ</label>
            <input value={shareForm.note} onChange={(e) => setShareForm({ ...shareForm, note: e.target.value })} className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm" />
          </div>
        </div>
      </Modal>

      <Modal open={!!creditModal} title={`รับชำระหนี้เงินเชื่อ — ${creditModal?.full_name ?? ""}`} onClose={() => setCreditModal(null)} onSubmit={handleCreditSubmit} footer={<ShopModalFooter onClose={() => setCreditModal(null)} onSubmit={handleCreditSubmit} saving={saving} />}>
        <div className="space-y-3">
          <div className="rounded-lg bg-amber-50 p-3 text-sm text-amber-800">
            ยอดหนี้คงค้าง: <span className="font-mono-num font-bold">{formatBaht(creditModal?.credit_balance ?? 0)}</span> บาท
          </div>
          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="text-xs font-medium text-slate-700">จำนวนเงินที่รับชำระ</label>
              <input type="number" step="0.01" min="0.01" value={creditForm.amount} onChange={(e) => setCreditForm({ ...creditForm, amount: e.target.value })} className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm font-mono-num" />
            </div>
            <div>
              <label className="text-xs font-medium text-slate-700">ช่องทางรับชำระ</label>
              <select value={creditForm.payment_method} onChange={(e) => setCreditForm({ ...creditForm, payment_method: e.target.value as "cash" | "transfer" })} className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm">
                <option value="cash">เงินสด</option>
                <option value="transfer">โอนเงิน/พร้อมเพย์</option>
              </select>
            </div>
          </div>
          {creditForm.payment_method === "transfer" && (
            <div>
              <label className="text-xs font-medium text-slate-700">เลขอ้างอิงการโอน</label>
              <input value={creditForm.transfer_ref} onChange={(e) => setCreditForm({ ...creditForm, transfer_ref: e.target.value })} className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm font-mono-num" />
            </div>
          )}
          <div>
            <label className="text-xs font-medium text-slate-700">หมายเหตุ</label>
            <input value={creditForm.note} onChange={(e) => setCreditForm({ ...creditForm, note: e.target.value })} className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm" />
          </div>
        </div>
      </Modal>
    </div>
  );
}
