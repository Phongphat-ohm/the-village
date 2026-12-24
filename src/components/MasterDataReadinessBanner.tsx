import { ArrowRight, CheckCircle2, AlertCircle } from "lucide-react";
import type { AppTab } from "../types/models";

interface MasterDataReadinessBannerProps {
  activeZones: number;
  activeHouseholds: number;
  onNavigate: (tab: AppTab) => void;
}

export function MasterDataReadinessBanner({
  activeZones,
  activeHouseholds,
  onNavigate,
}: MasterDataReadinessBannerProps) {
  if (activeZones > 0 && activeHouseholds > 0) return null;

  const items = [
    {
      label: "ข้อมูลคุ้ม / โซน",
      count: activeZones,
      ready: activeZones > 0,
      tab: "zones" as AppTab,
      cta: "ไปเพิ่มคุ้ม",
    },
    {
      label: "ทะเบียนบ้านเลขที่",
      count: activeHouseholds,
      ready: activeHouseholds > 0,
      tab: "households" as AppTab,
      cta: "ไปเพิ่มบ้านเลขที่",
    },
  ];

  return (
    <section className="rounded-2xl border border-amber-200 bg-amber-50/70 p-4">
      <div className="mb-3 flex items-center gap-2 text-sm font-bold text-amber-900">
        <AlertCircle className="h-4 w-4 text-amber-700" />
        <span>เตรียมข้อมูลหลักก่อนเริ่มบันทึกประชากร</span>
      </div>
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
        {items.map((item) => (
          <div
            key={item.label}
            className={`flex items-center justify-between rounded-xl border bg-white px-4 py-3 ${
              item.ready ? "border-emerald-200" : "border-amber-200"
            }`}
          >
            <div className="flex items-center gap-2.5">
              {item.ready ? (
                <CheckCircle2 className="h-5 w-5 text-emerald-600" />
              ) : (
                <AlertCircle className="h-5 w-5 text-amber-600" />
              )}
              <div>
                <div className="text-sm font-semibold text-slate-900">{item.label}</div>
                <div className="font-mono-num text-xs text-slate-500">
                  {item.ready ? `พร้อมใช้งาน (${item.count} รายการ)` : "ยังไม่มีข้อมูล"}
                </div>
              </div>
            </div>
            {!item.ready && (
              <button
                type="button"
                onClick={() => onNavigate(item.tab)}
                className="inline-flex items-center gap-1 rounded-lg bg-blue-700 px-3 py-1.5 text-xs font-semibold text-white hover:bg-blue-800"
              >
                <span>{item.cta}</span>
                <ArrowRight className="h-3.5 w-3.5" />
              </button>
            )}
          </div>
        ))}
      </div>
    </section>
  );
}
