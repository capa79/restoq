import { SiteNav } from "../site-chrome";

export const metadata = { title: "Signering – Restoq", robots: { index: false } };

/** Hit sendes den som har signert med BankID (Idura). Ingen innlogging eller personopplysninger her. */
export default function Signed() {
  return (
    <div className="site auth">
      <SiteNav links={false} />
      <main className="authbox">
        <h1>Takk!</h1>
        <p className="muted">Signeringen er registrert. Når begge parter har signert, får arbeidsgiveren det signerte dokumentet. Du kan be arbeidsgiveren om en kopi.</p>
        <p className="small muted">Du kan lukke denne siden.</p>
      </main>
    </div>
  );
}
