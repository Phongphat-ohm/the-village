import { ArrowLeft, ChevronRight } from "lucide-react";

export interface BreadcrumbItem {
  label: string;
  onClick?: () => void;
}

interface FundBreadcrumbBarProps {
  items: BreadcrumbItem[];
  onBack: () => void;
  backLabel?: string;
}

export function FundBreadcrumbBar({
  items,
  onBack,
  backLabel = "ย้อนกลับ",
}: FundBreadcrumbBarProps) {
  return (
    <div className="flex flex-wrap items-center gap-3 rounded-2xl border border-slate-200/90 bg-white px-3.5 py-2.5 shadow-2xs">
      <button
        type="button"
        onClick={onBack}
        className="inline-flex h-8 shrink-0 items-center gap-1.5 rounded-xl border border-slate-200 bg-slate-50 px-3 text-xs font-semibold text-slate-700 transition hover:border-blue-200 hover:bg-blue-50 hover:text-blue-800"
      >
        <ArrowLeft className="h-3.5 w-3.5" />
        <span>{backLabel}</span>
      </button>

      <div className="h-4 w-px bg-slate-200" aria-hidden="true" />

      <nav className="flex min-w-0 flex-wrap items-center gap-1 text-xs" aria-label="Breadcrumbs">
        {items.map((item, idx) => {
          const isLast = idx === items.length - 1;
          return (
            <span key={`${item.label}-${idx}`} className="inline-flex min-w-0 items-center gap-1">
              {idx > 0 && <ChevronRight className="h-3.5 w-3.5 shrink-0 text-slate-400" />}
              {item.onClick && !isLast ? (
                <button
                  type="button"
                  onClick={item.onClick}
                  className="truncate rounded-md px-1.5 py-0.5 font-medium text-slate-600 transition hover:bg-slate-100 hover:text-blue-700"
                >
                  {item.label}
                </button>
              ) : (
                <span
                  className={`truncate px-1.5 py-0.5 ${
                    isLast ? "font-bold text-slate-900" : "font-medium text-slate-500"
                  }`}
                >
                  {item.label}
                </span>
              )}
            </span>
          );
        })}
      </nav>
    </div>
  );
}
