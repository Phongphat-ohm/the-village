import { lazy, Suspense, useCallback, useEffect, useMemo, useState } from "react";
import { Coins, CreditCard, Edit3, FileSpreadsheet, FileText, Home, Phone, Plus, Printer, UserCheck, UserPlus, Users } from "lucide-react";
import type { ShopMemberDto, ShopResidentCandidateDto, ShopSettings, ShopShareTxDto } from "../types/shop";
import { shopApi } from "../lib/shopApi";
import { getShopCache } from "../lib/shopCache";
import { formatBaht } from "../lib/pdfShopReceipt";
import { exportShopMembersExcel, exportShopShareTxExcel } from "../lib/exportShopExcel";
import {
  generateShopMembersPdfBytes,
  generateShopShareReceiptPdfBytes,
  generateShopShareTxPdfBytes,
} from "../lib/pdfShopMembers";
import { formatThaiDate } from "../lib/format";
import { swal } from "../lib/swal";
import { Autocomplete, type AutocompleteOption } from "../components/Autocomplete";
import { PdfDocumentModal } from "../components/certificates/PdfDocumentModal";
import { DataTable } from "../components/DataTable";
import { Modal } from "../components/Modal";
import { ShopModalFooter } from "../components/shop/ShopModalFooter";

const QuickPrintMemberCardModal = lazy(() =>
  import("../components/shop/members/QuickPrintMemberCardModal").then((m) => ({
    default: m.QuickPrintMemberCardModal,
  }))
);

export default function ShopMembersPage() {
  const [subTab, setSubTab] = useState<"members" | "shares">("members");
  const [members, setMembers] = useState<ShopMemberDto[]>(
    () => getShopCache<ShopMemberDto[]>("members") ?? []
  );
  const [shareTxs, setShareTxs] = useState<ShopShareTxDto[]>(
    () => getShopCache<ShopShareTxDto[]>("share_txs") ?? []
  );
  const [shareTxsLoaded, setShareTxsLoaded] = useState(
    () => getShopCache<ShopShareTxDto[]>("share_txs") !== null
  );
  const [candidates, setCandidates] = useState<ShopResidentCandidateDto[]>([]);
  const [settings, setSettings] = useState<ShopSettings | null>(
    () => getShopCache<ShopSettings>("settings")
  );
  const [loading, setLoading] = useState(
    () => getShopCache<ShopMemberDto[]>("members") === null
  );
  const [saving, setSaving] = useState(false);

  const [pdfPreview, setPdfPreview] = useState<{
    title: string;
    subtitle: string;
    filename: string;
    generateBytes: () => Promise<Uint8Array>;
  } | null>(null);
  const [printCardOpen, setPrintCardOpen] = useState(false);
  const [printCardMemberId, setPrintCardMemberId] = useState<number | null>(null);

  const [memberModalOpen, setMemberModalOpen] = useState(false);
  const [editing, setEditing] = useState<ShopMemberDto | null>(null);
  const [memberSource, setMemberSource] = useState<"resident" | "external">("resident");
  const [selectedResidentId, setSelectedResidentId] = useState<number | null>(null);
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
  const [shareForm, setShareForm] = useState({
    tx_type: "buy" as "buy" | "withdraw",
    units: "1",
    note: "",
  });

  const [creditModal, setCreditModal] = useState<ShopMemberDto | null>(null);
  const [creditForm, setCreditForm] = useState({
    amount: "",
    payment_method: "cash" as "cash" | "transfer",
    transfer_ref: "",
    note: "",
  });

  const load = useCallback(async () => {
    if (getShopCache<ShopMemberDto[]>("members") === null) setLoading(true);
    try {
      const [m, s] = await Promise.all([
        shopApi.listMembers(),
        shopApi.getSettings(),
      ]);
      setMembers(m);
      setSettings(s);
    } catch (e) {
      swal.alertError("เกิดข้อผิดพลาด", String(e));
    } finally {
      setLoading(false);
    }
  }, []);

  const loadShareTxs = useCallback(async () => {
    try {
      const txs = await shopApi.listShareTransactions();
      setShareTxs(txs);
      setShareTxsLoaded(true);
    } catch (e) {
      swal.alertError("เกิดข้อผิดพลาด", String(e));
    }
  }, []);

  useEffect(() => {
    load();
  }, [load]);

  useEffect(() => {
    if (subTab === "shares" && !shareTxsLoaded) {
      loadShareTxs();
    }
  }, [subTab, shareTxsLoaded, loadShareTxs]);

  const loadCandidates = useCallback(async (includeMemberId?: number | null) => {
    try {
      const list = await shopApi.listResidentCandidates(includeMemberId ?? null);
      setCandidates(list);
    } catch (e) {
      setCandidates([]);
      swal.toastError(`ไม่สามารถโหลดรายชื่อประชากรได้: ${String(e)}`);
    }
  }, []);

  const residentOptions: AutocompleteOption[] = useMemo(
    () =>
      candidates.map((c) => ({
        value: c.id,
        label: c.full_name,
        sublabel: [
          c.resident_code,
          c.house_no ? `บ้านเลขที่ ${c.house_no}` : "",
          c.zone_name,
          c.phone,
        ]
          .filter(Boolean)
          .join(" • "),
        keywords: `${c.resident_code} ${c.full_name} ${c.house_no} ${c.zone_name} ${c.phone}`,
      })),
    [candidates]
  );

  const selectedResident = useMemo(
    () => candidates.find((c) => c.id === selectedResidentId) ?? null,
    [candidates, selectedResidentId]
  );

  const openCreate = async () => {
    setEditing(null);
    setMemberSource("resident");
    setSelectedResidentId(null);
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
    await loadCandidates(null);
  };

  const openEdit = async (m: ShopMemberDto) => {
    setEditing(m);
    setMemberSource(m.resident_id ? "resident" : "external");
    setSelectedResidentId(m.resident_id);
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
    await loadCandidates(m.id);
  };

  const handleSaveMember = async () => {
    if (memberSource === "resident") {
      if (!selectedResidentId) {
        return swal.alertError("ยังไม่ได้เลือกประชากร", "กรุณาเลือกลูกบ้านจากช่องค้นหา (Autocomplete)");
      }
    } else if (!form.full_name.trim()) {
      return swal.alertError("ข้อมูลไม่ครบ", "กรุณาระบุชื่อ-นามสกุลสมาชิกภายนอก");
    }

    setSaving(true);
    try {
      const residentId = memberSource === "resident" ? selectedResidentId : null;
      if (editing) {
        await shopApi.updateMember({
          id: editing.id,
          resident_id: residentId,
          full_name: memberSource === "external" ? form.full_name : undefined,
          phone: memberSource === "external" ? form.phone : undefined,
          address_note: memberSource === "external" ? form.address_note : undefined,
          credit_limit: Number(form.credit_limit) || 0,
          status: form.status,
          note: form.note,
        });
        swal.toastSuccess("แก้ไขข้อมูลสมาชิกเรียบร้อยแล้ว");
      } else {
        await shopApi.createMember({
          resident_id: residentId,
          full_name: memberSource === "external" ? form.full_name : undefined,
          phone: memberSource === "external" ? form.phone : undefined,
          address_note: memberSource === "external" ? form.address_note : undefined,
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

  const openShareReceiptPdf = (tx: ShopShareTxDto) => {
    if (!settings) return;
    setPdfPreview({
      title: tx.tx_type === "buy" ? `ใบเสร็จรับเงินค่าหุ้น ${tx.tx_no}` : `ใบสำคัญจ่ายคืนค่าหุ้น ${tx.tx_no}`,
      subtitle: `${tx.member_name_snapshot} • ${tx.units} หุ้น (${formatBaht(tx.amount)} บาท)`,
      filename: `share_receipt_${tx.tx_no}.pdf`,
      generateBytes: () => generateShopShareReceiptPdfBytes(tx, settings),
    });
  };

  const handleShareSubmit = async () => {
    if (!shareModal) return;
    setSaving(true);
    try {
      const createdTx = await shopApi.recordShareTx({
        member_id: shareModal.id,
        tx_type: shareForm.tx_type,
        units: Number(shareForm.units) || 0,
        note: shareForm.note,
      });
      swal.toastSuccess("บันทึกรายการหุ้นเรียบร้อยแล้ว");
      setShareModal(null);
      setShareTxsLoaded(false);
      await load();
      if (subTab === "shares") await loadShareTxs();
      openShareReceiptPdf(createdTx);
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
            เชื่อมทะเบียนประชากรอัตโนมัติ • ราคาต่อหุ้นปัจจุบัน{" "}
            <span className="font-mono-num font-semibold text-slate-700">
              {formatBaht(settings?.share_price ?? 100)}
            </span>{" "}
            บาท
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => {
              setPrintCardMemberId(null);
              setPrintCardOpen(true);
            }}
            className="inline-flex items-center gap-1.5 rounded-lg border border-blue-200 bg-blue-50 px-3.5 py-2 text-sm font-semibold text-blue-700 hover:bg-blue-100"
          >
            <Printer className="h-4 w-4" />
            พิมพ์บัตรสมาชิก
          </button>
          <button
            type="button"
            disabled={!settings}
            onClick={() => {
              if (!settings) return;
              if (subTab === "members") {
                setPdfPreview({
                  title: "ทะเบียนสมาชิกร้านค้าและทุนเรือนหุ้น (PDF)",
                  subtitle: `${settings.shop_name} • ${members.length} ราย`,
                  filename: "shop_members_shares.pdf",
                  generateBytes: () => generateShopMembersPdfBytes(members, settings),
                });
              } else {
                setPdfPreview({
                  title: "รายงานประวัติซื้อ-ถอนหุ้น (PDF)",
                  subtitle: `${settings.shop_name} • ${shareTxs.length} รายการ`,
                  filename: "shop_share_transactions.pdf",
                  generateBytes: () => generateShopShareTxPdfBytes(shareTxs, settings),
                });
              }
            }}
            className="inline-flex items-center gap-1.5 rounded-lg border border-red-200 bg-red-50 px-3.5 py-2 text-sm font-semibold text-red-700 hover:bg-red-100 disabled:opacity-50"
          >
            <FileText className="h-4 w-4" />
            พิมพ์ / บันทึก PDF
          </button>
          <button
            type="button"
            onClick={() =>
              subTab === "members"
                ? exportShopMembersExcel(members).catch((e) => swal.alertError("ส่งออกไม่สำเร็จ", String(e)))
                : exportShopShareTxExcel(shareTxs).catch((e) => swal.alertError("ส่งออกไม่สำเร็จ", String(e)))
            }
            className="inline-flex items-center gap-1.5 rounded-lg border border-emerald-200 bg-emerald-50 px-3.5 py-2 text-sm font-semibold text-emerald-800 hover:bg-emerald-100"
          >
            <FileSpreadsheet className="h-4 w-4" />
            ส่งออก Excel
          </button>
          <button
            type="button"
            onClick={openCreate}
            className="inline-flex items-center gap-2 rounded-lg bg-blue-700 px-4 py-2 text-sm font-medium text-white hover:bg-blue-800"
          >
            <Plus className="h-4 w-4" />
            สมัครสมาชิกใหม่
          </button>
        </div>
      </div>

      <div className="flex flex-wrap gap-2 border-b border-slate-200">
        <button
          type="button"
          onClick={() => setSubTab("members")}
          className={`px-4 py-2 text-sm font-medium border-b-2 transition-colors ${subTab === "members" ? "border-blue-700 text-blue-700" : "border-transparent text-slate-500 hover:text-slate-700"}`}
        >
          ทะเบียนสมาชิกและหุ้น ({members.length})
        </button>
        <button
          type="button"
          onClick={() => setSubTab("shares")}
          className={`px-4 py-2 text-sm font-medium border-b-2 transition-colors ${subTab === "shares" ? "border-blue-700 text-blue-700" : "border-transparent text-slate-500 hover:text-slate-700"}`}
        >
          ประวัติซื้อ-ถอนหุ้น ({shareTxs.length})
        </button>
      </div>

      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
        <div className="rounded-xl border border-slate-200 bg-white p-4">
          <div className="text-xs text-slate-500">สมาชิกที่ใช้งานอยู่</div>
          <div className="mt-1 text-2xl font-bold font-mono-num text-slate-900">{activeCount}</div>
        </div>
        <div className="rounded-xl border border-slate-200 bg-white p-4">
          <div className="text-xs text-slate-500">จำนวนหุ้นรวม</div>
          <div className="mt-1 text-2xl font-bold font-mono-num text-blue-700">
            {totalShares.toLocaleString("th-TH")}
          </div>
        </div>
        <div className="rounded-xl border border-slate-200 bg-white p-4">
          <div className="text-xs text-slate-500">ทุนเรือนหุ้นรวม (บาท)</div>
          <div className="mt-1 text-2xl font-bold font-mono-num text-emerald-700">
            {formatBaht(totalCapital)}
          </div>
        </div>
        <div className="rounded-xl border border-slate-200 bg-white p-4">
          <div className="text-xs text-slate-500">ลูกหนี้เงินเชื่อคงค้าง (บาท)</div>
          <div className="mt-1 text-2xl font-bold font-mono-num text-amber-700">
            {formatBaht(totalCredit)}
          </div>
        </div>
      </div>

      {subTab === "members" ? (
      <DataTable<ShopMemberDto>
        data={members}
        loading={loading}
        rowKey={(r) => String(r.id)}
        searchPlaceholder="ค้นหารหัสสมาชิก, ชื่อ-นามสกุล, บ้านเลขที่, เบอร์โทร..."
        emptyText="ยังไม่มีข้อมูลสมาชิกร้านค้า"
        columns={[
          {
            key: "code",
            header: "รหัส",
            sortValue: (r) => r.member_code,
            searchValue: (r) => `${r.member_code} ${r.resident_code ?? ""}`,
            render: (r) => (
              <div className="font-mono-num">
                <div className="font-semibold text-blue-700">{r.member_code}</div>
                {r.resident_code && (
                  <div className="text-[11px] text-slate-400">{r.resident_code}</div>
                )}
              </div>
            ),
          },
          {
            key: "name",
            header: "ชื่อ-นามสกุล",
            sortValue: (r) => r.full_name,
            searchValue: (r) =>
              `${r.full_name} ${r.phone} ${r.house_no ?? ""} ${r.zone_name ?? ""} ${r.address_note}`,
            render: (r) => (
              <div>
                <div className="font-medium text-slate-900 flex items-center gap-1.5 flex-wrap">
                  <span>{r.full_name}</span>
                  {r.resident_id ? (
                    <span className="inline-flex items-center rounded bg-blue-50 px-1.5 py-0.5 text-[10px] font-medium text-blue-700">
                      ลูกบ้าน
                    </span>
                  ) : (
                    <span className="inline-flex items-center rounded bg-slate-100 px-1.5 py-0.5 text-[10px] font-medium text-slate-600">
                      ภายนอก
                    </span>
                  )}
                </div>
                <div className="text-xs text-slate-500">
                  {r.phone || "-"}
                  {r.house_no ? ` • บ้าน ${r.house_no}` : ""}
                  {r.zone_name ? ` (${r.zone_name})` : ""}
                </div>
              </div>
            ),
          },
          {
            key: "joined",
            header: "วันที่สมัคร",
            sortValue: (r) => r.joined_date,
            render: (r) => <span className="font-mono-num text-xs">{formatThaiDate(r.joined_date)}</span>,
          },
          {
            key: "shares",
            header: "หุ้น (มูลค่า)",
            sortValue: (r) => r.share_capital,
            render: (r) => (
              <div className="font-mono-num text-right">
                <div className="font-semibold text-slate-900">{r.share_units} หุ้น</div>
                <div className="text-xs text-emerald-700">{formatBaht(r.share_capital)} บ.</div>
              </div>
            ),
          },
          {
            key: "credit",
            header: "เงินเชื่อคงค้าง",
            sortValue: (r) => r.credit_balance,
            render: (r) => (
              <div className="font-mono-num text-right">
                <div className={r.credit_balance > 0 ? "font-semibold text-amber-700" : "text-slate-500"}>
                  {formatBaht(r.credit_balance)}
                </div>
                <div className="text-xs text-slate-400">วงเงิน {formatBaht(r.credit_limit)}</div>
              </div>
            ),
          },
          {
            key: "status",
            header: "สถานะ",
            render: (r) => (
              <span
                className={`inline-flex rounded-full px-2 py-0.5 text-xs font-medium ${
                  r.status === "active"
                    ? "bg-emerald-50 text-emerald-700"
                    : r.status === "inactive"
                      ? "bg-amber-50 text-amber-700"
                      : "bg-slate-100 text-slate-600"
                }`}
              >
                {r.status === "active" ? "ปกติ" : r.status === "inactive" ? "พักใช้งาน" : "ลาออก"}
              </span>
            ),
          },
          {
            key: "actions",
            header: "จัดการ",
            render: (r) => (
              <div className="flex items-center gap-1">
                <button
                  type="button"
                  onClick={() => {
                    setShareModal(r);
                    setShareForm({ tx_type: "buy", units: "1", note: "" });
                  }}
                  className="rounded px-2 py-1 text-xs bg-emerald-50 text-emerald-700 hover:bg-emerald-100"
                  title="ซื้อ/ถอนหุ้น"
                >
                  <Coins className="h-3.5 w-3.5 inline mr-1" />
                  หุ้น
                </button>
                {r.credit_balance > 0 && (
                  <button
                    type="button"
                    onClick={() => {
                      setCreditModal(r);
                      setCreditForm({
                        amount: String(r.credit_balance),
                        payment_method: "cash",
                        transfer_ref: "",
                        note: "",
                      });
                    }}
                    className="rounded px-2 py-1 text-xs bg-amber-50 text-amber-700 hover:bg-amber-100"
                    title="รับชำระหนี้เงินเชื่อ"
                  >
                    <CreditCard className="h-3.5 w-3.5 inline mr-1" />
                    รับชำระ
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => {
                    setPrintCardMemberId(r.id);
                    setPrintCardOpen(true);
                  }}
                  className="rounded p-1.5 text-blue-700 hover:bg-blue-50"
                  title="พิมพ์บัตรสมาชิก"
                >
                  <Printer className="h-3.5 w-3.5" />
                </button>
                <button
                  type="button"
                  onClick={() => openEdit(r)}
                  className="rounded p-1.5 text-slate-500 hover:bg-slate-100"
                  title="แก้ไข"
                >
                  <Edit3 className="h-3.5 w-3.5" />
                </button>
              </div>
            ),
          },
        ]}
      />
      ) : (
        <DataTable<ShopShareTxDto>
          data={shareTxs}
          loading={loading}
          rowKey={(r) => String(r.id)}
          searchPlaceholder="ค้นหาเลขที่เอกสาร, ชื่อสมาชิก, หมายเหตุ..."
          emptyText="ยังไม่มีประวัติการซื้อ-ถอนหุ้น"
          columns={[
            {
              key: "tx_no",
              header: "เลขที่เอกสาร",
              sortValue: (r) => r.tx_no,
              searchValue: (r) => r.tx_no,
              render: (r) => <span className="font-mono-num font-bold text-blue-700">{r.tx_no}</span>,
            },
            {
              key: "date",
              header: "วันที่",
              sortValue: (r) => r.tx_date,
              render: (r) => <span className="font-mono-num text-xs">{formatThaiDate(r.tx_date)}</span>,
            },
            {
              key: "member",
              header: "สมาชิก",
              searchValue: (r) => `${r.member_name_snapshot} ${r.note}`,
              render: (r) => (
                <div>
                  <div className="font-medium text-slate-900">{r.member_name_snapshot}</div>
                  {r.note && <div className="text-xs text-slate-500">{r.note}</div>}
                </div>
              ),
            },
            {
              key: "type",
              header: "ประเภท",
              render: (r) => (
                <span
                  className={`inline-flex rounded-full px-2 py-0.5 text-xs font-medium ${
                    r.tx_type === "buy" ? "bg-emerald-50 text-emerald-700" : "bg-red-50 text-red-700"
                  }`}
                >
                  {r.tx_type === "buy" ? "ซื้อหุ้นเพิ่ม" : "ถอนหุ้น"}
                </span>
              ),
            },
            {
              key: "units",
              header: "จำนวนหุ้น",
              align: "right",
              render: (r) => <span className="font-mono-num font-semibold">{r.units.toLocaleString("th-TH")} หุ้น</span>,
            },
            {
              key: "amount",
              header: "มูลค่า (บาท)",
              align: "right",
              render: (r) => <span className="font-mono-num font-bold text-slate-900">{formatBaht(r.amount)}</span>,
            },
            {
              key: "receipt",
              header: "ใบสำคัญหุ้น",
              align: "right",
              render: (r) => (
                <button
                  type="button"
                  onClick={() => openShareReceiptPdf(r)}
                  className="inline-flex items-center gap-1 rounded-lg border border-blue-200 bg-blue-50 px-2.5 py-1 text-xs font-semibold text-blue-700 hover:bg-blue-100"
                >
                  <Printer className="h-3.5 w-3.5" />
                  พิมพ์ใบเสร็จ
                </button>
              ),
            },
          ]}
        />
      )}

      <Modal
        open={memberModalOpen}
        title={editing ? `แก้ไขสมาชิก ${editing.member_code}` : "สมัครสมาชิกร้านค้าใหม่"}
        onClose={() => setMemberModalOpen(false)}
        onSubmit={handleSaveMember}
        footer={
          <ShopModalFooter
            onClose={() => setMemberModalOpen(false)}
            onSubmit={handleSaveMember}
            saving={saving}
          />
        }
      >
        <div className="space-y-4">
          {/* Source Switcher: Resident vs External */}
          <div className="grid grid-cols-2 gap-2 rounded-xl bg-slate-100 p-1">
            <button
              type="button"
              onClick={() => setMemberSource("resident")}
              className={`inline-flex items-center justify-center gap-1.5 rounded-lg py-2 text-xs font-semibold transition ${
                memberSource === "resident"
                  ? "bg-white text-blue-700 shadow-xs"
                  : "text-slate-600 hover:text-slate-900"
              }`}
            >
              <UserCheck className="h-4 w-4" />
              เลือกจากทะเบียนประชากร
            </button>
            <button
              type="button"
              onClick={() => {
                setMemberSource("external");
                setSelectedResidentId(null);
              }}
              className={`inline-flex items-center justify-center gap-1.5 rounded-lg py-2 text-xs font-semibold transition ${
                memberSource === "external"
                  ? "bg-white text-blue-700 shadow-xs"
                  : "text-slate-600 hover:text-slate-900"
              }`}
            >
              <UserPlus className="h-4 w-4" />
              สมาชิกภายนอก (กรอกเอง)
            </button>
          </div>

          {memberSource === "resident" ? (
            <div className="space-y-3">
              <div>
                <label className="text-xs font-medium text-slate-700">
                  ค้นหาและเลือกลูกบ้านจากทะเบียนประชากร *
                </label>
                <div className="mt-1">
                  <Autocomplete
                    options={residentOptions}
                    value={selectedResidentId}
                    onChange={(v) => setSelectedResidentId(v ? Number(v) : null)}
                    placeholder="พิมพ์ชื่อ-นามสกุล, รหัสประชากร, บ้านเลขที่ หรือเบอร์โทร..."
                    emptyText="ไม่พบลูกบ้านที่ยังไม่เป็นสมาชิก"
                  />
                </div>
              </div>

              {selectedResident && (
                <div className="rounded-xl border border-blue-200 bg-blue-50/60 p-3.5 space-y-1.5 text-sm">
                  <div className="flex items-center justify-between">
                    <span className="font-semibold text-slate-900">{selectedResident.full_name}</span>
                    <span className="rounded bg-blue-100 px-2 py-0.5 text-[11px] font-mono-num font-semibold text-blue-800">
                      {selectedResident.resident_code}
                    </span>
                  </div>
                  <div className="flex flex-wrap gap-x-4 gap-y-1 text-xs text-slate-600">
                    <span className="inline-flex items-center gap-1">
                      <Home className="h-3.5 w-3.5 text-blue-700" />
                      {selectedResident.address_summary || "ไม่ระบุบ้านเลขที่"}
                    </span>
                    <span className="inline-flex items-center gap-1 font-mono-num">
                      <Phone className="h-3.5 w-3.5 text-blue-700" />
                      {selectedResident.phone || "ไม่ระบุเบอร์โทร"}
                    </span>
                  </div>
                  <div className="text-[11px] text-blue-700">
                    ผูกข้อมูลอัตโนมัติและซิงค์ตามทะเบียนประชากรล่าสุดทันที
                  </div>
                </div>
              )}
            </div>
          ) : (
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div className="sm:col-span-2">
                <label className="text-xs font-medium text-slate-700">ชื่อ-นามสกุล *</label>
                <input
                  value={form.full_name}
                  onChange={(e) => setForm({ ...form, full_name: e.target.value })}
                  className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
                />
              </div>
              <div>
                <label className="text-xs font-medium text-slate-700">เบอร์โทรศัพท์</label>
                <input
                  value={form.phone}
                  onChange={(e) => setForm({ ...form, phone: e.target.value })}
                  className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm font-mono-num"
                />
              </div>
              <div>
                <label className="text-xs font-medium text-slate-700">ที่อยู่ / รายละเอียด</label>
                <input
                  value={form.address_note}
                  onChange={(e) => setForm({ ...form, address_note: e.target.value })}
                  className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
                />
              </div>
            </div>
          )}

          {/* Shop Fund Fields */}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 border-t border-slate-200 pt-3">
            <div>
              <label className="text-xs font-medium text-slate-700">วงเงินเชื่อสูงสุด (บาท)</label>
              <input
                type="number"
                min="0"
                value={form.credit_limit}
                onChange={(e) => setForm({ ...form, credit_limit: e.target.value })}
                className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm font-mono-num"
              />
            </div>
            {!editing ? (
              <>
                <div>
                  <label className="text-xs font-medium text-slate-700">ค่าธรรมเนียมแรกเข้า (บาท)</label>
                  <input
                    type="number"
                    min="0"
                    value={form.registration_fee_paid}
                    onChange={(e) => setForm({ ...form, registration_fee_paid: e.target.value })}
                    className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm font-mono-num"
                  />
                </div>
                <div>
                  <label className="text-xs font-medium text-slate-700">จำนวนหุ้นแรกเข้า (หุ้น)</label>
                  <input
                    type="number"
                    min="0"
                    value={form.initial_share_units}
                    onChange={(e) => setForm({ ...form, initial_share_units: e.target.value })}
                    className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm font-mono-num"
                  />
                </div>
                <div className="flex items-end pb-2 text-xs text-slate-600 font-mono-num">
                  มูลค่าหุ้นแรกเข้า:{" "}
                  <span className="ml-1 font-bold text-emerald-700">
                    {formatBaht((Number(form.initial_share_units) || 0) * (settings?.share_price ?? 100))} บ.
                  </span>
                </div>
              </>
            ) : (
              <div>
                <label className="text-xs font-medium text-slate-700">สถานะสมาชิก</label>
                <select
                  value={form.status}
                  onChange={(e) =>
                    setForm({ ...form, status: e.target.value as "active" | "inactive" | "resigned" })
                  }
                  className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
                >
                  <option value="active">ปกติ</option>
                  <option value="inactive">พักใช้งาน</option>
                  <option value="resigned">ลาออก</option>
                </select>
              </div>
            )}
            <div className="sm:col-span-2">
              <label className="text-xs font-medium text-slate-700">หมายเหตุ</label>
              <input
                value={form.note}
                onChange={(e) => setForm({ ...form, note: e.target.value })}
                className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
              />
            </div>
          </div>
        </div>
      </Modal>

      <Modal
        open={!!shareModal}
        title={`ซื้อ/ถอนหุ้น — ${shareModal?.full_name ?? ""}`}
        onClose={() => setShareModal(null)}
        onSubmit={handleShareSubmit}
        footer={
          <ShopModalFooter
            onClose={() => setShareModal(null)}
            onSubmit={handleShareSubmit}
            saving={saving}
          />
        }
      >
        <div className="space-y-3">
          <div className="rounded-lg bg-slate-50 p-3 text-sm">
            คงเหลือปัจจุบัน:{" "}
            <span className="font-mono-num font-bold text-emerald-700">
              {shareModal?.share_units ?? 0} หุ้น
            </span>{" "}
            ({formatBaht(shareModal?.share_capital ?? 0)} บาท)
          </div>
          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="text-xs font-medium text-slate-700">ประเภทรายการ</label>
              <select
                value={shareForm.tx_type}
                onChange={(e) => setShareForm({ ...shareForm, tx_type: e.target.value as "buy" | "withdraw" })}
                className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
              >
                <option value="buy">ซื้อหุ้นเพิ่ม</option>
                <option value="withdraw">ถอนหุ้น</option>
              </select>
            </div>
            <div>
              <label className="text-xs font-medium text-slate-700">จำนวนหุ้น</label>
              <input
                type="number"
                min="1"
                value={shareForm.units}
                onChange={(e) => setShareForm({ ...shareForm, units: e.target.value })}
                className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm font-mono-num"
              />
            </div>
          </div>
          <div className="text-sm text-right font-mono-num text-slate-700">
            มูลค่ารวม:{" "}
            <span className="font-bold text-blue-700">
              {formatBaht((Number(shareForm.units) || 0) * (settings?.share_price ?? 100))}
            </span>{" "}
            บาท
          </div>
          <div>
            <label className="text-xs font-medium text-slate-700">หมายเหตุ</label>
            <input
              value={shareForm.note}
              onChange={(e) => setShareForm({ ...shareForm, note: e.target.value })}
              className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
            />
          </div>
        </div>
      </Modal>

      <Modal
        open={!!creditModal}
        title={`รับชำระหนี้เงินเชื่อ — ${creditModal?.full_name ?? ""}`}
        onClose={() => setCreditModal(null)}
        onSubmit={handleCreditSubmit}
        footer={
          <ShopModalFooter
            onClose={() => setCreditModal(null)}
            onSubmit={handleCreditSubmit}
            saving={saving}
          />
        }
      >
        <div className="space-y-3">
          <div className="rounded-lg bg-amber-50 p-3 text-sm text-amber-800">
            ยอดหนี้คงค้าง:{" "}
            <span className="font-mono-num font-bold">{formatBaht(creditModal?.credit_balance ?? 0)}</span> บาท
          </div>
          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="text-xs font-medium text-slate-700">จำนวนเงินที่รับชำระ</label>
              <input
                type="number"
                step="0.01"
                min="0.01"
                value={creditForm.amount}
                onChange={(e) => setCreditForm({ ...creditForm, amount: e.target.value })}
                className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm font-mono-num"
              />
            </div>
            <div>
              <label className="text-xs font-medium text-slate-700">ช่องทางรับชำระ</label>
              <select
                value={creditForm.payment_method}
                onChange={(e) =>
                  setCreditForm({ ...creditForm, payment_method: e.target.value as "cash" | "transfer" })
                }
                className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
              >
                <option value="cash">เงินสด</option>
                <option value="transfer">โอนเงิน/พร้อมเพย์</option>
              </select>
            </div>
          </div>
          {creditForm.payment_method === "transfer" && (
            <div>
              <label className="text-xs font-medium text-slate-700">เลขอ้างอิงการโอน</label>
              <input
                value={creditForm.transfer_ref}
                onChange={(e) => setCreditForm({ ...creditForm, transfer_ref: e.target.value })}
                className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm font-mono-num"
              />
            </div>
          )}
          <div>
            <label className="text-xs font-medium text-slate-700">หมายเหตุ</label>
            <input
              value={creditForm.note}
              onChange={(e) => setCreditForm({ ...creditForm, note: e.target.value })}
              className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
            />
          </div>
        </div>
      </Modal>
      <PdfDocumentModal
        open={!!pdfPreview}
        title={pdfPreview?.title ?? ""}
        subtitle={pdfPreview?.subtitle}
        filename={pdfPreview?.filename ?? "document.pdf"}
        generateBytes={pdfPreview?.generateBytes ?? (async () => new Uint8Array())}
        onClose={() => setPdfPreview(null)}
      />
      {printCardOpen && (
        <Suspense fallback={null}>
          <QuickPrintMemberCardModal
            open={printCardOpen}
            members={members}
            shopName={settings?.shop_name ?? "ร้านค้ากองทุนหมู่บ้าน"}
            initialMemberId={printCardMemberId}
            onClose={() => setPrintCardOpen(false)}
          />
        </Suspense>
      )}
    </div>
  );
}
