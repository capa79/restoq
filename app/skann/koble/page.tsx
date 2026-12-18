import { SiteNav } from "../../site-chrome";

export const metadata = { title: "Koble til skanner – Restoq", robots: { index: false } };

/**
 * Adressen i QR-koden for å koble skanner-appen (Restoq Skann). Appen leser koden selv.
 * Skannes QR-koden med vanlig kamera, havner man her. Ingen innlogging; koden vises ikke.
 */
export default function KobleSkanner() {
  return (
    <div className="site auth">
      <SiteNav links={false} />
      <main className="authbox">
        <h1>Skann koden i Restoq Skann</h1>
        <p className="muted">Denne QR-koden kobler skanner-appen Restoq Skann til kontoen din. Åpne Restoq Skann på telefonen, trykk «Koble til» og skann koden derfra.</p>
        <p className="small muted">Har du ikke appen ennå? Den er på vei i App Store. Spør administratoren hos dere om invitasjon til testversjonen (TestFlight).</p>
      </main>
    </div>
  );
}
