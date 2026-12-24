import { useEffect, useRef } from "react";
import QRCode from "qrcode";
import { formatCurrency } from "../../lib/format";

interface Props {
  payload: string;
  accountName?: string;
  amount: number;
}

export function PromptPayQrBox({ payload, accountName, amount }: Props) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);

  useEffect(() => {
    if (!canvasRef.current || !payload) return;
    void QRCode.toCanvas(canvasRef.current, payload, {
      width: 200,
      margin: 1,
      color: { dark: "#0f172a", light: "#ffffff" },
    });
  }, [payload]);

  return (
    <div className="flex flex-col items-center rounded-2xl border border-blue-200 bg-blue-50/60 p-4 text-center">
      <div className="mb-1 text-xs font-bold tracking-wide text-blue-900">
        พร้อมเพย์ (PromptPay QR)
      </div>
      <div className="rounded-xl border border-slate-200 bg-white p-2 shadow-2xs">
        <canvas ref={canvasRef} />
      </div>
      <div className="font-mono-num mt-2 text-lg font-extrabold text-blue-900">
        ฿{formatCurrency(amount)}
      </div>
      {accountName && (
        <div className="text-xs font-medium text-slate-700">ชื่อบัญชี: {accountName}</div>
      )}
      <div className="mt-0.5 text-[11px] text-slate-500">
        ยอดเงินถูกระบุอัตโนมัติใน QR Code แล้ว
      </div>
    </div>
  );
}
