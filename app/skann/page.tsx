import type { Viewport } from "next";
import { Scanner } from "./scanner";

export const metadata = { title: "Skann – Restoq", robots: { index: false } };
export const viewport: Viewport = { width: "device-width", initialScale: 1, viewportFit: "cover", themeColor: "#141A18" };

/**
 * Nettleserskanneren: skann strekkoder med mobilkameraet (varetelling, avskrivning, koble strekkode til vare).
 * Kobles til kontoen med samme QR-kode som skanner-appen og bruker skanner-API-et (/api/scan/…).
 */
export default function SkannPage() {
  return <Scanner />;
}
