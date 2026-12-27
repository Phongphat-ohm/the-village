import type {
  BadgeCardBlock,
  TextCardBlock,
  TextWidthMode,
} from "../../../types/couponCard";

type TextOrBadgeBlock = TextCardBlock | BadgeCardBlock;

export function TextContentSizeControls({
  block,
  defaultLineHeight = 1.3,
  onChange,
}: {
  block: TextOrBadgeBlock;
  defaultLineHeight?: number;
  onChange: (next: TextOrBadgeBlock) => void;
}) {
  const lineHeight = block.lineHeight ?? defaultLineHeight;
  const letterSpacing = block.letterSpacing ?? 0;
  const maxLines = block.maxLines ?? 0;
  const widthMode: TextWidthMode =
    block.widthMode ?? (block.kind === "badge" ? "auto" : "full");
  const widthPct = block.widthPct ?? 100;

  return (
    <div className="space-y-3 rounded-xl border border-slate-200 bg-slate-50/70 p-3">
      <div className="text-xs font-bold text-slate-800">
        ขนาดและการจัดพื้นที่เนื้อหาข้อความ
      </div>

      {/* Line Height & Letter Spacing */}
      <div className="grid grid-cols-2 gap-2.5">
        <div>
          <div className="flex items-center justify-between text-[11px] font-bold text-slate-700">
            <span>ความสูงบรรทัด</span>
            <span className="font-mono-num text-blue-700">{lineHeight.toFixed(2)}</span>
          </div>
          <input
            type="range"
            min={0.9}
            max={2.4}
            step={0.05}
            value={lineHeight}
            onChange={(e) => onChange({ ...block, lineHeight: Number(e.target.value) })}
            className="mt-1 w-full accent-blue-700"
          />
        </div>
        <div>
          <div className="flex items-center justify-between text-[11px] font-bold text-slate-700">
            <span>ระยะห่างอักษร</span>
            <span className="font-mono-num text-blue-700">{letterSpacing}px</span>
          </div>
          <input
            type="range"
            min={-2}
            max={10}
            step={0.5}
            value={letterSpacing}
            onChange={(e) => onChange({ ...block, letterSpacing: Number(e.target.value) })}
            className="mt-1 w-full accent-blue-700"
          />
        </div>
      </div>

      {/* Max Lines */}
      <div>
        <label className="text-[11px] font-bold text-slate-700">
          จำกัดจำนวนบรรทัด (ตัดข้อความยาวอัตโนมัติ)
        </label>
        <div className="mt-1 grid grid-cols-5 gap-1">
          {[0, 1, 2, 3, 4].map((n) => (
            <button
              key={n}
              type="button"
              onClick={() => onChange({ ...block, maxLines: n })}
              className={`h-8 rounded-lg border text-[11px] font-bold transition ${
                maxLines === n
                  ? "border-blue-700 bg-blue-700 text-white"
                  : "border-slate-300 bg-white text-slate-700 hover:bg-slate-50"
              }`}
            >
              {n === 0 ? "ไม่จำกัด" : `${n} บรรทัด`}
            </button>
          ))}
        </div>
      </div>

      {/* Text Box Width */}
      <div className="space-y-1.5">
        <label className="text-[11px] font-bold text-slate-700">
          ความกว้างกรอบข้อความ
        </label>
        <div className="grid grid-cols-3 gap-1.5">
          {(
            [
              ["full", "เต็ม 100%"],
              ["auto", "พอดีข้อความ"],
              ["custom", "กำหนด %"],
            ] as Array<[TextWidthMode, string]>
          ).map(([mode, lbl]) => (
            <button
              key={mode}
              type="button"
              onClick={() => onChange({ ...block, widthMode: mode })}
              className={`h-8 rounded-lg border text-[11px] font-bold transition ${
                widthMode === mode
                  ? "border-blue-700 bg-blue-700 text-white"
                  : "border-slate-300 bg-white text-slate-700 hover:bg-slate-50"
              }`}
            >
              {lbl}
            </button>
          ))}
        </div>

        {widthMode === "custom" && (
          <div>
            <div className="flex items-center justify-between text-[11px] text-slate-600">
              <span>ความกว้างกรอบ</span>
              <span className="font-mono-num font-bold text-blue-700">{widthPct}%</span>
            </div>
            <input
              type="range"
              min={20}
              max={100}
              step={5}
              value={widthPct}
              onChange={(e) => onChange({ ...block, widthPct: Number(e.target.value) })}
              className="w-full accent-blue-700"
            />
          </div>
        )}
      </div>
    </div>
  );
}
