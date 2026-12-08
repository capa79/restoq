import { redirect } from "next/navigation";
import { mfaLoginAction } from "../../auth-actions";
import { SiteNav } from "../../site-chrome";
import { currentChallenge } from "@/lib/mfa";

export const metadata = { title: "Tofaktorkode – Restoq", robots: { index: false } };

export default async function MfaCode({ searchParams }: { searchParams: Promise<Record<string, string | undefined>> }) {
  const sp = await searchParams;
  const fra = /^\/v\/[a-z0-9-]{1,48}$/.test(sp.fra ?? "") ? (sp.fra as string) : "";
  const ch = await currentChallenge();
  if (!ch) redirect(`${fra || "/login"}?feil=kode-utlopt`);
  return (
    <div className="site auth">
      <SiteNav links={false} />
      <main className="authbox">
        <h1>Tofaktorkode</h1>
        <p className="muted" style={{ marginBottom: 20 }}>Åpne autentiseringsappen på telefonen og skriv inn den sekssifrede koden for Restoq.</p>
        <div style={{ display: "grid", gap: 14 }}>
          {sp.feil ? <div className="note bad">Feil kode. Sjekk at klokken på telefonen stemmer, og prøv igjen.</div> : null}
          <form action={mfaLoginAction} className="box">
            <input type="hidden" name="fra" value={fra} />
            <label className="f">Kode<input name="code" required autoFocus autoComplete="one-time-code" inputMode="numeric" maxLength={12} placeholder="123456" /></label>
            <button className="btn dark" type="submit">Logg inn</button>
          </form>
          <p className="small muted">Mistet telefonen? Skriv inn en av reservekodene du fikk da du satte opp tofaktor (for eksempel abcd-efgh). Har du ingen, kan kundens administrator nullstille tofaktor for deg under Innstillinger → Brukere og tilganger.</p>
          <p className="small muted"><a href={fra || "/login"}>Avbryt</a></p>
        </div>
      </main>
    </div>
  );
}
