declare module "pdfmake/js/qrEnc" {
  export interface QrEncRect {
    type: "rect";
    x: number;
    y: number;
    w: number;
    h: number;
    lineWidth?: number;
    color?: string;
  }

  export interface QrEncNode {
    qr: string;
    fit: number;
    eccLevel?: string;
    foreground?: string;
    background?: string;
    _canvas?: QrEncRect[];
    _width?: number;
  }

  const qrEnc: {
    measure: (node: QrEncNode) => QrEncNode;
  };
  export default qrEnc;
}
