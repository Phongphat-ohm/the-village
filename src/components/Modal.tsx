import { useEffect, type FormEvent, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { X } from "lucide-react";

type ModalSize = "sm" | "md" | "lg" | "xl" | "2xl" | "4xl";

interface ModalProps {
  open: boolean;
  onClose: () => void;
  title: string;
  subtitle?: string;
  maxWidth?: ModalSize;
  zIndexClass?: string;
  onSubmit?: () => void;
  footer?: ReactNode;
  children: ReactNode;
}

const SIZE_MAP: Record<ModalSize, string> = {
  sm: "max-w-sm",
  md: "max-w-md",
  lg: "max-w-lg",
  xl: "max-w-xl",
  "2xl": "max-w-2xl",
  "4xl": "max-w-4xl",
};

export function Modal({
  open,
  onClose,
  title,
  subtitle,
  maxWidth = "lg",
  zIndexClass = "z-50",
  onSubmit,
  footer,
  children,
}: ModalProps) {
  useEffect(() => {
    if (!open) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.preventDefault();
        onClose();
      } else if ((e.ctrlKey || e.metaKey) && e.key === "Enter" && onSubmit) {
        e.preventDefault();
        onSubmit();
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [open, onClose, onSubmit]);

  if (!open) return null;

  function handleFormSubmit(e: FormEvent) {
    e.preventDefault();
    onSubmit?.();
  }

  const content = (
    <div
      role="dialog"
      aria-modal="true"
      aria-label={title}
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
      className={`fixed inset-0 ${zIndexClass} flex items-center justify-center bg-slate-950/45 p-4 backdrop-blur-xs`}
    >
      <div
        className={`flex max-h-[90vh] w-full flex-col overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-2xl ${SIZE_MAP[maxWidth]}`}
      >
        {/* Sticky Header */}
        <div className="flex items-start justify-between gap-3 border-b border-slate-200/80 bg-slate-50/70 px-5 py-4">
          <div className="min-w-0">
            <h2 className="text-base font-bold text-slate-900">{title}</h2>
            {subtitle && <p className="mt-0.5 text-xs text-slate-600">{subtitle}</p>}
          </div>
          <div className="flex shrink-0 items-center gap-2">
            <kbd className="hidden rounded border border-slate-300 bg-white px-1.5 py-0.5 font-mono-num text-[10px] font-semibold text-slate-500 sm:inline">
              Esc
            </kbd>
            <button
              type="button"
              onClick={onClose}
              aria-label="ปิดหน้าต่าง"
              className="rounded-lg p-1 text-slate-500 hover:bg-slate-200/70 hover:text-slate-900"
            >
              <X className="h-4 w-4" />
            </button>
          </div>
        </div>

        {/* Body & Footer */}
        {onSubmit ? (
          <form onSubmit={handleFormSubmit} className="flex min-h-0 flex-1 flex-col">
            <button type="submit" tabIndex={-1} aria-hidden="true" className="hidden" />
            <div className="flex-1 overflow-y-auto px-5 py-4">{children}</div>
            {footer && (
              <div className="flex items-center justify-end gap-2.5 border-t border-slate-200/80 bg-slate-50/70 px-5 py-3.5">
                {footer}
              </div>
            )}
          </form>
        ) : (
          <>
            <div className="flex-1 overflow-y-auto px-5 py-4">{children}</div>
            {footer && (
              <div className="flex items-center justify-end gap-2.5 border-t border-slate-200/80 bg-slate-50/70 px-5 py-3.5">
                {footer}
              </div>
            )}
          </>
        )}
      </div>
    </div>
  );

  return createPortal(content, document.body);
}
