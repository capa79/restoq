import type { Metadata, Viewport } from "next";
import "@fontsource-variable/archivo";
import "@fontsource/ibm-plex-sans/400.css";
import "@fontsource/ibm-plex-sans/500.css";
import "@fontsource/ibm-plex-sans/600.css";
import "./globals.css";
import { getUiLang } from "@/lib/i18n";

export const metadata: Metadata = {
  metadataBase: new URL(process.env.APP_URL ?? "https://restoq.no"),
  title: "Restoq – lager, innkjøp og personal for barer og restauranter",
  description: "Restoq foreslår hva barer og restauranter skal bestille, sjekker at fakturaen stemmer med det som ble levert, og passer på at vaktplanen holder seg innenfor arbeidsmiljøloven.",
  alternates: { canonical: "/" },
  openGraph: { title: "Restoq – se hva som skjer på stedet før det koster dere penger", description: "Lager, innkjøp, faktura og personal for barer og restauranter i én app.", url: "https://restoq.no", siteName: "Restoq", locale: "nb_NO", type: "website" },
};
export const viewport: Viewport = { themeColor: "#141A18", width: "device-width", initialScale: 1 };

export default async function RootLayout({ children }: { children: React.ReactNode }) {
  const lang = await getUiLang();
  const v = (process.env.RENDER_GIT_COMMIT ?? "dev").slice(0, 7);
  return (
    <html lang={lang} className={lang === "nb" ? undefined : "i18n-wait"} data-i18n-v={v} suppressHydrationWarning>
      <head>
        {lang !== "nb" ? <meta name="google" content="notranslate" /> : null}
        {/* Vis siden uansett etter 2,5 sekunder, også om ordboka ikke kom fram */}
        {lang !== "nb" ? <script dangerouslySetInnerHTML={{ __html: "setTimeout(function(){document.documentElement.classList.remove('i18n-wait')},2500)" }} /> : null}
        <script src={`/restoq-i18n.js?v=${v}`} defer />
      </head>
      <body suppressHydrationWarning>{children}</body>
    </html>
  );
}
