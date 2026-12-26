interface ShopModalFooterProps {
  onClose: () => void;
  onSubmit: () => void;
  saving?: boolean;
  submitLabel?: string;
}

export function ShopModalFooter({
  onClose,
  onSubmit,
  saving = false,
  submitLabel = "บันทึก",
}: ShopModalFooterProps) {
  return (
    <>
      <button
        type="button"
        onClick={onClose}
        disabled={saving}
        className="rounded-lg border border-slate-300 bg-white px-4 py-2 text-sm font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-50"
      >
        ยกเลิก
      </button>
      <button
        type="button"
        onClick={onSubmit}
        disabled={saving}
        className="rounded-lg bg-blue-700 px-4 py-2 text-sm font-medium text-white hover:bg-blue-800 disabled:opacity-50"
      >
        {saving ? "กำลังบันทึก..." : submitLabel}
      </button>
    </>
  );
}
