import QRCode from "qrcode";

export type QrFormats = {
  terminal: string;
  dataUrl: string;
  svg: string;
};

export async function renderQr(text: string): Promise<QrFormats> {
  const [terminal, dataUrl, svg] = await Promise.all([
    QRCode.toString(text, { type: "terminal", small: true, errorCorrectionLevel: "M" }),
    QRCode.toDataURL(text, { errorCorrectionLevel: "M", margin: 1, scale: 6 }),
    QRCode.toString(text, { type: "svg", errorCorrectionLevel: "M", margin: 1 })
  ]);
  return { terminal, dataUrl, svg };
}

export async function renderQrTerminal(text: string): Promise<string> {
  return QRCode.toString(text, { type: "terminal", small: true, errorCorrectionLevel: "M" });
}
