import { LogoMark } from "../logo";
import Link from "next/link";
import {
  addUserAction, archiveOrgAction, createDemoAction, createOrgAction, loadDemoAction, deleteUserAction, developerAction, editUserAction, leadAction, loadPilotAction,
  logoutUserAction, openOrgAction, resetMfaAction, setModuleAction, purgeOrgAction, resetPasswordAction, restoreOrgAction, setPasswordAction, testMailAction, toggleAdminAction, toggleDeveloperAction, updateOrgAction, saveEanAction,
} from "./actions";
import { logoutAction } from "../auth-actions";
import { db } from "@/lib/db";
import { requireAdmin } from "@/lib/session";
import { mailEnabled } from "@/lib/mail";
import { tripletexConfigured } from "@/lib/tripletex";
import { plandayConfigured } from "@/lib/planday";
import { googleEnabled } from "@/lib/google-auth";
import { aiTranslateEnabled } from "@/lib/ai-translate";
import { kindLabel } from "@/lib/feedback";
import { getBrand } from "@/lib/brand";
import { BrandEditor } from "./brand-editor";
import { permsLabel, permsOf } from "@/lib/perms";
import { catalogLookupMany, displayGtin, ensureCatalogBuilt, shareableGtin } from "@/lib/catalog";

export const metadata = { title: "Admin – Restoq", robots: { index: false } };
export const dynamic = "force-dynamic";

const d = (v: Date | string | null) => (v ? new Intl.DateTimeFormat("nb-NO", { day: "numeric", month: "short", year: "numeric", timeZone: "Europe/Oslo" }).format(new Date(v)) : "–");
const dt = (v: Date | string | null) => (v ? new Intl.DateTimeFormat("nb-NO", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit", timeZone: "Europe/Oslo" }).format(new Date(v)) : "–");
const nf = new Intl.NumberFormat("nb-NO");
type SP = { fane?: string; kunde?: string; q?: string; rolle?: string; ok?: string; feil?: string; vis?: string };
const TABS = [["oversikt", "Oversikt"], ["kunder", "Kunder"], ["arkiv", "Arkiv"], ["brukere", "Brukere"], ["henvendelser", "Henvendelser"], ["logg", "Hendelseslogg"], ["ean", "EAN-database"], ["oppsett", "Oppsett"]] as const;
const ROLE: Record<string, string> = { admin: "Restoq-admin", owner: "Kunde-admin", staff: "Ansatt" };

export default async function Admin({ searchParams }: { searchParams: Promise<SP> }) {
  const me = await requireAdmin();
  const sp = await searchParams;
  const fane = TABS.some(([k]) => k === sp.fane) ? sp.fane! : "oversikt";
  const p = await db();
  const badge = (await p.query(
    `SELECT (SELECT count(*)::int FROM leads WHERE NOT handled) AS leads, (SELECT count(*)::int FROM feedback WHERE status = 'ny') AS fb,
            (SELECT count(*)::int FROM error_log WHERE at > now() - interval '24 hours') AS err`
  )).rows[0];
  return (
    <div className="site" data-no-translate>
      <header className="nav"><div className="wrap"><Link href="/" className="logo"><LogoMark size={26} />Restoq admin</Link><div style={{ flex: 1 }} />
        <Link className="btn ghost sm" href="/utvikler">Utvikler{badge.fb ? ` (${badge.fb})` : ""}</Link>
        <span className="small navmail" style={{ opacity: 0.7 }}>{me.email}</span><form action={logoutAction}><button className="btn ghost sm">Logg ut</button></form></div></header>
      <main className="admin">
        <nav className="devtabs" aria-label="Admin">
          {TABS.map(([k, l]) => (
            <Link key={k} href={k === "oversikt" ? "/admin" : `/admin?fane=${k}`} aria-current={fane === k ? "page" : undefined}>
              {l}{k === "henvendelser" && badge.leads ? <b>{badge.leads}</b> : null}
            </Link>
          ))}
        </nav>
        {sp.ok ? <div className="note ok">{sp.ok}</div> : null}
        {sp.feil ? <div className="note bad">{sp.feil}</div> : null}
        {fane === "kunder" ? (sp.kunde ? <Customer id={Number(sp.kunde)} meId={me.id} /> : <Customers />)
          : fane === "arkiv" ? <Archive />
          : fane === "brukere" ? <Users sp={sp} meId={me.id} />
          : fane === "henvendelser" ? <Leads vis={sp.vis} />
          : fane === "logg" ? <Log q={sp.q} />
          : fane === "ean" ? <EanDb q={sp.q} />
          : fane === "oppsett" ? <Setup email={me.email} />
          : <Overview badge={badge} />}
      </main>
    </div>
  );
}

async function Overview({ badge }: { badge: { leads: number; fb: number; err: number } }) {
  const p = await db();
  const [k, fb, leads, active] = await Promise.all([
    p.query(`SELECT (SELECT count(*)::int FROM orgs WHERE archived_at IS NULL) AS orgs,
                    (SELECT count(*)::int FROM users WHERE role <> 'admin') AS users,
                    (SELECT count(*)::int FROM users WHERE role <> 'admin' AND last_login_at > now() - interval '7 days') AS active,
                    (SELECT count(*)::int FROM docs WHERE col = 'orders' AND data->>'orderDate' >= to_char(now() - interval '30 days', 'YYYY-MM-DD')) AS orders30,
                    (SELECT count(*)::int FROM docs WHERE col = 'counts' AND data->>'status' = 'fullført') AS counts,
                    (SELECT count(*)::int FROM docs WHERE col = 'invoices') AS invoices,
                    (SELECT count(*)::int FROM docs WHERE col = 'invoices' AND data->>'status' = 'avvik') AS avvik`),
    p.query("SELECT f.id, f.kind, f.message, f.created_at, o.name AS org FROM feedback f LEFT JOIN orgs o ON o.id = f.org_id WHERE f.status = 'ny' ORDER BY f.created_at DESC LIMIT 6"),
    p.query("SELECT id, name, company, created_at FROM leads WHERE NOT handled ORDER BY created_at DESC LIMIT 6"),
    p.query(`SELECT o.id, o.name, max(u.last_login_at) AS last, count(u.id)::int AS users
               FROM orgs o LEFT JOIN users u ON u.org_id = o.id WHERE o.archived_at IS NULL GROUP BY o.id ORDER BY max(u.last_login_at) DESC NULLS LAST LIMIT 6`),
  ]);
  const s = k.rows[0];
  return (
    <>
      <div className="kpis">
        <Link className="card" href="/admin?fane=kunder"><span className="small muted">Kunder</span><b>{s.orgs}</b></Link>
        <Link className="card" href="/admin?fane=brukere"><span className="small muted">Brukere</span><b>{s.users}</b><span className="small muted">{s.active} aktive siste 7 dager</span></Link>
        <Link className="card" href="/admin?fane=henvendelser"><span className="small muted">Nye henvendelser</span><b>{badge.leads}</b></Link>
        <Link className="card" href="/utvikler"><span className="small muted">Nye tilbakemeldinger</span><b>{badge.fb}</b><span className="small muted">{badge.err} feil siste døgn</span></Link>
      </div>
      <div className="kpis">
        <div className="card"><span className="small muted">Bestillinger siste 30 dager</span><b>{s.orders30}</b></div>
        <div className="card"><span className="small muted">Fullførte varetellinger</span><b>{s.counts}</b></div>
        <div className="card"><span className="small muted">Fakturaer</span><b>{s.invoices}</b><span className="small muted">{s.avvik} med avvik</span></div>
        <Link className="card" href="/admin?fane=oppsett"><span className="small muted">Tjenester</span><b style={{ fontSize: 18 }}>{[mailEnabled() && "E-post", googleEnabled() && "Google", tripletexConfigured() && "Tripletex", plandayConfigured() && "Planday"].filter(Boolean).join(" · ") || "Ingen satt opp"}</b></Link>
      </div>
      <div className="grid2" style={{ alignItems: "start" }}>
        <div className="card"><div className="row" style={{ justifyContent: "space-between" }}><h3 style={{ margin: 0 }}>Nye tilbakemeldinger</h3><Link className="small" href="/utvikler">Alle</Link></div>
          {fb.rows.length ? <table><tbody>{fb.rows.map((f) => <tr key={f.id}><td className="small">{d(f.created_at)}</td><td><span className="tag">{kindLabel(f.kind)}</span></td><td><Link href={`/utvikler#fb-${f.id}`}>{String(f.message).slice(0, 90)}</Link><div className="small muted">{f.org ?? "–"}</div></td></tr>)}</tbody></table> : <p className="small muted">Ingen nye.</p>}
        </div>
        <div className="card"><div className="row" style={{ justifyContent: "space-between" }}><h3 style={{ margin: 0 }}>Nye henvendelser</h3><Link className="small" href="/admin?fane=henvendelser">Alle</Link></div>
          {leads.rows.length ? <table><tbody>{leads.rows.map((l) => <tr key={l.id}><td className="small">{d(l.created_at)}</td><td><Link href={`/admin?fane=henvendelser#lead-${l.id}`}>{l.company || l.name}</Link><div className="small muted">{l.name}</div></td></tr>)}</tbody></table> : <p className="small muted">Ingen ubehandlede.</p>}
        </div>
      </div>
      <div className="card"><h3 style={{ marginTop: 0 }}>Sist aktive kunder</h3>
        <table><tbody>{active.rows.map((o) => <tr key={o.id}><td><Link href={`/admin?fane=kunder&kunde=${o.id}`}><b>{o.name}</b></Link></td><td className="small">{o.users} brukere</td><td className="small">Sist aktiv {d(o.last)}</td></tr>)}</tbody></table>
      </div>
    </>
  );
}

async function Customers() {
  const p = await db();
  const orgs = (await p.query(
    `SELECT o.id, o.name, o.slug, o.created_at, count(u.id)::int AS users, max(u.last_login_at) AS last,
            (SELECT count(*)::int FROM docs x WHERE x.org_id = o.id AND x.col = 'orders') AS orders,
            (SELECT count(*)::int FROM docs x WHERE x.org_id = o.id AND x.col = 'invoices') AS invoices,
            (SELECT count(*)::int FROM docs x, jsonb_object_keys(CASE WHEN jsonb_typeof(x.data->'ov') = 'object' THEN x.data->'ov' ELSE '{}'::jsonb END) k WHERE x.org_id = o.id AND x.col = 'config' AND x.id = 'items') AS items
       FROM orgs o LEFT JOIN users u ON u.org_id = o.id WHERE o.archived_at IS NULL GROUP BY o.id ORDER BY o.name`
  )).rows;
  return (
    <>
      <details className="card onboard" open={!orgs.length}>
        <summary><h3 style={{ margin: 0, display: "inline" }}>+ Ny kunde (onboarding)</h3></summary>
        <p className="small muted" style={{ margin: "8px 0 14px" }}>Fyll inn stedet, én eller flere administratorer for kunden og eventuelt ansatte, last opp logoen og legg inn hjemmesiden. Restoq henter farger, beskrivelse og bilde, og lager stedets egen side på restoq.no/v/… med eget app-ikon. Du kan justere alt etterpå.</p>
        <form action={createOrgAction} className="obgrid">
          <input type="hidden" name="back" value="/admin?fane=kunder" />
          <fieldset>
            <legend>1. Stedet</legend>
            <label className="f">Navn på bar/restaurant<input name="name" required placeholder="About Contrasts" /></label>
            <label className="f">Hjemmeside<input name="website" placeholder="aboutcontrasts.no" inputMode="url" /></label>
            <label className="f">Logo (PNG, SVG, JPG eller WebP)<input name="logo" type="file" accept="image/png,image/jpeg,image/svg+xml,image/webp" /></label>
            <label className="f">Org.nr. (valgfritt)<input name="orgnr" inputMode="numeric" pattern="[0-9 ]{9,11}" /></label>
            <label className="row small" style={{ gap: 8, alignItems: "flex-start" }}><input type="checkbox" name="consent" value="1" defaultChecked style={{ width: 18, minHeight: 18, marginTop: 2 }} /> <span>Kunden har godkjent at logo og bilde fra hjemmesiden brukes i Restoq. Uten dette hentes bare farger og tekst.</span></label>
          </fieldset>
          <fieldset>
            <legend>2. Brukere</legend>
            <label className="f">Administrator for kunden – e-post<input name="email" type="email" required /></label>
            <label className="f">Administrator – navn<input name="owner" /></label>
            <label className="f">Flere brukere (én per linje: e-post, navn, rolle)<textarea name="users" rows={5} placeholder={"daglig.leder@sted.no, Kari Nordmann, administrator\nkokk@sted.no, Ola Nordmann, ansatt"} /></label>
            <p className="small muted" style={{ margin: 0 }}><b>Administrator</b> kan legge til og fjerne brukere i sin bedrift, endre roller og endre alt i systemet (varer, leverandører, innstillinger, logo, fakturaer). <b>Ansatt</b> kan telle, bestille, ta imot varer og føre avskrivning. Skriv «administrator» bak dem som skal ha det; uten rolle blir de ansatte. Alle får e-post med midlertidig passord og lenke til stedets side.</p>
          </fieldset>
          <div className="row" style={{ gridColumn: "1 / -1", justifyContent: "flex-end" }}>
            <span className="small muted">Henting fra hjemmesiden tar noen sekunder.</span>
            <button className="btn dark">Opprett kunde og lag stedets side</button>
          </div>
        </form>
      </details>
      <details className="card">
        <summary><h3 style={{ margin: 0, display: "inline" }}>+ Testkunde for Tripletex</h3></summary>
        <p className="small muted" style={{ margin: "8px 0 14px" }}>Lager en tom kunde med én administrator, til å teste oppstarten mot Tripletex. Logg inn som testbrukeren, gå til Innstillinger → Regnskap og lim inn consumer token og employee token fra en gratis testkonto på api-test.tripletex.tech. Start så Kom i gang → «Hent fra Tripletex». E-posten kan ikke være i bruk fra før – bruk gjerne et alias, f.eks. navn+test@domene.no.</p>
        <form action={createOrgAction} className="row" style={{ alignItems: "end" }}>
          <input type="hidden" name="back" value="/admin?fane=kunder" />
          <label className="f" style={{ flex: 2 }}>Navn på kunden<input name="name" defaultValue="Testkunde Tripletex" required /></label>
          <label className="f" style={{ flex: 2 }}>Testbruker – e-post<input name="email" type="email" required /></label>
          <label className="f" style={{ flex: 1 }}>Navn<input name="owner" defaultValue="Testbruker" /></label>
          <label className="f" style={{ flex: 2 }}>Hjemmeside<input name="website" placeholder="sted.no" inputMode="url" /></label>
          <label className="row small" style={{ gap: 8, alignItems: "center", flexBasis: "100%" }}><input type="checkbox" name="consent" value="1" defaultChecked style={{ width: 18, minHeight: 18 }} /> <span>Bruk logo og bilde fra hjemmesiden (ellers bare farger og tekst). Stedets side lenker til hjemmesiden.</span></label>
          <button className="btn dark">Opprett testkunde</button>
        </form>
      </details>
      <details className="card">
        <summary><h3 style={{ margin: 0, display: "inline" }}>+ Demokunde</h3></summary>
        <p className="small muted" style={{ margin: "8px 0 14px" }}>Lager en kunde med fiktive leverandører, varer, ukesalg, tellinger, bestillinger, varemottak, avskrivninger, fakturaer og ansatte – til demoer. Datoene regnes fra i dag, så last inn på nytt rett før en demo (Detaljer → «Last inn demodata på nytt»). Åpne den med «Åpne app». Personal krever innlogging som kundens administrator: fyll inn en e-post du ikke bruker fra før (f.eks. navn+demo@domene.no).</p>
        <form action={createDemoAction} className="row" style={{ alignItems: "end" }}>
          <input type="hidden" name="back" value="/admin?fane=kunder" />
          <label className="f" style={{ flex: 2 }}>Navn på demokunden<input name="name" defaultValue="Kontrast Bistro & Bar" required /></label>
          <label className="f" style={{ flex: 2 }}>Logo og farger fra<select name="brandFrom" defaultValue={String(orgs.find((o) => /about contrasts/i.test(o.name))?.id ?? "")}>
            <option value="">Restoq (standard)</option>
            {orgs.map((o) => <option key={o.id} value={o.id}>{o.name}</option>)}
          </select></label>
          <label className="f" style={{ flex: 2 }}>Demo-innlogging – e-post (valgfritt)<input name="email" type="email" placeholder="navn+demo@domene.no" /></label>
          <button className="btn dark">Opprett demokunde</button>
        </form>
      </details>
      <div className="card">
        <h3 style={{ marginTop: 0, marginBottom: 12 }}>Kunder ({orgs.length})</h3>
        <div style={{ overflowX: "auto" }}><table>
          <thead><tr><th>Kunde</th><th>Brukere</th><th>Varer</th><th>Bestillinger</th><th>Fakturaer</th><th>Sist aktiv</th><th /></tr></thead>
          <tbody>
            {orgs.map((o) => (
              <tr key={o.id}>
                <td><Link href={`/admin?fane=kunder&kunde=${o.id}`}><b>{o.name}</b></Link><div className="small muted">Opprettet {d(o.created_at)}{o.slug ? <> · <a href={`/v/${o.slug}`} target="_blank" rel="noopener">/v/{o.slug}</a></> : null}</div></td>
                <td>{o.users}</td><td>{o.items ?? 0}</td><td>{o.orders}</td><td>{o.invoices}</td><td>{d(o.last)}</td>
                <td><div className="row" style={{ justifyContent: "flex-end" }}>
                  <form action={openOrgAction}><input type="hidden" name="org" value={o.id} /><button className="btn dark sm">Åpne app</button></form>
                  <Link className="btn line sm" href={`/admin?fane=kunder&kunde=${o.id}`}>Detaljer</Link>
                </div></td>
              </tr>
            ))}
            {!orgs.length ? <tr><td colSpan={7} className="muted">Ingen kunder ennå.</td></tr> : null}
          </tbody>
        </table></div>
      </div>
    </>
  );
}

async function Archive() {
  const p = await db();
  const orgs = (await p.query(
    `SELECT o.id, o.name, o.slug, o.created_at, o.archived_at, o.archived_by, count(u.id)::int AS users,
            (SELECT count(*)::int FROM docs x WHERE x.org_id = o.id) AS docs,
            (SELECT count(*)::int FROM files f WHERE f.org_id = o.id) AS files
       FROM orgs o LEFT JOIN users u ON u.org_id = o.id WHERE o.archived_at IS NOT NULL GROUP BY o.id ORDER BY o.archived_at DESC`
  )).rows;
  return (
    <div className="card">
      <h3 style={{ marginTop: 0 }}>Arkiv – slettede kunder ({orgs.length})</h3>
      <p className="small muted" style={{ marginTop: 0 }}>Kunder som er slettet, ligger her med alle data. Brukerne kan ikke logge inn, og stedets side er borte. «Gjenopprett» gjør alt som før. «Slett permanent» fjerner kunden, alle brukerne og alle data for godt.</p>
      {orgs.length ? <div style={{ overflowX: "auto" }}><table>
        <thead><tr><th>Kunde</th><th>Slettet</th><th>Brukere</th><th>Data</th><th /></tr></thead>
        <tbody>{orgs.map((o) => (
          <tr key={o.id}>
            <td><b>{o.name}</b><div className="small muted">Opprettet {d(o.created_at)}{o.slug ? <> · /v/{o.slug}</> : null}</div></td>
            <td className="small">{dt(o.archived_at)}<div className="muted">{o.archived_by || "–"}</div></td>
            <td className="small">{o.users}</td>
            <td className="small">{nf.format(o.docs)} oppføringer · {nf.format(o.files)} filer</td>
            <td>
              <form action={restoreOrgAction} style={{ marginBottom: 8 }}><input type="hidden" name="org" value={o.id} /><input type="hidden" name="back" value="/admin?fane=arkiv" /><button className="btn sm">Gjenopprett</button></form>
              <details><summary className="small" style={{ cursor: "pointer", color: "#D2372B", fontWeight: 600 }}>Slett permanent</summary>
                <p className="small" style={{ maxWidth: 320 }}>Fjerner kunden, alle brukerne og alle data for godt. Kan ikke angres.</p>
                <form action={purgeOrgAction} className="row"><input type="hidden" name="org" value={o.id} /><input type="hidden" name="back" value="/admin?fane=arkiv" /><input name="confirm" placeholder={`Skriv «${o.name}»`} style={{ maxWidth: 220 }} /><button className="btn red sm">Slett permanent</button></form>
              </details>
            </td>
          </tr>
        ))}</tbody>
      </table></div> : <p className="small muted">Arkivet er tomt.</p>}
    </div>
  );
}

async function Customer({ id, meId }: { id: number; meId: number }) {
  const p = await db();
  const org = (await p.query("SELECT * FROM orgs WHERE id = $1", [id])).rows[0];
  if (!org) return <div className="card"><p>Fant ikke kunden. <Link href="/admin?fane=kunder">Tilbake</Link></p></div>;
  if (org.archived_at) return <div className="card"><p><b>{org.name}</b> er slettet og ligger i arkivet (siden {d(org.archived_at)}). <Link href="/admin?fane=arkiv">Gå til arkivet</Link> for å gjenopprette eller slette permanent.</p></div>;
  const [users, stats, tt, keys] = await Promise.all([
    userRows("u.org_id = $1", [id]),
    p.query(`SELECT col, count(*)::int AS n FROM docs WHERE org_id = $1 GROUP BY col`, [id]),
    p.query("SELECT created_at FROM integrations WHERE org_id = $1 AND provider = 'tripletex'", [id]),
    p.query("SELECT count(*)::int AS n FROM api_keys WHERE org_id = $1", [id]),
  ]);
  const n = (c: string) => stats.rows.find((r) => r.col === c)?.n ?? 0;
  const back = `/admin?fane=kunder&kunde=${id}`;
  const orgs = (await p.query("SELECT id, name FROM orgs WHERE archived_at IS NULL ORDER BY name")).rows;
  const brand = await getBrand(id);
  const hasHero = (await p.query("SELECT 1 FROM files WHERE org_id = $1 AND id = 'brand-hero'", [id])).rowCount! > 0;
  return (
    <>
      <p><Link href="/admin?fane=kunder">← Alle kunder</Link></p>
      <div className="card">
        <div className="row" style={{ justifyContent: "space-between" }}><h2 style={{ margin: 0 }}>{org.name}</h2>
          <div className="row">
            <form action={openOrgAction}><input type="hidden" name="org" value={id} /><button className="btn dark sm">Åpne app</button></form>
            <form action={loadPilotAction}><input type="hidden" name="org" value={id} /><input type="hidden" name="back" value={back} /><button className="btn line sm" title="Varer, leverandører og ukesalg fra About Contrasts">Last inn pilotdata</button></form>
          </div></div>
        <details style={{ marginTop: 8 }}><summary className="small">Last inn demodata på nytt (fiktive tall, datoer fra i dag)</summary>
          <form action={loadDemoAction} className="row" style={{ alignItems: "end", marginTop: 8 }}>
            <input type="hidden" name="org" value={id} /><input type="hidden" name="back" value={back} />
            <label className="f" style={{ flex: 2 }}>Sletter kundens varer, tellinger, bestillinger, avskrivninger og fakturaer og legger inn demoen. Skriv kundens navn for å bekrefte<input name="confirm" placeholder={org.name} autoComplete="off" /></label>
            <button className="btn line sm">Last inn demodata</button>
          </form>
        </details>
        <p className="small muted">Opprettet {d(org.created_at)} · {n("orders")} bestillinger · {n("counts")} tellinger · {n("waste")} svinnregistreringer · {n("invoices")} fakturaer · Tripletex {tt.rows[0] ? `koblet til ${d(tt.rows[0].created_at)}` : "ikke koblet til"} · {keys.rows[0].n} API-nøkler</p>
        <form action={updateOrgAction} className="fbform" style={{ marginTop: 10 }}>
          <input type="hidden" name="org" value={id} /><input type="hidden" name="back" value={back} />
          <label className="f">Navn<input name="name" defaultValue={org.name} required /></label>
          <label className="f">Org.nr.<input name="orgnr" defaultValue={org.orgnr} inputMode="numeric" /></label>
          <label className="f wide">Internt notat (avtale, kontaktperson, pris)<textarea name="note" rows={2} defaultValue={org.note} /></label>
          <div className="row"><button className="btn dark sm">Lagre</button></div>
        </form>
      </div>
      <div className="card">
        <h3 style={{ marginTop: 0 }}>Tilleggsmoduler</h3>
        <form action={setModuleAction} className="row" style={{ alignItems: "center", gap: 12 }}>
          <input type="hidden" name="org" value={id} /><input type="hidden" name="back" value={back} /><input type="hidden" name="module" value="pl" />
          <input type="hidden" name="on" value={org.modules?.pl !== false ? "0" : "1"} />
          <div style={{ flex: 1, minWidth: 240 }}>
            <b>P/L-analyse</b> {org.modules?.pl !== false ? <span className="pill g">På</span> : <span className="pill a">Av</span>}
            <div className="small muted">Leser inn tidligere resultatregnskap (PDF, Excel, CSV eller fra Tripletex), regner ut nøkkeltall og forklarer hver post med Claude. Bare kundens administratorer ser modulen – ikke ansatte, og ikke Restoq-admin når appen åpnes som kunden. Den nevnes ikke på restoq.no.</div>
          </div>
          <button className={org.modules?.pl !== false ? "btn line sm" : "btn dark sm"}>{org.modules?.pl !== false ? "Slå av" : "Slå på"}</button>
        </form>
        <form action={setModuleAction} className="row" style={{ alignItems: "center", gap: 12, marginTop: 14 }}>
          <input type="hidden" name="org" value={id} /><input type="hidden" name="back" value={back} /><input type="hidden" name="module" value="easytable" />
          <input type="hidden" name="on" value={org.modules?.easytable === true ? "0" : "1"} />
          <div style={{ flex: 1, minWidth: 240 }}>
            <b>Easytable (bookingsystem)</b> {org.modules?.easytable === true ? <span className="pill g">På</span> : <span className="pill a">Av</span>}
            <div className="small muted">Kobling til bookingsystemet Easytable, med egen «Booking»-fane i menyen. Kundens administratorer ser den alltid; de gir ansatte tilgang i tilgangstabellen (Innstillinger → Brukere). Av som standard.</div>
          </div>
          <button className={org.modules?.easytable === true ? "btn line sm" : "btn dark sm"}>{org.modules?.easytable === true ? "Slå av" : "Slå på"}</button>
        </form>
        <form action={setModuleAction} className="row" style={{ alignItems: "center", gap: 12, marginTop: 14 }}>
          <input type="hidden" name="org" value={id} /><input type="hidden" name="back" value={back} /><input type="hidden" name="module" value="hr" />
          <input type="hidden" name="on" value={org.modules?.hr !== false ? "0" : "1"} />
          <div style={{ flex: 1, minWidth: 240 }}>
            <b>Personal</b> {org.modules?.hr !== false ? <span className="pill g">På</span> : <span className="pill a">Av</span>}
            <div className="small muted">Ansattregister, kontroll av arbeidstid og arbeidsgiverplikter mot arbeidsmiljøloven (med AI-agent) og kontraktsautomat under fanen Personal. Bare kundens administratorer ser registeret – ikke ansatte, og ikke Restoq-admin når appen åpnes som kunden. På som standard.</div>
          </div>
          <button className={org.modules?.hr !== false ? "btn line sm" : "btn dark sm"}>{org.modules?.hr !== false ? "Slå av" : "Slå på"}</button>
        </form>
      </div>
      <BrandEditor orgId={id} orgName={org.name} back={back} brand={brand} slug={org.slug ?? ""} website={org.website} hasHero={hasHero} />
      <div className="card">
        <h3 style={{ marginTop: 0 }}>Brukere hos {org.name} ({users.length})</h3>
        <form action={addUserAction} className="row" style={{ alignItems: "end", marginBottom: 12 }}>
          <input type="hidden" name="org" value={id} /><input type="hidden" name="back" value={back} />
          <label className="f" style={{ flex: 2, minWidth: 200 }}>E-post<input name="email" type="email" required /></label>
          <label className="f" style={{ flex: 1, minWidth: 140 }}>Navn<input name="name" /></label>
          <label className="f" style={{ minWidth: 130 }}>Rolle<select name="role" defaultValue="staff"><option value="staff">Ansatt – Restoq</option><option value="les">Ansatt – Restoq (bare se)</option><option value="owner">Administrator</option><option value="pl">Ansatt – bare P/L</option></select></label>
          <button className="btn dark">Legg til bruker</button>
        </form>
        <UserList users={users} orgs={orgs} back={back} meId={meId} />
      </div>
      <details className="card">
        <summary style={{ cursor: "pointer", fontWeight: 700 }}>Slett kunden</summary>
        <p className="small">Kunden flyttes til arkivet: brukerne logges ut og kan ikke logge inn, stedets side forsvinner, og automatisk henting fra Tripletex og Planday stopper. Alle data tas vare på, og kunden kan gjenopprettes eller slettes permanent fra Arkiv.</p>
        <form action={archiveOrgAction} className="row"><input type="hidden" name="org" value={id} /><input type="hidden" name="back" value={back} /><input name="confirm" placeholder={`Skriv «${org.name}»`} style={{ maxWidth: 280 }} /><button className="btn red sm">Slett (arkiver)</button></form>
      </details>
    </>
  );
}

type URow = { id: number; email: string; name: string; role: string; modules: string[] | null; is_root: boolean; is_developer: boolean; must_change_password: boolean; google: boolean; org_id: number | null; org: string | null; created_at: Date; last_login_at: Date | null; sessions: number; totp: boolean };
async function userRows(where: string, args: unknown[]): Promise<URow[]> {
  const p = await db();
  return (await p.query(
    `SELECT u.id, u.email, u.name, u.role, u.modules, u.is_root, u.is_developer, u.must_change_password, (u.google_sub IS NOT NULL) AS google, u.org_id, o.name AS org, u.created_at, u.last_login_at,
            (SELECT count(*)::int FROM sessions s WHERE s.user_id = u.id AND s.expires_at > now()) AS sessions, (u.totp_enabled_at IS NOT NULL) AS totp
       FROM users u LEFT JOIN orgs o ON o.id = u.org_id
      ${where ? "WHERE " + where : ""} ORDER BY o.name NULLS FIRST, CASE u.role WHEN 'admin' THEN 0 WHEN 'owner' THEN 1 ELSE 2 END, u.name, u.email LIMIT 500`,
    args
  )).rows.map((r) => ({ ...r, id: Number(r.id), org_id: r.org_id == null ? null : Number(r.org_id) }));
}

function UserList({ users, orgs, back, meId }: { users: URow[]; orgs: { id: number; name: string }[]; back: string; meId: number }) {
  if (!users.length) return <p className="small muted">Ingen brukere.</p>;
  return (
    <div className="ulist">
      {users.map((u) => {
        const self = u.id === meId;
        const h = (name: string, value: string | number) => <input type="hidden" name={name} value={value} />;
        const hidden = <>{h("user", u.id)}{h("back", back)}{h("hash", `#u-${u.id}`)}</>;
        return (
          <details key={u.id} id={`u-${u.id}`} className="urow">
            <summary>
              <span className="uname"><b>{u.name || u.email}</b>{u.name ? <span className="small muted"> · {u.email}</span> : null}</span>
              <span className="row" style={{ gap: 6 }}>
                <span className={`tag ${u.role === "admin" ? "k-feil" : u.role === "owner" ? "s-planlagt" : ""}`}>{u.is_root ? "Hovedadmin" : ROLE[u.role]}</span>
                {u.is_developer && u.role !== "admin" ? <span className="tag k-forslag">Utvikler</span> : null}{u.role === "staff" ? <span className="tag">{permsLabel(permsOf(u.role, u.modules))}</span> : null}
                {u.must_change_password ? <span className="tag s-ny">Venter på nytt passord</span> : null}
                {u.google ? <span className="tag">Google</span> : null}
                {u.totp ? <span className="tag">Tofaktor</span> : null}
              </span>
              <span className="small muted">{u.org ?? (u.role === "admin" ? "Restoq" : "Ingen kunde")} · {u.last_login_at ? `sist innlogget ${dt(u.last_login_at)}` : "aldri innlogget"} · {u.sessions} aktiv(e) innlogging(er)</span>
            </summary>
            <div className="uedit">
              <form action={editUserAction} className="fbform">
                {hidden}
                <label className="f">Navn<input name="name" defaultValue={u.name} /></label>
                <label className="f">E-post<input name="email" type="email" defaultValue={u.email} required /></label>
                {u.role === "admin" ? <div className="small muted" style={{ alignSelf: "end" }}>Administrator i Restoq</div> : (
                  <>
                    <label className="f">Kunde<select name="org" defaultValue={u.org_id ?? ""}><option value="">Ingen (bare utviklersiden)</option>{orgs.map((o) => <option key={o.id} value={o.id}>{o.name}</option>)}</select></label>
                    <label className="f">Rolle hos kunden<select name="role" defaultValue="keep"><option value="keep">Behold tilgangene ({u.role === "owner" ? "administrator" : permsLabel(permsOf(u.role, u.modules))})</option><option value="owner">Administrator (alt, også brukere og oppsett)</option><option value="staff">Ansatt – Restoq (se og registrere)</option><option value="les">Ansatt – Restoq (bare se)</option><option value="pl">Ansatt – bare P/L</option></select></label>
                  </>
                )}
                <div className="row" style={{ alignItems: "end" }}><button className="btn dark sm">Lagre</button></div>
              </form>
              <div className="row" style={{ marginTop: 10 }}>
                {!u.is_root ? <form action={resetPasswordAction}>{hidden}<button className="btn line sm">Nytt midlertidig passord</button></form> : null}
                {!self && u.sessions ? <form action={logoutUserAction}>{hidden}<button className="btn line sm">Logg ut overalt</button></form> : null}
                {u.totp ? <form action={resetMfaAction}>{hidden}<button className="btn line sm">Nullstill tofaktor</button></form> : null}
                {u.role !== "admin" ? <form action={toggleDeveloperAction}>{hidden}{h("on", u.is_developer ? "0" : "1")}<button className="btn line sm">{u.is_developer ? "Fjern utviklertilgang" : "Gi utviklertilgang"}</button></form> : null}
                {!u.is_root && !self && (u.role === "admin" || !u.org_id) ? <form action={toggleAdminAction}>{hidden}{h("on", u.role === "admin" ? "0" : "1")}<button className="btn line sm">{u.role === "admin" ? "Fjern administratorrolle" : "Gjør til administrator"}</button></form> : null}
                {!u.is_root && !self ? <form action={deleteUserAction}>{hidden}<button className="btn line sm danger-text">Slett bruker</button></form> : null}
              </div>
              {!u.is_root && !self ? (
                <details className="pwset" style={{ marginTop: 10 }}>
                  <summary className="small">Sett passord</summary>
                  <form action={setPasswordAction} className="fbform" style={{ marginTop: 8 }}>
                    {hidden}
                    <label className="f">Nytt passord<input name="password" type="password" minLength={10} autoComplete="new-password" required /></label>
                    <label className="f">Gjenta passord<input name="password2" type="password" minLength={10} autoComplete="new-password" required /></label>
                    <label className="small" style={{ display: "flex", gap: 6, alignItems: "center", alignSelf: "end" }}><input type="checkbox" name="mustChange" value="1" defaultChecked style={{ width: "auto" }} /> Brukeren må velge eget passord ved innlogging</label>
                    <div className="row" style={{ alignItems: "end" }}><button className="btn dark sm">Sett passord</button></div>
                  </form>
                </details>
              ) : null}
              <p className="small muted" style={{ marginTop: 6 }}>Opprettet {d(u.created_at)}. Nytt eller endret passord logger brukeren ut overalt. Minst 10 tegn.</p>
            </div>
          </details>
        );
      })}
    </div>
  );
}

async function Users({ sp, meId }: { sp: SP; meId: number }) {
  const p = await db();
  const q = String(sp.q ?? "").trim().slice(0, 80);
  const rolle = ["admin", "owner", "staff", "utvikler"].includes(sp.rolle ?? "") ? sp.rolle! : "";
  const where: string[] = [];
  const args: unknown[] = [];
  if (q) where.push(`(u.email ILIKE $${args.push(`%${q}%`)} OR u.name ILIKE $${args.length} OR o.name ILIKE $${args.length})`);
  if (rolle === "utvikler") where.push("u.is_developer");
  else if (rolle) where.push(`u.role = $${args.push(rolle)}`);
  const [users, orgs] = await Promise.all([userRows(where.join(" AND "), args), p.query("SELECT id, name FROM orgs WHERE archived_at IS NULL ORDER BY name")]);
  const back = `/admin?fane=brukere${q ? `&q=${encodeURIComponent(q)}` : ""}${rolle ? `&rolle=${rolle}` : ""}`;
  return (
    <>
      <div className="card">
        <form className="row" style={{ alignItems: "end" }}>
          <input type="hidden" name="fane" value="brukere" />
          <label className="f" style={{ flex: 2, minWidth: 220 }}>Søk etter navn, e-post eller kunde<input name="q" defaultValue={q} /></label>
          <label className="f" style={{ minWidth: 160 }}>Rolle<select name="rolle" defaultValue={rolle}><option value="">Alle</option><option value="owner">Kunde-admin</option><option value="staff">Ansatte</option><option value="utvikler">Utviklere</option><option value="admin">Administratorer</option></select></label>
          <button className="btn dark">Søk</button>
        </form>
      </div>
      <div className="card">
        <h3 style={{ marginTop: 0 }}>Brukere ({users.length})</h3>
        <p className="small muted">Trykk på en bruker for å endre navn, e-post, kunde og rolle, lage nytt passord, logge ut eller slette.</p>
        <UserList users={users} orgs={orgs.rows} back={back} meId={meId} />
      </div>
      <div className="grid2" style={{ alignItems: "start" }}>
        <div className="card">
          <h3 style={{ marginTop: 0, marginBottom: 12 }}>Legg til bruker hos en kunde</h3>
          <form action={addUserAction} className="fbform" style={{ gridTemplateColumns: "1fr 1fr" }}>
            <input type="hidden" name="back" value={back} />
            <label className="f">Kunde<select name="org" required>{orgs.rows.map((o) => <option key={o.id} value={o.id}>{o.name}</option>)}</select></label>
            <label className="f">Rolle<select name="role" defaultValue="staff"><option value="staff">Ansatt – Restoq</option><option value="les">Ansatt – Restoq (bare se)</option><option value="owner">Administrator</option><option value="pl">Ansatt – bare P/L</option></select></label>
            <label className="f">E-post<input name="email" type="email" required /></label>
            <label className="f">Navn<input name="name" /></label>
            <div className="row"><button className="btn dark sm">Legg til</button></div>
          </form>
        </div>
        <div className="card" id="utviklere">
          <h3 style={{ marginTop: 0, marginBottom: 6 }}>Ny utvikler</h3>
          <p className="small muted" style={{ marginBottom: 12 }}>Utviklere ser tilbakemeldinger, feillogg og oversettelser på /utvikler. Finnes ikke e-posten, lages en konto uten tilgang til kundenes data.</p>
          <form action={developerAction} className="fbform" style={{ gridTemplateColumns: "1fr 1fr" }}>
            <input type="hidden" name="back" value={back} />
            <label className="f">E-post<input name="email" type="email" required /></label>
            <label className="f">Navn<input name="name" /></label>
            <div className="row"><button className="btn dark sm">Gi utviklertilgang</button></div>
          </form>
        </div>
      </div>
    </>
  );
}

async function Leads({ vis }: { vis?: string }) {
  const p = await db();
  const all = vis === "alle";
  const leads = (await p.query(`SELECT l.*, o.name AS org FROM leads l LEFT JOIN orgs o ON o.id = l.org_id ${all ? "" : "WHERE NOT l.handled"} ORDER BY l.created_at DESC LIMIT 200`)).rows;
  const back = `/admin?fane=henvendelser${all ? "&vis=alle" : ""}`;
  return (
    <>
      <nav className="devfilters"><Link href="/admin?fane=henvendelser" aria-current={!all ? "page" : undefined}>Ubehandlede</Link><Link href="/admin?fane=henvendelser&vis=alle" aria-current={all ? "page" : undefined}>Alle</Link></nav>
      {!leads.length ? <div className="card"><p className="muted">Ingen henvendelser her. De kommer fra «Book en demo» på forsiden.</p></div> : null}
      {leads.map((l) => (
        <article key={l.id} id={`lead-${l.id}`} className={`card fb ${l.handled ? "st-ferdig" : "st-ny"}`}>
          <div className="row" style={{ justifyContent: "space-between" }}>
            <div><h3 style={{ margin: 0 }}>{l.company || l.name}</h3><div className="small muted">{dt(l.created_at)} · {l.venues ? `${l.venues} steder` : "antall steder ikke oppgitt"}{l.org ? ` · kunde: ${l.org}` : ""}</div></div>
            <span className={`tag ${l.handled ? "s-ferdig" : "s-ny"}`}>{l.handled ? "Fulgt opp" : "Ny"}</span>
          </div>
          <p className="small"><b>{l.name}</b> · <a href={`mailto:${l.email}`}>{l.email}</a>{l.phone ? <> · <a href={`tel:${l.phone}`}>{l.phone}</a></> : null}</p>
          {l.message ? <p className="fbmsg" style={{ fontSize: 16 }}>{l.message}</p> : null}
          <form action={leadAction} className="fbform">
            <input type="hidden" name="id" value={l.id} /><input type="hidden" name="back" value={back} /><input type="hidden" name="hash" value={`#lead-${l.id}`} />
            <label className="f wide">Notat (vises bare her)<textarea name="note" rows={2} defaultValue={l.note} placeholder="F.eks. demo avtalt torsdag kl. 10" /></label>
            <label className="row" style={{ gap: 8, fontWeight: 600 }}><input type="checkbox" name="handled" value="1" defaultChecked={l.handled} style={{ width: 20, minHeight: 20 }} /> Fulgt opp</label>
            <div className="row"><button className="btn dark sm">Lagre</button></div>
          </form>
          {!l.org_id ? (
            <details><summary className="small" style={{ cursor: "pointer", fontWeight: 600 }}>Opprett som kunde</summary>
              <form action={createOrgAction} className="row" style={{ alignItems: "end", marginTop: 8 }}>
                <input type="hidden" name="lead" value={l.id} /><input type="hidden" name="back" value="/admin?fane=kunder" />
                <label className="f" style={{ flex: 2 }}>Kunde<input name="name" defaultValue={l.company || l.name} required /></label>
                <label className="f" style={{ flex: 2 }}>Administrator – e-post<input name="email" type="email" defaultValue={l.email} required /></label>
                <label className="f" style={{ flex: 1 }}>Administrator – navn<input name="owner" defaultValue={l.name} /></label>
                <label className="f" style={{ flex: 2 }}>Hjemmeside<input name="website" placeholder="sted.no" /></label>
                <input type="hidden" name="consent" value="1" />
                <button className="btn dark sm">Opprett kunde</button>
              </form>
            </details>
          ) : null}
          <form action={leadAction}><input type="hidden" name="id" value={l.id} /><input type="hidden" name="op" value="delete" /><input type="hidden" name="back" value={back} /><button className="btn line sm">Slett henvendelsen</button></form>
        </article>
      ))}
    </>
  );
}

/** Felles EAN-database (lib/catalog.ts): søk, se hva kundene har registrert, rett eller sperr en strekkode. */
async function EanDb({ q }: { q?: string }) {
  await ensureCatalogBuilt();
  const s = String(q ?? "").trim().slice(0, 80);
  const p = await db();
  const stats = (await p.query(
    `SELECT (SELECT count(DISTINCT gtin)::int FROM ean_contrib) AS codes, (SELECT count(DISTINCT org_id)::int FROM ean_contrib) AS orgs,
            (SELECT count(*)::int FROM ean_products WHERE NOT blocked) AS verified, (SELECT count(*)::int FROM ean_products WHERE blocked) AS blocked,
            (SELECT count(*)::int FROM (SELECT gtin FROM ean_contrib GROUP BY gtin HAVING count(DISTINCT name) > 1) x) AS disputed`
  )).rows[0];
  const g = shareableGtin(s);
  const gtins: string[] = g ? [g] : (await p.query(
    s ? `SELECT gtin FROM ean_contrib WHERE name ILIKE $1 OR gtin LIKE $1 GROUP BY gtin ORDER BY max(updated_at) DESC LIMIT 100`
      : `SELECT gtin FROM ean_contrib GROUP BY gtin HAVING count(DISTINCT name) > 1 ORDER BY count(*) DESC LIMIT 100`,
    s ? [`%${s.replace(/[%_\\]/g, "\\$&")}%`] : []
  )).rows.map((r) => r.gtin);
  const info = await catalogLookupMany(gtins);
  const contrib = gtins.length ? (await p.query("SELECT c.gtin, c.name, c.size, c.storage, c.category, o.name AS org FROM ean_contrib c JOIN orgs o ON o.id = c.org_id WHERE c.gtin = ANY($1) ORDER BY c.updated_at DESC", [gtins])).rows : [];
  const over = gtins.length ? (await p.query("SELECT * FROM ean_products WHERE gtin = ANY($1)", [gtins])).rows : [];
  return (
    <div className="card">
      <h3 style={{ marginTop: 0 }}>Felles EAN-database</h3>
      <p className="small muted" style={{ marginTop: 0 }}>Strekkoder kundene har koblet til varer, delt med alle kunder (bare navn, størrelse, enhet, lagertype, kategori og holdbarhet – aldri pris, leverandør eller varenummer). Forslaget er navnet flest steder bruker. En rettet strekkode går foran kundenes navn; en sperret vises ikke. {nf.format(stats.codes)} strekkoder fra {stats.orgs} kunder · {stats.verified} rettet · {stats.blocked} sperret · {stats.disputed} med ulike navn.</p>
      <form className="row" style={{ alignItems: "end", marginBottom: 12 }}><input type="hidden" name="fane" value="ean" /><label className="f" style={{ flex: 1 }}>Søk (strekkode eller navn) – tomt søk viser strekkoder med ulike navn<input name="q" defaultValue={s} /></label><button className="btn dark">Søk</button></form>
      {!gtins.length ? <p className="muted">Ingen treff.</p> : gtins.map((gt) => {
        const e = info.get(gt), o = over.find((x) => x.gtin === gt), cs = contrib.filter((c) => c.gtin === gt);
        return (
          <details key={gt} className="card" style={{ marginBottom: 8 }}>
            <summary><b translate="no">{displayGtin(gt)}</b> · {o?.blocked ? <span className="tag k-feil">sperret</span> : e ? <>{e.name}{e.size ? ` · ${e.size}` : ""} {e.verified ? <span className="tag s-ferdig">rettet</span> : null}</> : "–"} <span className="small muted">({cs.length} kunder)</span></summary>
            <table style={{ marginTop: 8 }}><thead><tr><th>Kunde</th><th>Navn</th><th>Størrelse</th><th>Lager</th><th>Kategori</th></tr></thead>
              <tbody>{cs.map((c, i) => <tr key={i}><td className="small">{c.org}</td><td className="small">{c.name}</td><td className="small">{c.size}</td><td className="small">{c.storage}</td><td className="small">{c.category}</td></tr>)}</tbody></table>
            <form action={saveEanAction} className="row" style={{ alignItems: "end", flexWrap: "wrap", gap: 8, marginTop: 8 }}>
              <input type="hidden" name="gtin" value={gt} /><input type="hidden" name="back" value={`/admin?fane=ean&q=${encodeURIComponent(s)}`} />
              <label className="f">Navn<input name="name" defaultValue={o?.name || e?.name || ""} /></label>
              <label className="f">Størrelse<input name="size" defaultValue={o?.size || e?.size || ""} style={{ width: 90 }} /></label>
              <label className="f">Enhet<input name="unit" defaultValue={o?.unit || e?.unit || ""} style={{ width: 70 }} /></label>
              <label className="f">Lager<input name="storage" defaultValue={o?.storage || e?.storage || ""} style={{ width: 90 }} /></label>
              <label className="f">Kategori<input name="category" defaultValue={o?.category || e?.category || ""} style={{ width: 120 }} /></label>
              <label className="f">Underkategori<input name="subcategory" defaultValue={o?.subcategory || e?.subcategory || ""} style={{ width: 120 }} /></label>
              <button className="btn dark sm" name="do" value="save">Lagre rettelse</button>
              <button className="btn sm" name="do" value="block">{o?.blocked ? "Opphev sperre" : "Sperr"}</button>
              {o ? <button className="btn sm" name="do" value="reset">Fjern rettelse</button> : null}
            </form>
          </details>
        );
      })}
    </div>
  );
}

async function Log({ q }: { q?: string }) {
  const s = String(q ?? "").trim().slice(0, 80);
  const p = await db();
  const rows = (await p.query(
    `SELECT a.*, o.name AS org FROM audit a LEFT JOIN orgs o ON o.id = a.org_id
      ${s ? "WHERE a.actor ILIKE $1 OR a.action ILIKE $1 OR a.detail ILIKE $1 OR o.name ILIKE $1" : ""} ORDER BY a.created_at DESC LIMIT 300`,
    s ? [`%${s}%`] : []
  )).rows;
  return (
    <div className="card">
      <form className="row" style={{ alignItems: "end", marginBottom: 12 }}><input type="hidden" name="fane" value="logg" /><label className="f" style={{ flex: 1 }}>Søk (bruker, handling, kunde)<input name="q" defaultValue={s} /></label><button className="btn dark">Søk</button></form>
      <div style={{ overflowX: "auto" }}><table>
        <thead><tr><th>Tid</th><th>Hvem</th><th>Kunde</th><th>Hendelse</th></tr></thead>
        <tbody>{rows.map((a) => <tr key={a.id}><td className="small" style={{ whiteSpace: "nowrap" }}>{dt(a.created_at)}</td><td className="small">{a.actor ?? "–"}</td><td className="small">{a.org ?? ""}</td><td className="small">{a.action}{a.detail ? ` – ${a.detail}` : ""}</td></tr>)}</tbody>
      </table></div>
      <p className="small muted">Viser de siste 300 hendelsene: innlogginger, mislykkede innlogginger, endringer i oppsett, brukere, fakturaer og kunder.</p>
    </div>
  );
}

async function Setup({ email }: { email: string }) {
  const p = await db();
  const t0 = Date.now();
  const size = (await p.query("SELECT pg_size_pretty(pg_database_size(current_database())) AS s, (SELECT count(*)::int FROM docs) AS docs, (SELECT coalesce(sum(size),0)::bigint FROM files) AS files")).rows[0];
  const ms = Date.now() - t0;
  const Pill = ({ ok, on = "Satt opp", off = "Ikke satt opp" }: { ok: boolean; on?: string; off?: string }) => <span className={`tag ${ok ? "s-ferdig" : "k-feil"}`}>{ok ? on : off}</span>;
  return (
    <>
      <div className="card">
        <h3 style={{ marginTop: 0 }}>Tjenester</h3>
        <table><tbody>
          <tr><td>Versjon som kjører</td><td><code>{(process.env.RENDER_GIT_COMMIT ?? "lokal").slice(0, 7)}</code></td></tr>
          <tr><td>Database</td><td><Pill ok on="OK" /> {ms} ms · {size.s} · {nf.format(size.docs)} dokumenter · filer {nf.format(Math.round(Number(size.files) / 1024 / 1024))} MB</td></tr>
          <tr><td>E-post (Resend)</td><td><Pill ok={mailEnabled()} /> {process.env.MAIL_FROM ?? ""}</td></tr>
          <tr><td>Logg inn med Google</td><td><Pill ok={googleEnabled()} /></td></tr>
          <tr><td>Tripletex</td><td><Pill ok={tripletexConfigured()} on={process.env.TRIPLETEX_ENV === "prod" ? "Produksjon" : "Testmiljø"} /></td></tr>
          <tr><td>Planday</td><td><Pill ok={plandayConfigured()} on="Satt opp" /></td></tr>
          <tr><td>Claude (fakturalesing og oversettelse)</td><td><Pill ok={aiTranslateEnabled()} /></td></tr>
          <tr><td>Henvendelser sendes til</td><td>{process.env.LEADS_EMAIL || process.env.ADMIN_EMAIL || "–"}</td></tr>
          <tr><td>Selskap i bunntekst og personvern</td><td>{process.env.LEGAL_ENTITY ? `${process.env.LEGAL_ENTITY}${process.env.LEGAL_ORGNR ? ` (${process.env.LEGAL_ORGNR})` : ""}` : <Pill ok={false} off="Mangler (LEGAL_ENTITY)" />}</td></tr>
        </tbody></table>
        <p className="small muted">Viser bare om tjenestene er satt opp – aldri nøkler eller hemmeligheter. Endres under Environment i Render.</p>
      </div>
      <div className="card">
        <h3 style={{ marginTop: 0, marginBottom: 12 }}>Test e-post</h3>
        <form action={testMailAction} className="row" style={{ alignItems: "end" }}>
          <input type="hidden" name="back" value="/admin?fane=oppsett" />
          <label className="f" style={{ flex: 1 }}>Send test til<input name="to" type="email" defaultValue={email} /></label>
          <button className="btn dark" disabled={!mailEnabled()}>Send test</button>
        </form>
      </div>
    </>
  );
}
