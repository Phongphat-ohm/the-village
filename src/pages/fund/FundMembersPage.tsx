import { useCallback, useEffect, useMemo, useState } from "react";
import { Eye, Plus, UserCheck, Users } from "lucide-react";
import { DataTable, type ColumnDef } from "../../components/DataTable";
import { TableSkeleton } from "../../components/Loading";
import { Modal } from "../../components/Modal";
import { ThaiDateInput } from "../../components/ThaiDateInput";
import { FundMemberModal } from "../../components/fund/FundMemberModal";
import { api } from "../../lib/api";
import { formatThaiDate, todayIsoDate } from "../../lib/format";
import { formatSatang, fundApi } from "../../lib/fundApi";
import { hasPermission } from "../../lib/permissions";
import { swal } from "../../lib/swal";
import type {
  FundCashAccountDto,
  FundEntityDto,
  FundMemberDto,
  FundResidentCandidateDto,
} from "../../types/fund";
import type { SessionUser } from "../../types/models";

interface FundMembersPageProps {
  user: SessionUser;
  lockedFundId?: number;
}

const STATUS_META: Record<string, { label: string; cls: string }> = {
  active: { label: "สมาชิกปกติ", cls: "bg-emerald-100 text-emerald-800" },
  suspended: { label: "ระงับชั่วคราว", cls: "bg-amber-100 text-amber-800" },
  resigned: { label: "ลาออกแล้ว", cls: "bg-slate-100 text-slate-600" },
  deceased: { label: "เสียชีวิต", cls: "bg-red-100 text-red-700" },
};

export function FundMembersPage({ user, lockedFundId }: FundMembersPageProps) {
  const canManage = hasPermission(user, "fund.members.manage");
  const canRevealId = hasPermission(user, "residents.view_national_id");

  const [loading, setLoading] = useState(true);
  const [funds, setFunds] = useState<FundEntityDto[]>([]);
  const [selectedFundId, setSelectedFundId] = useState<number | null>(lockedFundId ?? null);

  useEffect(() => {
    if (lockedFundId !== undefined) setSelectedFundId(lockedFundId);
  }, [lockedFundId]);
  const [members, setMembers] = useState<FundMemberDto[]>([]);
  const [candidates, setCandidates] = useState<FundResidentCandidateDto[]>([]);
  const [cashAccounts, setCashAccounts] = useState<FundCashAccountDto[]>([]);
  const [statusFilter, setStatusFilter] = useState<string>("all");
  const [revealedIds, setRevealedIds] = useState<Record<number, string>>({});

  const [enrollOpen, setEnrollOpen] = useState(false);
  const [statusTarget, setStatusTarget] = useState<FundMemberDto | null>(null);
  const [newStatus, setNewStatus] = useState<"active" | "suspended" | "resigned" | "deceased">("suspended");
  const [exitDate, setExitDate] = useState(todayIsoDate());
  const [statusReason, setStatusReason] = useState("");
  const [savingStatus, setSavingStatus] = useState(false);

  const selectedFund = useMemo(
    () => funds.find((f) => f.id === selectedFundId) ?? funds[0] ?? null,
    [funds, selectedFundId]
  );

  const loadFunds = useCallback(async () => {
    setLoading(true);
    try {
      const list = await fundApi.listFunds();
      setFunds(list);
      if (list.length > 0 && !selectedFundId) setSelectedFundId(list[0].id);
    } catch (err) {
      swal.toastError(err instanceof Error ? err.message : String(err));
    } finally {
      setLoading(false);
    }
  }, [selectedFundId]);

  const loadMembers = useCallback(async (fundId: number) => {
    try {
      const [mems, cands, accts] = await Promise.all([
        fundApi.listMembers(fundId),
        fundApi.listResidentCandidates(fundId),
        fundApi.listCashAccounts(fundId),
      ]);
      setMembers(mems);
      setCandidates(cands);
      setCashAccounts(accts);
    } catch (err) {
      swal.toastError(err instanceof Error ? err.message : String(err));
    }
  }, []);

  useEffect(() => {
    loadFunds();
  }, [loadFunds]);

  useEffect(() => {
    if (selectedFund?.id) loadMembers(selectedFund.id);
  }, [selectedFund?.id, loadMembers]);

  const filteredMembers = useMemo(
    () =>
      statusFilter === "all" ? members : members.filter((m) => m.status === statusFilter),
    [members, statusFilter]
  );

  async function handleReveal(member: FundMemberDto) {
    try {
      const fullId = await api.revealResidentNationalId(member.resident_id, member.uuid);
      setRevealedIds((prev) => ({ ...prev, [member.resident_id]: fullId }));
      swal.toastSuccess("เปิดดูเลขบัตรประชาชนแล้ว (บันทึก Audit Log)");
    } catch (err) {
      swal.toastError(err instanceof Error ? err.message : String(err));
    }
  }

  async function handleStatusSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (savingStatus || !statusTarget) return;
    setSavingStatus(true);
    try {
      await fundApi.changeMemberStatus({
        member_id: statusTarget.id,
        status: newStatus,
        exit_date: newStatus === "resigned" || newStatus === "deceased" ? exitDate : undefined,
        reason: statusReason,
      });
      swal.toastSuccess("อัปเดตสถานะสมาชิกเรียบร้อยแล้ว");
      setStatusTarget(null);
      if (selectedFund?.id) loadMembers(selectedFund.id);
    } catch (err) {
      swal.toastError(err instanceof Error ? err.message : String(err));
    } finally {
      setSavingStatus(false);
    }
  }

  const columns: ColumnDef<FundMemberDto>[] = [
    {
      key: "member_no",
      header: "รหัสสมาชิก",
      sortValue: (r) => r.member_no,
      searchValue: (r) => `${r.member_no} ${r.resident_code}`,
      render: (r) => (
        <div>
          <div className="font-mono-num font-semibold text-blue-700">{r.member_no}</div>
          <div className="font-mono-num text-xs text-slate-500">{r.resident_code}</div>
        </div>
      ),
    },
    {
      key: "full_name",
      header: "ชื่อ-สกุล / บ้านเลขที่",
      sortValue: (r) => r.full_name,
      searchValue: (r) => `${r.full_name} ${r.house_no} ${r.phone}`,
      render: (r) => (
        <div>
          <div className="font-medium text-slate-900">{r.full_name}</div>
          <div className="font-mono-num text-xs text-slate-500">
            บ้านเลขที่ {r.house_no} {r.phone ? `• ${r.phone}` : ""}
          </div>
        </div>
      ),
    },
    {
      key: "national_id",
      header: "เลขบัตรประชาชน (PDPA)",
      render: (r) => (
        <div className="inline-flex items-center gap-1.5">
          <span className="font-mono-num text-xs text-slate-700">
            {revealedIds[r.resident_id] ?? (r.national_id_masked || "-")}
          </span>
          {canRevealId && !revealedIds[r.resident_id] && r.national_id_masked && (
            <button
              type="button"
              onClick={() => handleReveal(r)}
              title="เปิดดูเลขบัตรประชาชนเต็ม (บันทึก Audit Log)"
              className="rounded-md p-1 text-slate-400 hover:bg-blue-50 hover:text-blue-700"
            >
              <Eye className="h-3.5 w-3.5" />
            </button>
          )}
        </div>
      ),
    },
    {
      key: "joined_date",
      header: "วันที่สมัคร",
      sortValue: (r) => r.joined_date,
      render: (r) => <span className="font-mono-num text-slate-700">{formatThaiDate(r.joined_date)}</span>,
    },
    {
      key: "deposits",
      header: "เงินฝากรวม (บาท)",
      align: "right",
      sortValue: (r) => r.total_deposit_satang,
      render: (r) => (
        <span className="font-mono-num font-semibold text-slate-900">
          {formatSatang(r.total_deposit_satang)}
        </span>
      ),
    },
    {
      key: "obligations",
      header: "กู้ / ค้ำ",
      align: "center",
      render: (r) => (
        <span className="font-mono-num text-xs text-slate-600">
          {r.active_loan_count} / {r.active_guarantee_count}
        </span>
      ),
    },
    {
      key: "status",
      header: "สถานะ",
      sortValue: (r) => r.status,
      render: (r) => {
        const meta = STATUS_META[r.status] ?? { label: r.status, cls: "bg-slate-100 text-slate-600" };
        return (
          <span className={`inline-flex rounded-full px-2.5 py-0.5 text-xs font-semibold ${meta.cls}`}>
            {meta.label}
          </span>
        );
      },
    },
    {
      key: "actions",
      header: "จัดการ",
      align: "right",
      render: (r) =>
        canManage ? (
          <button
            type="button"
            onClick={() => {
              setStatusTarget(r);
              setNewStatus(r.status === "active" ? "suspended" : "active");
              setExitDate(todayIsoDate());
              setStatusReason("");
            }}
            className="rounded-lg border border-slate-300 px-2.5 py-1 text-xs font-semibold text-slate-700 hover:bg-slate-50"
          >
            เปลี่ยนสถานะ
          </button>
        ) : null,
    },
  ];

  return (
    <div className="mx-auto max-w-7xl space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-xl font-bold text-slate-900">ทะเบียนสมาชิกกองทุนชุมชน</h1>
          <p className="text-sm text-slate-600">
            เชื่อมโยงจากทะเบียนประชากร (residents) พร้อมกฎ Clear-Before-Exit และ PDPA On-Demand Reveal
          </p>
        </div>
        {canManage && selectedFund && (
          <button
            type="button"
            onClick={() => setEnrollOpen(true)}
            className="inline-flex items-center gap-2 rounded-xl bg-blue-700 px-4 py-2 text-sm font-semibold text-white hover:bg-blue-800"
          >
            <Plus className="h-4 w-4" /> รับสมัครสมาชิกใหม่
          </button>
        )}
      </div>

      {loading ? (
        <TableSkeleton rows={5} />
      ) : funds.length === 0 ? (
        <div className="rounded-2xl border border-slate-200/90 bg-white p-10 text-center shadow-xs">
          <Users className="mx-auto h-10 w-10 text-slate-300" />
          <div className="mt-3 text-base font-semibold text-slate-900">ยังไม่มีกองทุนชุมชน</div>
          <p className="mt-1 text-sm text-slate-500">กรุณาสร้างกองทุนในหน้า "บริหารกองทุนและทุน" ก่อนรับสมัครสมาชิก</p>
        </div>
      ) : (
        <>
          {!lockedFundId && (
            <div className="flex flex-wrap items-center gap-2 rounded-2xl border border-slate-200/90 bg-white p-3 shadow-xs">
              <span className="px-2 text-xs font-semibold text-slate-500">เลือกกองทุน:</span>
              {funds.map((f) => (
                <button
                  key={f.id}
                  type="button"
                  onClick={() => setSelectedFundId(f.id)}
                  className={`rounded-xl px-3 py-1.5 text-sm font-semibold transition ${
                    selectedFund?.id === f.id
                      ? "bg-blue-700 text-white"
                      : "bg-slate-100 text-slate-700 hover:bg-slate-200"
                  }`}
                >
                  <span className="font-mono-num mr-1.5">{f.code}</span>
                  {f.name}
                </button>
              ))}
            </div>
          )}

          <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
            <div className="rounded-2xl border border-slate-200/90 bg-white p-4 shadow-xs">
              <div className="flex items-center justify-between text-xs font-medium text-slate-500">
                <span>สมาชิกทั้งหมดในกองทุน</span>
                <Users className="h-4 w-4 text-blue-600" />
              </div>
              <div className="font-mono-num mt-2 text-2xl font-bold text-slate-900">
                {members.length}
              </div>
            </div>
            <div className="rounded-2xl border border-slate-200/90 bg-white p-4 shadow-xs">
              <div className="flex items-center justify-between text-xs font-medium text-slate-500">
                <span>สมาชิกสถานะปกติ</span>
                <UserCheck className="h-4 w-4 text-emerald-600" />
              </div>
              <div className="font-mono-num mt-2 text-2xl font-bold text-emerald-700">
                {members.filter((m) => m.status === "active").length}
              </div>
            </div>
            <div className="rounded-2xl border border-slate-200/90 bg-white p-4 shadow-xs">
              <div className="text-xs font-medium text-slate-500">ค่าธรรมเนียมแรกเข้าต่อคน</div>
              <div className="font-mono-num mt-2 text-2xl font-bold text-slate-900">
                {formatSatang(selectedFund?.entry_fee_satang ?? 0)}
              </div>
            </div>
          </div>

          <div className="rounded-2xl border border-slate-200/90 bg-white p-4 shadow-xs">
            <DataTable
              data={filteredMembers}
              columns={columns}
              rowKey={(r) => r.id}
              emptyText="ยังไม่มีสมาชิกในกองทุนนี้"
              filterSlot={
                <select
                  value={statusFilter}
                  onChange={(e) => setStatusFilter(e.target.value)}
                  className="rounded-xl border border-slate-300 bg-white px-3 py-1.5 text-sm focus:border-blue-600 focus:outline-none"
                >
                  <option value="all">ทุกสถานะ</option>
                  <option value="active">สมาชิกปกติ</option>
                  <option value="suspended">ระงับชั่วคราว</option>
                  <option value="resigned">ลาออกแล้ว</option>
                  <option value="deceased">เสียชีวิต</option>
                </select>
              }
            />
          </div>
        </>
      )}

      <FundMemberModal
        open={enrollOpen}
        fund={selectedFund}
        cashAccounts={cashAccounts}
        candidates={candidates}
        onClose={() => setEnrollOpen(false)}
        onSaved={() => selectedFund?.id && loadMembers(selectedFund.id)}
      />

      <Modal
        open={statusTarget !== null}
        onClose={() => !savingStatus && setStatusTarget(null)}
        title={`เปลี่ยนสถานะสมาชิก ${statusTarget?.member_no ?? ""}`}
        subtitle={statusTarget?.full_name}
        maxWidth="sm"
      >
        <form onSubmit={handleStatusSubmit} className="space-y-4">
          <div>
            <label className="mb-1 block text-xs font-semibold text-slate-700">สถานะใหม่</label>
            <select
              value={newStatus}
              onChange={(e) =>
                setNewStatus(e.target.value as "active" | "suspended" | "resigned" | "deceased")
              }
              className="w-full rounded-xl border border-slate-300 bg-white px-3 py-2 text-sm focus:border-blue-600 focus:outline-none"
            >
              <option value="active">สมาชิกปกติ</option>
              <option value="suspended">ระงับชั่วคราว</option>
              <option value="resigned">ลาออก (ต้องเคลียร์ยอดเป็น 0)</option>
              <option value="deceased">เสียชีวิต (ต้องเคลียร์ยอดเป็น 0)</option>
            </select>
          </div>
          {(newStatus === "resigned" || newStatus === "deceased") && (
            <div>
              <label className="mb-1 block text-xs font-semibold text-slate-700">วันที่พ้นสภาพ</label>
              <ThaiDateInput value={exitDate} onChange={setExitDate} />
            </div>
          )}
          <div>
            <label className="mb-1 block text-xs font-semibold text-slate-700">เหตุผล</label>
            <textarea
              rows={2}
              value={statusReason}
              onChange={(e) => setStatusReason(e.target.value)}
              className="w-full rounded-xl border border-slate-300 px-3 py-2 text-sm focus:border-blue-600 focus:outline-none"
            />
          </div>
          <div className="flex justify-end gap-2 border-t border-slate-200 pt-4">
            <button
              type="button"
              disabled={savingStatus}
              onClick={() => setStatusTarget(null)}
              className="rounded-xl border border-slate-300 px-4 py-2 text-sm font-medium text-slate-700"
            >
              ยกเลิก
            </button>
            <button
              type="submit"
              disabled={savingStatus}
              className="rounded-xl bg-blue-700 px-4 py-2 text-sm font-semibold text-white hover:bg-blue-800"
            >
              {savingStatus ? "กำลังบันทึก..." : "ยืนยันเปลี่ยนสถานะ"}
            </button>
          </div>
        </form>
      </Modal>
    </div>
  );
}
export default FundMembersPage;
