import { LogoMark } from "../logo";
import Script from "next/script";
import { redirect } from "next/navigation";
import { requireUser } from "@/lib/session";
import { getUiLang } from "@/lib/i18n";
import { LangSwitch } from "../lang-switch";
import { canUsePl, plEnabled } from "@/lib/pl/store";
import { canUseEasytable, easytableEnabled } from "@/lib/modules";
import { canUseHr, hrAreas, hrEnabled } from "@/lib/hr/store";
import { db } from "@/lib/db";
import { letmeConfig } from "@/lib/letme";

export const metadata = { title: "Restoq", robots: { index: false } };
export const dynamic = "force-dynamic";

// Selve appen er et klientskript (public/restoq-app.js) som henter og lagrer data via /api/data.
// Versjon på klientfilene, så nettleseren henter ny kode etter hver utrulling
const ASSET_V = (process.env.RENDER_GIT_COMMIT ?? String(Date.now())).slice(0, 10);

export default async function AppPage() {
  const me = await requireUser();
  const lang = await getUiLang();
  if (!me.org_id) {
    if (me.role === "admin") redirect("/admin");
    if (me.is_developer) redirect("/utvikler");
    redirect("/login?feil=ingen-kunde");
  }
  // P/L-modulen (tilleggsmodul): bare kundens administrator, og bare når modulen er slått på for kunden
  // LetME Dispo (innebygd i LetME): bare Dispo, uten P/L, Personal, Booking og Restoqs meny
  const embed = me.embed === "letme" ? "letme" : null;
  const pl = !embed && (await canUsePl(me));
  // Easytable (bookingsystem): tilleggsmodul per kunde, synlig for administratorer og ansatte de har valgt
  const [easytable, easytableModule] = embed ? [false, false] : await Promise.all([canUseEasytable(me), me.role === "owner" || me.role === "admin" ? easytableEnabled(me.org_id) : Promise.resolve(false)]);
  // Staff (vaktplan fra Planday): vises når Planday er koblet til, for administratorer og ansatte med Staff-tilgang
  const plandayOn = !!(await (await db()).query("SELECT 1 FROM integrations WHERE org_id = $1 AND provider = 'planday'", [me.org_id])).rows[0];
  const staffPlan = !embed && plandayOn && (me.perms.admin || me.perms.staff);
  // Personal (kontroll, ansattregister, kontraktsautomat): administrator har alt; andre brukere får sidene hver for seg i tilgangstabellen.
  // Fanen Personal vises da også uten Planday.
  const hr = !embed && (await canUseHr(me));
  const hrAccess = hr ? hrAreas(me) : null;
  const hrModule = me.perms.admin ? await hrEnabled(me.org_id) : false;
  const staff = staffPlan || hr;
  const boot = JSON.stringify({ name: me.name, email: me.email, role: me.role, org: me.org_name, dev: me.is_developer, pl, perms: me.perms, plOnly: me.perms.restoq === "none" && pl && !easytable && !staff, staff, staffPlan, hr, staffModule: me.perms.admin && plandayOn, hrModule, hrAccess, plModule: me.perms.admin && me.org_id ? await plEnabled(me.org_id) : false, easytable, easytableModule, embed, embedParents: embed ? letmeConfig().parents : [], version: (process.env.RENDER_GIT_COMMIT ?? "").slice(0, 7) }).replace(/</g, "\\u003c");
  return (
    <>
      <link rel="stylesheet" href={`/restoq-app.css?v=${ASSET_V}`} precedence="default" />
      <div className={embed ? "app embed" : "app"}>
        <header className="top">
          <a href="#oversikt" className="homelink" id="hHome" title="Til oversikten" aria-label="Til oversikten">
            <img id="hLogo" className="hide" alt="" />
            <div className="hname">
              <div className="title" id="hTitle" translate="no">{me.org_name ?? "Restoq"}</div>
              <div className="powered hide" id="hSub" translate="no">powered by <LogoMark size={13} /> <b>Restoq</b></div>
            </div>
          </a>
          <div className="sp" />
          <LangSwitch current={lang} />
          <span className="hlamps hide" id="hLamps" aria-label="Status for koblingene" />
          <span className="sync" id="sync"><i /><span>Kobler til …</span></span>
          {me.role === "admin" ? <a className="iconbtn" href="/admin">Admin</a> : null}
          {me.is_developer ? <a className="iconbtn" href="/utvikler">Utvikler</a> : null}
          {me.perms.restoq === "none" ? null : <button className="iconbtn" id="btnSettings" aria-label="Innstillinger">⚙<span className="lbl"> Innstillinger</span></button>}
          <form method="post" action="/api/auth/logout" style={{ margin: 0 }}><button className="iconbtn" type="submit">Logg ut</button></form>
        </header>
        <main id="main"><div className="wrap" id="view" /></main>
        <nav className="tabs" id="tabs" />
      </div>
      <div id="layer" />
      <script id="boot" type="application/json" dangerouslySetInnerHTML={{ __html: boot }} />
      {/* Utseende valgt under Innstillinger → System og data, satt før appen lastes så siden ikke blinker */}
      <script dangerouslySetInnerHTML={{ __html: "try{var t=localStorage.getItem('restoq.theme');if(t==='light'||t==='dark')document.documentElement.setAttribute('data-theme',t)}catch(e){}" }} />
      <Script src={`/restoq-app.js?v=${ASSET_V}`} strategy="afterInteractive" />
      {pl ? <Script src={`/app/pl-modul.js?v=${ASSET_V}`} strategy="lazyOnload" /> : null}
      {hr ? <Script src={`/app/personal-modul.js?v=${ASSET_V}`} strategy="lazyOnload" /> : null}
    </>
  );
}
