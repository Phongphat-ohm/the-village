import { formatThaiDate } from "./format";

export function renderRubberStampDataUrl(opts: {
  labelTh: string;
  labelEn: string;
  dateIso: string;
  color?: string;
}): string {
  const canvas = document.createElement("canvas");
  canvas.width = 360;
  canvas.height = 150;
  const ctx = canvas.getContext("2d");
  if (!ctx) return "";

  const color = opts.color ?? "#1d4ed8";
  ctx.save();
  ctx.translate(180, 75);
  ctx.rotate(-0.14);

  // Outer double border
  ctx.strokeStyle = color;
  ctx.lineWidth = 4;
  ctx.strokeRect(-150, -52, 300, 104);
  ctx.lineWidth = 1.5;
  ctx.strokeRect(-142, -44, 284, 88);

  // Text
  ctx.fillStyle = color;
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  ctx.font = 'bold 24px "IBM Plex Sans Thai", sans-serif';
  ctx.fillText(opts.labelTh, 0, -16);

  ctx.font = 'bold 14px "IBM Plex Sans Thai", sans-serif';
  ctx.fillText(opts.labelEn, 0, 10);

  ctx.font = '600 13px "IBM Plex Sans Thai", sans-serif';
  ctx.fillText(formatThaiDate(opts.dateIso), 0, 32);

  ctx.restore();
  return canvas.toDataURL("image/png");
}
