"use client";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { CameraHandle } from "./camera";
import "./skann.css";

// Nettleserskanneren (restoq.no/skann): skann strekkoder med mobilkameraet til varetelling, avskrivning og
// kobling av strekkoder til varer. Bruker samme API og samme kobling (QR-kode, enhetstoken) som skanner-appen.

export const TOKEN_KEY = "restoq.skann.token";

type Item = { id: string; name: string; itemNo: string; supplierName: string; unit: string; storage: string | null; gtin: string | null; gtinAlt: string[] };
type Me = {
  user: { name: string; email: string }; org: { name: string }; device: { name: string };
  brand: { head: string; accent: string; name?: string }; canWrite: boolean; canManage: boolean; today: string;
  wasteReasons: { reason: string; type: string }[];
};
type Parsed = { kind: string; gtin: string | null; checkOk: boolean; expiry: string | null; lot: string | null };
type Catalog = { gtin: string; name: string; size: string; unit: string; storage: string; category: string; subcategory: string; shelfDays: number | null; places: number; verified: boolean };
type Lookup = { parsed: Parsed; item: Item | null; matches: Item[]; stock: { onHand: number; unit: string; expiry: string | null } | null; warning: string | null; catalog?: Catalog | null };
type Mode = "telling" | "svinn" | "sok";

class ApiError extends Error { constructor(message: string, public status: number, public body: Record<string, unknown>) { super(message); } }

const readToken = () => { try { return localStorage.getItem(TOKEN_KEY); } catch { return null; } };
const opId = () => (typeof crypto !== "undefined" && "randomUUID" in crypto ? crypto.randomUUID() : `op-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`);
const fmtNum = (n: number) => String(Math.round(n * 1000) / 1000).replace(".", ",");
const parseNum = (s: string) => { const n = Number(s.replace(/\s/g, "").replace(",", ".")); return s.trim() !== "" && Number.isFinite(n) ? n : null; };
const fmtDate = (s: string | null) => (s ? s.split("-").reverse().join(".") : "");
const norm = (s: string) => s.toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "");

export function Scanner() {
  const [token, setToken] = useState<string | null | undefined>(undefined);
  const [me, setMe] = useState<Me | null>(null);
  const [fatal, setFatal] = useState<string | null>(null);
  const [mode, setMode] = useState<Mode>("telling");
  const [camOn, setCamOn] = useState(false);
  const [camErr, setCamErr] = useState<string | null>(null);
  const [manual, setManual] = useState("");
  const [code, setCode] = useState<string | null>(null);
  const [res, setRes] = useState<Lookup | null>(null);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [items, setItems] = useState<Item[] | null>(null);
  const videoRef = useRef<HTMLVideoElement>(null);
  const camRef = useRef<CameraHandle | null>(null);
  const holdRef = useRef(false); // et resultat vises: ikke les nye koder før brukeren går videre

  const api = useCallback(async (method: string, path: string, body?: unknown) => {
    const t = readToken();
    const r = await fetch(path, { method, headers: { Authorization: `Bearer ${t}`, ...(body ? { "Content-Type": "application/json" } : {}) }, body: body ? JSON.stringify(body) : undefined, cache: "no-store" });
    const j = (await r.json().catch(() => ({}))) as Record<string, unknown>;
    if (r.status === 401) { try { localStorage.removeItem(TOKEN_KEY); } catch { /* */ } setToken(null); }
    if (!r.ok) throw new ApiError(String(j.message || "Noe gikk galt. Prøv igjen."), r.status, j);
    return j;
  }, []);

  useEffect(() => { setToken(readToken()); }, []);
  useEffect(() => {
    if (!token) return;
    api("GET", "/api/scan/me").then((j) => setMe(j as unknown as Me)).catch((e) => setFatal(e.message));
  }, [token, api]);

  const stopCam = useCallback(() => { camRef.current?.stop(); camRef.current = null; setCamOn(false); }, []);
  useEffect(() => () => camRef.current?.stop(), []);

  const lookup = useCallback(async (raw: string) => {
    const c = raw.trim();
    if (!c) return;
    holdRef.current = true;
    setCode(c); setRes(null); setMsg(null); setBusy(true);
    if (navigator.vibrate) navigator.vibrate(60);
    try { setRes((await api("GET", `/api/scan/lookup?code=${encodeURIComponent(c)}`)) as unknown as Lookup); }
    catch (e) { setMsg({ ok: false, text: (e as Error).message }); }
    finally { setBusy(false); }
  }, [api]);

  const startCam = async () => {
    setCamErr(null);
    if (!navigator.mediaDevices?.getUserMedia) { setCamErr("Nettleseren gir ikke tilgang til kameraet. Åpne siden i Safari eller Chrome, eller skriv inn koden."); return; }
    try {
      const { startCamera } = await import("./camera");
      if (!videoRef.current) return;
      camRef.current = await startCamera(videoRef.current, (c) => { if (!holdRef.current) lookup(c); });
      setCamOn(true);
    } catch (e) {
      const n = (e as { name?: string }).name;
      setCamErr(n === "NotAllowedError" ? "Kameraet er ikke tillatt. Gi siden tilgang til kameraet i nettleserens innstillinger, og prøv igjen." : "Kunne ikke starte kameraet. Skriv inn koden i feltet under.");
    }
  };

  const next = () => { setCode(null); setRes(null); setMsg(null); holdRef.current = false; };

  const loadItems = useCallback(async () => {
    if (items) return items;
    const j = await api("GET", "/api/scan/items");
    const list = (j.items as Item[]) || [];
    setItems(list);
    return list;
  }, [api, items]);

  const logout = async () => {
    stopCam();
    try { await api("DELETE", "/api/scan/me"); } catch { /* koblingen kan alt være fjernet */ }
    try { localStorage.removeItem(TOKEN_KEY); } catch { /* */ }
    setToken(null); setMe(null);
  };

  if (token === undefined) return <div className="skann"><div className="sk-center">Laster …</div></div>;
  if (!token) return <NotPaired />;
  if (fatal) return <div className="skann"><div className="sk-center"><p>{fatal}</p><button className="sk-btn" onClick={logout}>Koble fra og start på nytt</button></div></div>;
  if (!me) return <div className="skann"><div className="sk-center">Kobler til Restoq …</div></div>;

  const style = { "--sk-head": me.brand.head || "#141A18", "--sk-accent": me.brand.accent || "#D2372B" } as React.CSSProperties;

  return (
    <div className="skann" style={style}>
      <header className="sk-head">
        <div><b>{me.brand.name || me.org.name}</b><span>{me.user.name}</span></div>
        <button className="sk-link" onClick={logout}>Koble fra</button>
      </header>

      <nav className="sk-modes" aria-label="Hva vil du gjøre?">
        {([["telling", "Telling"], ["svinn", "Avskrivning"], ["sok", "Slå opp"]] as [Mode, string][]).map(([m, l]) => (
          <button key={m} className={mode === m ? "on" : ""} aria-pressed={mode === m} onClick={() => setMode(m)}>{l}</button>
        ))}
      </nav>
      {!me.canWrite && mode !== "sok" ? <p className="sk-note">Du har bare lesetilgang i Restoq, så du kan slå opp varer, men ikke registrere.</p> : null}

      <section className="sk-cam">
        <video ref={videoRef} playsInline muted className={camOn ? "" : "off"} />
        {camOn ? <div className="sk-aim" aria-hidden /> : null}
        {!camOn ? <button className="sk-btn big" onClick={startCam}>Start kamera</button> : <button className="sk-link sk-camstop" onClick={stopCam}>Stopp kamera</button>}
      </section>
      {camErr ? <p className="sk-note bad">{camErr}</p> : null}

      <form className="sk-manual" onSubmit={(e) => { e.preventDefault(); lookup(manual); setManual(""); }}>
        <input inputMode="numeric" autoComplete="off" placeholder="Eller skriv inn strekkoden" value={manual} onChange={(e) => setManual(e.target.value)} aria-label="Strekkode" />
        <button className="sk-btn" type="submit" disabled={!manual.trim()}>Søk</button>
      </form>

      {code ? (
        <section className="sk-result" aria-live="polite">
          <div className="sk-code">Strekkode <b>{res?.parsed.gtin || code}</b>{res?.parsed.expiry ? <> · best før {fmtDate(res.parsed.expiry)}</> : null}</div>
          {busy && !res ? <p className="muted">Slår opp …</p> : null}
          {res?.warning ? <p className="sk-note bad">{res.warning}</p> : null}
          {res && res.item ? (
            <ItemCard item={res.item} stock={res.stock}>
              {mode === "telling" && me.canWrite ? <CountForm key={res.item.id + code} item={res.item} code={code} expiry={res.parsed.expiry} api={api} onDone={(t) => setMsg({ ok: true, text: t })} /> : null}
              {mode === "svinn" && me.canWrite ? <WasteForm key={res.item.id + code} item={res.item} code={code} reasons={me.wasteReasons} api={api} onDone={(t) => setMsg({ ok: true, text: t })} /> : null}
            </ItemCard>
          ) : null}
          {res && !res.item && res.matches.length ? (
            <div>
              <p>Strekkoden er koblet til flere varer. Velg riktig vare:</p>
              {res.matches.map((m) => <button key={m.id} className="sk-pick" onClick={() => setRes({ ...res, item: m, matches: [] })}>{m.name}<span>{m.supplierName}{m.itemNo ? ` · ${m.itemNo}` : ""}</span></button>)}
            </div>
          ) : null}
          {res && !res.item && !res.matches.length && !res.warning ? (
            <LinkForm code={res.parsed.gtin || code} catalog={res.catalog ?? null} canWrite={me.canWrite} canManage={me.canManage} loadItems={loadItems} api={api}
              onLinked={(it) => { setItems(null); setRes({ ...res, item: it }); setMsg({ ok: true, text: `Strekkoden er koblet til ${it.name}.` }); }} />
          ) : null}
          {msg ? <p className={`sk-note ${msg.ok ? "good" : "bad"}`}>{msg.text}</p> : null}
          <button className="sk-btn big" onClick={next}>Skann neste</button>
        </section>
      ) : null}
    </div>
  );
}

function ItemCard({ item, stock, children }: { item: Item; stock: Lookup["stock"]; children?: React.ReactNode }) {
  return (
    <div className="sk-item">
      <h2>{item.name}</h2>
      <div className="muted">{item.supplierName}{item.itemNo ? ` · varenr. ${item.itemNo}` : ""}{item.storage ? ` · ${item.storage}` : ""}</div>
      {stock ? <div className="sk-stock">Beregnet beholdning: <b>{fmtNum(stock.onHand)} {stock.unit}</b>{stock.expiry ? <> · tidligste dato {fmtDate(stock.expiry)}</> : null}</div> : null}
      {children}
    </div>
  );
}

type Api = (method: string, path: string, body?: unknown) => Promise<Record<string, unknown>>;

function CountForm({ item, code, expiry, api, onDone }: { item: Item; code: string; expiry: string | null; api: Api; onDone: (t: string) => void }) {
  const [qty, setQty] = useState("");
  const [setMode, setSetMode] = useState(false);
  const [askStart, setAskStart] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState(false);
  const idRef = useRef(opId());

  const send = async (start: boolean) => {
    const q = parseNum(qty);
    if (q == null || q < 0) { setErr("Skriv inn antall."); return; }
    setBusy(true); setErr(null);
    try {
      const j = await api("POST", "/api/scan/count", { opId: idRef.current, itemId: item.id, code, qty: q, mode: setMode ? "set" : "add", ...(expiry ? { expiry } : {}), ...(start ? { start: true } : {}) });
      setDone(true); setAskStart(false);
      onDone(`${j.started ? "Ny telling startet. " : ""}Talt: ${fmtNum(Number(j.qty))} ${item.unit}${!setMode && Number(j.previousQty) ? ` (var ${fmtNum(Number(j.previousQty))})` : ""}.`);
    } catch (e) {
      if (e instanceof ApiError && e.body.error === "no_open_count") { idRef.current = opId(); setAskStart(true); }
      else setErr((e as Error).message);
    } finally { setBusy(false); }
  };

  if (done) return null;
  return (
    <form className="sk-form" onSubmit={(e) => { e.preventDefault(); send(false); }}>
      <label>Antall ({item.unit})<input inputMode="decimal" autoFocus value={qty} onChange={(e) => setQty(e.target.value)} /></label>
      <label className="sk-check"><input type="checkbox" checked={setMode} onChange={(e) => setSetMode(e.target.checked)} /> Erstatt det som er talt fra før (ellers legges det til)</label>
      {askStart ? (
        <div className="sk-note">Ingen varetelling er påbegynt. Vil du starte en ny telling med dagens dato?
          <div className="sk-row"><button type="button" className="sk-btn" disabled={busy} onClick={() => send(true)}>Start telling og registrer</button><button type="button" className="sk-link" onClick={() => setAskStart(false)}>Avbryt</button></div>
        </div>
      ) : <button className="sk-btn accent" disabled={busy}>{busy ? "Lagrer …" : "Registrer"}</button>}
      {err ? <p className="sk-note bad">{err}</p> : null}
    </form>
  );
}

function WasteForm({ item, code, reasons, api, onDone }: { item: Item; code: string; reasons: Me["wasteReasons"]; api: Api; onDone: (t: string) => void }) {
  const [qty, setQty] = useState("");
  const [reason, setReason] = useState("");
  const [comment, setComment] = useState("");
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState(false);
  const idRef = useRef(opId());

  const send = async () => {
    const q = parseNum(qty);
    if (q == null || q <= 0) { setErr("Skriv inn antall."); return; }
    if (!reason) { setErr("Velg årsak."); return; }
    setBusy(true); setErr(null);
    try {
      await api("POST", "/api/scan/waste", { opId: idRef.current, itemId: item.id, code, qty: q, reason, ...(comment.trim() ? { comment: comment.trim() } : {}) });
      setDone(true);
      onDone(`Avskrevet: ${fmtNum(q)} ${item.unit} (${reason}).`);
    } catch (e) { setErr((e as Error).message); } finally { setBusy(false); }
  };

  if (done) return null;
  return (
    <form className="sk-form" onSubmit={(e) => { e.preventDefault(); send(); }}>
      <label>Antall ({item.unit})<input inputMode="decimal" autoFocus value={qty} onChange={(e) => setQty(e.target.value)} /></label>
      <label>Årsak<select value={reason} onChange={(e) => setReason(e.target.value)}><option value="">Velg …</option>{reasons.map((r) => <option key={r.reason} value={r.reason}>{r.reason}</option>)}</select></label>
      <label>Kommentar (valgfritt)<input value={comment} onChange={(e) => setComment(e.target.value)} /></label>
      <button className="sk-btn accent" disabled={busy}>{busy ? "Lagrer …" : "Avskriv"}</button>
      {err ? <p className="sk-note bad">{err}</p> : null}
    </form>
  );
}

function LinkForm({ code, catalog, canWrite, canManage, loadItems, api, onLinked }: { code: string; catalog: Catalog | null; canWrite: boolean; canManage: boolean; loadItems: () => Promise<Item[]>; api: Api; onLinked: (it: Item) => void }) {
  const [open, setOpen] = useState(false);
  const [all, setAll] = useState<Item[]>([]);
  const [q, setQ] = useState("");
  const [pick, setPick] = useState<Item | null>(null);
  const [conflict, setConflict] = useState<string | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const hits = useMemo(() => {
    const words = norm(q).split(/\s+/).filter(Boolean);
    if (!words.length && catalog) {
      // Forslag ut fra navnet i den felles EAN-databasen: varer som har minst halvparten av ordene
      const cw = norm(catalog.name).split(/\s+/).filter((w) => w.length >= 3 && !/^\d/.test(w));
      if (!cw.length) return [];
      return all.map((i) => ({ i, n: cw.filter((w) => norm(i.name).includes(w)).length })).filter((x) => x.n >= Math.ceil(cw.length / 2)).sort((a, b) => b.n - a.n).slice(0, 8).map((x) => x.i);
    }
    if (!words.length) return [];
    return all.filter((i) => { const h = norm(`${i.name} ${i.itemNo} ${i.supplierName}`); return words.every((w) => h.includes(w)); }).slice(0, 30);
  }, [all, q]);

  const known = catalog ? (
    <div className="sk-cat">
      <div className="small muted">Kjent i Restoqs felles EAN-database{catalog.verified ? " (kontrollert)" : catalog.places > 1 ? ` (${catalog.places} steder)` : ""}:</div>
      <b>{catalog.name}</b>
      <div className="small muted">{[catalog.size, catalog.storage, [catalog.category, catalog.subcategory].filter(Boolean).join(" › ")].filter(Boolean).join(" · ")}</div>
    </div>
  ) : null;
  const create = async () => {
    if (!catalog) return;
    setBusy(true); setErr(null);
    try {
      const j = await api("POST", "/api/scan/items", { opId: opId(), name: catalog.name, code, unit: catalog.unit || "stk", storage: catalog.storage, category: catalog.category, subcategory: catalog.subcategory, shelfDays: catalog.shelfDays });
      onLinked(j.item as Item);
    } catch (e) { setErr((e as Error).message); } finally { setBusy(false); }
  };

  if (!canWrite) return <>{known}<p className="sk-note">Strekkoden er ikke koblet til noen vare. Be noen med registreringstilgang koble den.</p></>;
  if (!open) return (
    <div>{known}<p>Strekkoden er ikke koblet til noen vare hos dere ennå.</p>
      <button className="sk-btn accent" onClick={async () => { setOpen(true); try { setAll(await loadItems()); } catch (e) { setErr((e as Error).message); } }}>Koble til en vare</button></div>
  );

  const link = async (move: boolean) => {
    if (!pick) return;
    setBusy(true); setErr(null);
    try {
      const j = await api("POST", "/api/scan/link", { opId: opId(), code, itemId: pick.id, ...(move ? { move: true } : {}) });
      onLinked(j.item as Item);
    } catch (e) {
      if (e instanceof ApiError && e.status === 409) setConflict(e.message);
      else setErr((e as Error).message);
    } finally { setBusy(false); }
  };

  return (
    <div className="sk-link-form">
      {!pick ? (
        <>
          <label>Søk etter varen<input autoFocus value={q} onChange={(e) => setQ(e.target.value)} placeholder="Navn, varenummer eller leverandør" /></label>
          {known}
          {!q && hits.length ? <p className="small muted">Kan det være en av disse?</p> : null}
          {q && !hits.length ? <p className="muted">Ingen treff.{canManage && !catalog ? " Nye varer legges inn i Restoq under Varer." : ""}</p> : null}
          {hits.map((i) => <button key={i.id} className="sk-pick" onClick={() => setPick(i)}>{i.name}<span>{i.supplierName}{i.itemNo ? ` · ${i.itemNo}` : ""}{i.gtin ? " · har strekkode" : ""}</span></button>)}
          {catalog && canManage ? <div className="sk-row"><button className="sk-btn" disabled={busy} onClick={create}>{busy ? "Legger inn …" : `Legg inn som ny vare: ${catalog.name}`}</button></div> : null}
          {catalog && !canManage ? <p className="small muted">Finnes ikke varen hos dere, kan administratoren legge den inn fra skanneren.</p> : null}
        </>
      ) : (
        <div className="sk-confirm">
          <p>Koble strekkoden <b>{code}</b> til <b>{pick.name}</b> ({pick.supplierName})?</p>
          {pick.gtin ? <p className="muted small">Varen har strekkode fra før. Denne legges til som en ekstra kode (f.eks. kartong eller enkeltpakning).</p> : null}
          {conflict ? (
            <div className="sk-note bad">{conflict}{canManage ? <div className="sk-row"><button className="sk-btn" disabled={busy} onClick={() => link(true)}>Flytt strekkoden hit</button></div> : <div>Bare administrator kan flytte en strekkode.</div>}</div>
          ) : (
            <div className="sk-row"><button className="sk-btn accent" disabled={busy} onClick={() => link(false)}>{busy ? "Kobler …" : "Ja, koble"}</button><button className="sk-link" onClick={() => { setPick(null); setConflict(null); }}>Velg en annen</button></div>
          )}
        </div>
      )}
      {err ? <p className="sk-note bad">{err}</p> : null}
    </div>
  );
}

function NotPaired() {
  return (
    <div className="skann">
      <div className="sk-center sk-intro">
        <h1>Skann med mobilkameraet</h1>
        <p>Koble telefonen til Restoq først:</p>
        <ol>
          <li>Logg inn i Restoq på PC-en og gå til <b>Dispo</b>.</li>
          <li>Trykk <b>📱 Skanner</b> og <b>Vis QR-kode for å koble telefonen</b>.</li>
          <li>Skann QR-koden med kameraet på telefonen og velg <b>Bruk nettleserskanneren</b>.</li>
        </ol>
        <p className="muted small">Har du koden som tekst, kan du skrive den inn her:</p>
        <PairForm />
      </div>
    </div>
  );
}

/** Bytter engangskoden (fra QR-koden i Restoq) mot et enhetstoken for denne nettleseren. */
export function PairForm({ initial = "", auto = false }: { initial?: string; auto?: boolean }) {
  const [code, setCode] = useState(initial);
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const pair = async () => {
    setBusy(true); setErr(null);
    try {
      const ua = navigator.userAgent;
      const dev = /iPhone/.test(ua) ? "iPhone" : /iPad/.test(ua) ? "iPad" : /Android/.test(ua) ? "Android" : "Nettleser";
      const r = await fetch("/api/scan/pair", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ code, deviceName: `${dev} (nettleser)` }) });
      const j = await r.json().catch(() => ({}));
      if (!r.ok || !j.token) throw new Error(j.message || "Kunne ikke koble til.");
      localStorage.setItem(TOKEN_KEY, j.token);
      window.location.replace("/skann");
    } catch (e) { setErr((e as Error).message); setBusy(false); }
  };
  return (
    <form className="sk-pair" onSubmit={(e) => { e.preventDefault(); pair(); }}>
      {!auto ? <input value={code} onChange={(e) => setCode(e.target.value)} placeholder="XXXX-XXXX-XX" autoCapitalize="characters" autoComplete="off" aria-label="Kode" /> : null}
      <button className="sk-btn accent big" disabled={busy || code.replace(/[^A-Za-z0-9]/g, "").length !== 10}>{busy ? "Kobler til …" : auto ? "Bruk nettleserskanneren" : "Koble til"}</button>
      {err ? <p className="sk-note bad">{err}</p> : null}
    </form>
  );
}
