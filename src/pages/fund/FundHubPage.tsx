import { useCallback, useEffect, useState } from "react";
import { ArrowRight, BookOpen, Building2, Landmark, Plus, ShieldAlert, Users, Wallet } from "lucide-react";
import { TableSkeleton } from "../../components/Loading";
import { FundFormModal } from "../../components/fund/FundFormModal";
import { formatSatang, fundApi } from "../../lib/fundApi";
import { hasPermission } from "../../lib/permissions";
import { swal } from "../../lib/swal";
import type { FundEntityDto } from "../../types/fund";
import type { SessionUser } from "../../types/models";
import { FundUserGuidePage } from "./FundUserGuidePage";

interface FundHubPageProps {
  user: SessionUser;
  onSelectFund: (fundId: number) => void;
}

export function FundHubPage({ user, onSelectFund }: FundHubPageProps) {
  const canManage = hasPermission(user, "fund.manage");
  const [loading, setLoading] = useState(true);
  const [funds, setFunds] = useState<FundEntityDto[]>([]);
  const [createOpen, setCreateOpen] = useState(false);
  const [showGuide, setShowGuide] = useState(false);

  const loadFunds = useCallback(async () => {
    setLoading(true);
    try {
      const list = await fundApi.listFunds();
      setFunds(list);
    } catch (err) {
      swal.toastError(err instanceof Error ? err.message : String(err));
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    loadFunds();
  }, [loadFunds]);

  function notifyChanged() {
    window.dispatchEvent(new CustomEvent("the-village:funds-changed"));
    loadFunds();
  }

  if (showGuide) {
    return <FundUserGuidePage onBack={() => setShowGuide(false)} />;
  }

  return (
    <div className="mx-auto max-w-7xl space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-xl font-bold text-slate-900">บริหารกองทุนชุมชน</h1>
          <p className="text-sm text-slate-600">
            เลือกกองทุนที่ต้องการเข้าทำงาน (แสดงเฉพาะกองทุนที่คุณมีสิทธิ์เข้าถึงตาม RBAC)
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => setShowGuide(true)}
            className="inline-flex items-center gap-2 rounded-xl border border-slate-300 bg-white px-4 py-2 text-sm font-semibold text-slate-700 shadow-xs transition hover:border-blue-300 hover:bg-blue-50 hover:text-blue-800"
          >
            <BookOpen className="h-4 w-4 text-blue-700" />
            <span>คู่มือการใช้งาน</span>
          </button>
          {canManage && (
            <button
              type="button"
              onClick={() => setCreateOpen(true)}
              className="inline-flex items-center gap-2 rounded-xl bg-blue-700 px-4 py-2 text-sm font-semibold text-white shadow-xs transition hover:bg-blue-800"
            >
              <Plus className="h-4 w-4" />
              <span>สร้างกองทุนใหม่</span>
            </button>
          )}
        </div>
      </div>

      {loading ? (
        <TableSkeleton rows={4} />
      ) : funds.length === 0 ? (
        <div className="rounded-2xl border border-slate-200/90 bg-white p-12 text-center shadow-xs">
          <Building2 className="mx-auto h-11 w-11 text-slate-300" />
          <div className="mt-3 text-base font-bold text-slate-900">
            ไม่พบกองทุนชุมชนที่สามารถเข้าถึงได้
          </div>
          <p className="mt-1 text-sm text-slate-500">
            {canManage
              ? "เริ่มต้นด้วยการกดปุ่ม “สร้างกองทุนใหม่” ด้านบน หรือติดต่อผู้ดูแลระบบเพื่อกำหนดสิทธิ์รายกองทุน"
              : "กรุณาติดต่อผู้ดูแลระบบเพื่อกำหนดสิทธิ์การเข้าถึงกองทุนในหน้าจัดการผู้ใช้งาน (RBAC)"}
          </p>
        </div>
      ) : (
        <div className="grid grid-cols-1 gap-4 md:grid-cols-2 xl:grid-cols-3">
          {funds.map((f) => (
            <button
              key={f.id}
              type="button"
              onClick={() => onSelectFund(f.id)}
              className="group flex flex-col justify-between rounded-2xl border border-slate-200/90 bg-white p-5 text-left shadow-xs transition hover:-translate-y-0.5 hover:border-blue-300 hover:shadow-md"
            >
              <div>
                <div className="flex items-start justify-between gap-2">
                  <span className="font-mono-num inline-flex rounded-lg bg-blue-50 px-2.5 py-1 text-xs font-bold text-blue-800">
                    {f.code}
                  </span>
                  {f.pending_approval_count > 0 && (
                    <span className="font-mono-num inline-flex items-center gap-1 rounded-full bg-amber-100 px-2.5 py-0.5 text-[11px] font-bold text-amber-800">
                      <ShieldAlert className="h-3 w-3" />
                      รออนุมัติ {f.pending_approval_count}
                    </span>
                  )}
                </div>
                <h2 className="mt-3 text-base font-bold text-slate-900 group-hover:text-blue-800">
                  {f.name}
                </h2>
                {f.description && (
                  <p className="mt-1 line-clamp-2 text-xs text-slate-500">{f.description}</p>
                )}
              </div>

              <div className="mt-4 grid grid-cols-3 gap-2 border-t border-slate-100 pt-3.5 text-xs">
                <div>
                  <div className="inline-flex items-center gap-1 text-slate-500">
                    <Wallet className="h-3 w-3 text-blue-600" /> สภาพคล่อง
                  </div>
                  <div className="font-mono-num mt-0.5 font-bold text-slate-900">
                    {formatSatang(f.total_cash_bank_satang)}
                  </div>
                </div>
                <div>
                  <div className="inline-flex items-center gap-1 text-slate-500">
                    <Landmark className="h-3 w-3 text-emerald-600" /> เงินฝาก
                  </div>
                  <div className="font-mono-num mt-0.5 font-bold text-slate-900">
                    {formatSatang(f.total_deposits_satang)}
                  </div>
                </div>
                <div>
                  <div className="inline-flex items-center gap-1 text-slate-500">
                    <Users className="h-3 w-3 text-slate-500" /> สมาชิก
                  </div>
                  <div className="font-mono-num mt-0.5 font-bold text-slate-900">
                    {f.active_member_count} คน
                  </div>
                </div>
              </div>

              <div className="mt-3 flex items-center justify-end gap-1 text-xs font-semibold text-blue-700">
                <span>เข้าสู่กองทุน</span>
                <ArrowRight className="h-3.5 w-3.5 transition-transform group-hover:translate-x-0.5" />
              </div>
            </button>
          ))}
        </div>
      )}

      <FundFormModal
        open={createOpen}
        editing={null}
        onClose={() => setCreateOpen(false)}
        onSaved={notifyChanged}
      />
    </div>
  );
}

export default FundHubPage;
