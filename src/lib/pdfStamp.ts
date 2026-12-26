import { formatThaiDate } from "./format";

export interface RubberStampOptions {
  labelTh: string;
  labelEn: string;
  dateIso?: string | null;
  subtext?: string;
  color?: string;
  /** Use near-opaque white backing (96%) so Stamp-Only prints cleanly over a PromptPay QR code. */
  opaqueBacking?: boolean;
}

function drawRoundedRect(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  r: number
) {
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.lineTo(x + w - r, y);
  ctx.quadraticCurveTo(x + w, y, x + w, y + r);
  ctx.lineTo(x + w, y + h - r);
  ctx.quadraticCurveTo(x + w, y + h, x + w - r, y + h);
  ctx.lineTo(x + r, y + h);
  ctx.quadraticCurveTo(x, y + h, x, y + h - r);
  ctx.lineTo(x, y + r);
  ctx.quadraticCurveTo(x, y, x + r, y);
  ctx.closePath();
}

/**
 * Renders a crisp high-DPI (3× scale, 1080×450 px) bilingual rubber stamp PNG data URL
 * so embedded stamps stay sharp at 300 DPI print quality.
 */
export function renderRubberStampDataUrl(opts: RubberStampOptions): string {
  const SCALE = 3;
  const LOGICAL_W = 360;
  const LOGICAL_H = 150;

  const canvas = document.createElement("canvas");
  canvas.width = LOGICAL_W * SCALE;
  canvas.height = LOGICAL_H * SCALE;
  const ctx = canvas.getContext("2d");
  if (!ctx) return "";

  const color = opts.color ?? "#1d4ed8";
  ctx.scale(SCALE, SCALE);
  ctx.save();
  ctx.translate(LOGICAL_W / 2, LOGICAL_H / 2);
  ctx.rotate(-0.11);

  // White backing: near-opaque when stamping over PromptPay QR code so QR cannot be double-scanned
  drawRoundedRect(ctx, -154, -56, 308, 112, 10);
  ctx.fillStyle = opts.opaqueBacking
    ? "rgba(255, 255, 255, 0.96)"
    : "rgba(255, 255, 255, 0.86)";
  ctx.fill();

  // Outer thick border
  ctx.strokeStyle = color;
  ctx.lineWidth = 3.5;
  drawRoundedRect(ctx, -154, -56, 308, 112, 10);
  ctx.stroke();

  // Inner thin border
  ctx.lineWidth = 1.4;
  drawRoundedRect(ctx, -146, -48, 292, 96, 7);
  ctx.stroke();

  // Subtle horizontal divider below English badge
  ctx.lineWidth = 0.9;
  ctx.beginPath();
  ctx.moveTo(-116, 17);
  ctx.lineTo(116, 17);
  ctx.stroke();

  // Typography
  ctx.fillStyle = color;
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";

  ctx.font = '700 24px "IBM Plex Sans Thai", "Sarabun", sans-serif';
  ctx.fillText(opts.labelTh, 0, -21);

  ctx.font = '700 13px "IBM Plex Sans Thai", "Sarabun", sans-serif';
  ctx.fillText(opts.labelEn.toUpperCase(), 0, 4);

  const bottomLine = [
    opts.dateIso ? formatThaiDate(opts.dateIso) : "",
    opts.subtext?.trim() || "",
  ]
    .filter(Boolean)
    .join(" • ");

  ctx.font = '600 12px "IBM Plex Sans Thai", "Sarabun", sans-serif';
  ctx.fillText(bottomLine || "—", 0, 32);

  ctx.restore();
  return canvas.toDataURL("image/png");
}

/**
 * Ensures webfonts (IBM Plex Sans Thai) are loaded before drawing the stamp on canvas.
 */
export async function renderRubberStampDataUrlAsync(
  opts: RubberStampOptions
): Promise<string> {
  if (typeof document !== "undefined" && document.fonts?.ready) {
    try {
      await document.fonts.ready;
    } catch {
      // ignore font readiness error
    }
  }
  return renderRubberStampDataUrl(opts);
}
