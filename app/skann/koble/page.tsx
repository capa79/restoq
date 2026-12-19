import { SiteNav } from "../../site-chrome";
import { KobleNettleser } from "./koble-nettleser";

export const metadata = { title: "Koble til skanner – Restoq", robots: { index: false } };

/**
 * Adressen i QR-koden for å koble skanner-appen (Restoq Skann). Appen leser koden selv.
 * Skannes QR-koden med vanlig kamera, havner man her og kan bruke nettleserskanneren (restoq.no/skann) i stedet.
 * Ingen innlogging; koden vises ikke.
 */
export default async function KobleSkanner({ searchParams }: { searchParams: Promise<Record<string, string | undefined>> }) {
  const k = String((await searchParams).k ?? "").toUpperCase().replace(/[^A-Z0-9]/g, "");
  return (
    <div className="site auth">
      <SiteNav links={false} />
      <main className="authbox">
        <h1>Koble telefonen til Restoq</h1>
        {k.length === 10 ? (
          <>
            <p className="muted">Skann strekkoder med kameraet rett i nettleseren, uten å installere noe. Telefonen kobles til kontoen din og kan kobles fra igjen i Restoq.</p>
            <KobleNettleser code={k} />
          </>
        ) : (
          <p className="muted">Koden mangler. Lag en ny QR-kode i Restoq (Dispo → 📱 Skanner) og skann den med kameraet på telefonen.</p>
        )}
        <p className="small muted">Har du skanner-appen Restoq Skann? Åpne appen, trykk «Koble til» og skann QR-koden derfra i stedet.</p>
      </main>
    </div>
  );
}
