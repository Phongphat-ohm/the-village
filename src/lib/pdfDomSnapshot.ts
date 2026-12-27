import type { ReactElement } from "react";
import { createRoot } from "react-dom/client";
import { toPng } from "html-to-image";
import type { Content, TDocumentDefinitions } from "pdfmake/interfaces";
import { createPdfMakeInstance, mmToPt } from "./pdfEngine";

function waitNextFrame(): Promise<void> {
  return new Promise((resolve) => requestAnimationFrame(() => resolve()));
}

async function waitForImages(container: HTMLElement): Promise<void> {
  const imgs = Array.from(container.querySelectorAll("img"));
  await Promise.all(
    imgs.map((img) => {
      if (img.complete && img.naturalWidth > 0) return Promise.resolve();
      return new Promise<void>((resolve) => {
        const done = () => resolve();
        img.addEventListener("load", done, { once: true });
        img.addEventListener("error", done, { once: true });
        setTimeout(done, 1200);
      });
    })
  );
}

/**
 * Renders any React tree containing `[data-pdf-sheet="true"]` A4 sheet elements
 * into an off-screen 1:1 mm container, captures each sheet at high-DPI print resolution,
 * and embeds them edge-to-edge into an A4 PDF so output matches the Preview 100% WYSIWYG.
 */
export async function renderReactSheetsToA4PdfBytes(
  element: ReactElement,
  orientation: "portrait" | "landscape"
): Promise<Uint8Array> {
  const host = document.createElement("div");
  host.style.position = "fixed";
  host.style.left = "-100000px";
  host.style.top = "0";
  host.style.pointerEvents = "none";
  host.style.zIndex = "-1";
  host.style.background = "#ffffff";
  document.body.appendChild(host);

  const root = createRoot(host);
  try {
    root.render(element);

    if ("fonts" in document && document.fonts?.ready) {
      await document.fonts.ready;
    }
    // Wait for React commit + async QR code data URLs + image decodes
    await waitNextFrame();
    await waitNextFrame();
    await new Promise((r) => setTimeout(r, 140));
    await waitForImages(host);
    await waitNextFrame();

    const sheetNodes = Array.from(
      host.querySelectorAll<HTMLElement>("[data-pdf-sheet='true']")
    );
    if (sheetNodes.length === 0) {
      throw new Error("ไม่พบแผ่นกระดาษ A4 สำหรับสร้างไฟล์ PDF");
    }

    const pageW = orientation === "landscape" ? 297 : 210;
    const pageH = orientation === "landscape" ? 210 : 297;
    const widthPt = Math.floor(mmToPt(pageW) * 100) / 100;
    const heightPt = Math.floor(mmToPt(pageH) * 100) / 100;

    const content: Content[] = [];
    for (let i = 0; i < sheetNodes.length; i++) {
      const sheetEl = sheetNodes[i];
      const pngDataUrl = await toPng(sheetEl, {
        pixelRatio: 2.5,
        backgroundColor: "#ffffff",
        cacheBust: false,
      });
      content.push({
        image: pngDataUrl,
        width: widthPt,
        height: heightPt,
        ...(i < sheetNodes.length - 1 ? { pageBreak: "after" as const } : {}),
      });
    }

    const pdfMake = await createPdfMakeInstance();
    const docDef: TDocumentDefinitions = {
      pageSize: "A4",
      pageOrientation: orientation,
      pageMargins: [0, 0, 0, 0],
      content,
    };

    const buf = await pdfMake.createPdf(docDef).getBuffer();
    return new Uint8Array(buf);
  } finally {
    root.unmount();
    host.remove();
  }
}
