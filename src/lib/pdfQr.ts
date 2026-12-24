import type { CanvasElement, Content } from "pdfmake/interfaces";

interface QrRect {
  type: "rect";
  x: number;
  y: number;
  w: number;
  h: number;
  lineWidth?: number;
  color?: string;
}

interface QrEncModule {
  measure: (node: {
    qr: string;
    fit: number;
    eccLevel?: string;
    foreground?: string;
    background?: string;
    _canvas?: QrRect[];
    _width?: number;
  }) => {
    _canvas?: QrRect[];
    _width?: number;
  };
}

let cachedQrEnc: QrEncModule | null | undefined = undefined;

async function loadQrEnc(): Promise<QrEncModule | null> {
  if (cachedQrEnc !== undefined) return cachedQrEnc;
  try {
    const mod = (await import("pdfmake/js/qrEnc")) as unknown as {
      default?: QrEncModule;
      measure?: QrEncModule["measure"];
    };
    const resolved = mod?.default?.measure ? mod.default : mod?.measure ? (mod as QrEncModule) : null;
    cachedQrEnc = resolved;
    return resolved;
  } catch {
    cachedQrEnc = null;
    return null;
  }
}

/**
 * Generates a vector-exact QR code canvas element for pdfmake.
 * Measures using `pdfmake/js/qrEnc` at `fit: 1000` and scales all vector rects uniformly
 * to fill the exact `sizePt × sizePt` box without integer-floor shrinking.
 */
export async function buildExactQrNode(
  data: string,
  sizePt: number,
  opts?: {
    foreground?: string;
    background?: string;
    eccLevel?: "L" | "M" | "Q" | "H";
    borderColor?: string;
  }
): Promise<Content> {
  const foreground = opts?.foreground ?? "#0f172a";
  const background = opts?.background ?? "#ffffff";
  const eccLevel = opts?.eccLevel ?? "M";
  const qrEnc = await loadQrEnc();

  if (!qrEnc) {
    return {
      qr: data,
      fit: sizePt,
      eccLevel,
      foreground,
      background,
    };
  }

  const measured = qrEnc.measure({
    qr: data,
    fit: 1000,
    eccLevel,
    foreground,
    background,
  });

  const rawRects = measured._canvas ?? [];
  const rawSize = measured._width || 1000;
  const scale = sizePt / rawSize;

  const canvasElements: CanvasElement[] = [];

  if (opts?.borderColor) {
    canvasElements.push({
      type: "rect",
      x: -2,
      y: -2,
      w: sizePt + 4,
      h: sizePt + 4,
      r: 3,
      lineWidth: 0.6,
      lineColor: opts.borderColor,
      color: background,
    });
  }

  for (const r of rawRects) {
    canvasElements.push({
      type: "rect",
      x: r.x * scale,
      y: r.y * scale,
      w: r.w * scale,
      h: r.h * scale,
      lineWidth: 0,
      color: r.color ?? foreground,
    });
  }

  return {
    canvas: canvasElements,
  };
}
