// Kameraskanning i nettleseren (restoq.no/skann). Brukes til skanner-appen finnes i App Store.
// Leser EAN-13/8, UPC, ITF-14, GS1-128 og GS1 DataMatrix. Koden tolkes av serveren (lib/scan/gs1.ts).
import { BarcodeFormat, DecodeHintType } from "@zxing/library";
import { BrowserMultiFormatReader, type IScannerControls } from "@zxing/browser";

const FORMATS = [
  BarcodeFormat.EAN_13, BarcodeFormat.EAN_8, BarcodeFormat.UPC_A, BarcodeFormat.UPC_E,
  BarcodeFormat.ITF, BarcodeFormat.CODE_128, BarcodeFormat.DATA_MATRIX, BarcodeFormat.QR_CODE,
];

export type CameraHandle = { stop: () => void };

/** Starter bakkameraet i video-elementet og kaller onCode for hver kode som leses (samme kode høyst hvert 2,5 sekund). */
export async function startCamera(video: HTMLVideoElement, onCode: (code: string) => void): Promise<CameraHandle> {
  const hints = new Map<DecodeHintType, unknown>([[DecodeHintType.POSSIBLE_FORMATS, FORMATS], [DecodeHintType.TRY_HARDER, true]]);
  const reader = new BrowserMultiFormatReader(hints, { delayBetweenScanAttempts: 120, delayBetweenScanSuccess: 600 });
  let last = "";
  let lastAt = 0;
  const controls: IScannerControls = await reader.decodeFromConstraints(
    { audio: false, video: { facingMode: { ideal: "environment" }, width: { ideal: 1280 }, height: { ideal: 720 } } },
    video,
    (result) => {
      if (!result) return;
      // GS1-128 og GS1 DataMatrix: FNC1 kommer som gruppeseparator (GS), som serveren forstår
      const text = result.getText().replace(/^\]([CdQe])\d/, "");
      const now = Date.now();
      if (text === last && now - lastAt < 2500) return;
      last = text;
      lastAt = now;
      onCode(text);
    },
  );
  return { stop: () => { try { controls.stop(); } catch { /* allerede stoppet */ } } };
}
