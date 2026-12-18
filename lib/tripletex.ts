// Tripletex API v2 (https://developer.tripletex.no).
// Restoq er en kommersiell integrasjon: Restoq har ett consumerToken (søkes om hos Tripletex),
// og hver kunde lager et employeeToken i sin Tripletex (Brukerinnstillinger → API-tilgang).
// Alternativt kan kunden lime inn et JWT/API-token (Selskap → API-tokens, «tlxr_…»), se isTripletexJwt().
// Øktnøkkel: PUT /token/session/:create?consumerToken&employeeToken&expirationDate,
// brukes som passord i Basic Auth med brukernavn 0. Gjelder til midnatt på utløpsdatoen.
import { demoTripletex, DemoTripletexError } from "./tripletex-demo";
import { db } from "./db";
import { decrypt, encrypt } from "./crypto";
import { guardWrite } from "./write-guard";

export type TtxEnv = "test" | "prod";
const globalEnv = (): TtxEnv => (process.env.TRIPLETEX_ENV === "prod" ? "prod" : "test");
/** Adresse for et miljø. TRIPLETEX_BASE overstyrer bare serverens eget miljø (TRIPLETEX_ENV). */
export const baseFor = (env: TtxEnv) =>
  ((env === globalEnv() && process.env.TRIPLETEX_BASE) || (env === "prod" ? "https://tripletex.no/v2" : "https://api-test.tripletex.tech/v2")).replace(/\/$/, "");
export const tripletexBase = () => baseFor(globalEnv());
/** Økt mot Tripletex: øktnøkkel og adressen til miljøet kunden er koblet til. */
type Sess = { token: string; base: string };
/** Kundens miljø og consumer token. En kunde med egen testkonto (api-test.tripletex.tech) har sitt eget consumer token. */
type Ctx = { base: string; consumerToken?: string };
// eslint-disable-next-line @typescript-eslint/no-explicit-any
function ctxFromInfo(info: any): Ctx {
  const env: TtxEnv = info?.env === "prod" || info?.env === "test" ? info.env : globalEnv();
  let consumerToken = process.env.TRIPLETEX_CONSUMER_TOKEN;
  if (info?.ck) { try { consumerToken = decrypt(info.ck); } catch {} }
  return { base: baseFor(env), consumerToken };
}
// SECRET_KEY trengs alltid (kryptering); consumerToken bare for employee tokens, ikke for JWT/API-tokens.
export const tripletexConfigured = () => (process.env.SECRET_KEY ?? "").length >= 32;
const secretKeyOk = () => (process.env.SECRET_KEY ?? "").length >= 32;

export class TripletexError extends Error {
  constructor(message: string, public status = 0) {
    super(message);
  }
}

const isoDate = (d: Date) => d.toISOString().slice(0, 10);

/**
 * Tripletex har to slags nøkler:
 *  - employee token (Min profil → API-tilgang): brukes sammen med Restoqs consumerToken.
 *  - JWT/refresh-token (Selskap → API-tokens, starter med «tlxr_»): for interne integrasjoner,
 *    krever ikke consumerToken. Byttes inn via POST /token/session/:createFromRefreshToken.
 */
export function isTripletexJwt(token: string): boolean {
  const t = token.trim();
  if (t.startsWith("tlxr_")) return true;
  const head = t.split(".")[0];
  try {
    const h = JSON.parse(Buffer.from(head.replace(/-/g, "+").replace(/_/g, "/"), "base64").toString("utf8"));
    return typeof h?.typ === "string" && h.typ.includes("jwt");
  } catch {
    return false;
  }
}

async function createSessionFromJwt(refreshToken: string, base: string): Promise<{ token: string; expires: string }> {
  // Tripletex tillater maks 28800 s (8 t) for økter fra API-token. sessionFor() cacher økten i minnet i 7 t.
  const res = await fetch(`${base}/token/session/:createFromRefreshToken`, {
    method: "POST",
    headers: { "Content-Type": "application/json", Accept: "application/json" },
    body: JSON.stringify({ refreshToken, ttlSeconds: 28800 }),
    signal: AbortSignal.timeout(20_000),
  });
  if (!res.ok) {
    const detail = await res.text().catch(() => "");
    console.error("Tripletex createFromRefreshToken", res.status, detail.slice(0, 500));
    throw new TripletexError(
      res.status === 401 || res.status === 403
        ? "Tripletex godtok ikke API-tokenet. Sjekk at det ikke er slettet, at modulen «Integrasjoner» er aktiv, og at serveren peker mot riktig miljø (produksjon/test)."
        : `Tripletex svarte ${res.status} ved innlogging med API-token.`,
      res.status
    );
  }
  const j = (await res.json()) as { token?: string; value?: { token?: string } };
  const token = j.token ?? j.value?.token;
  if (!token) throw new TripletexError("Tripletex sendte ingen øktnøkkel.");
  // DATE-kolonnen kan ikke holde 8 t; lagres som i dag, så DB-cachen aldri gjenbrukes for JWT.
  return { token, expires: isoDate(new Date()) };
}

async function createSession(employeeToken: string, ctx: Ctx): Promise<{ token: string; expires: string }> {
  if (isTripletexJwt(employeeToken)) return createSessionFromJwt(employeeToken.trim(), ctx.base);
  if (!ctx.consumerToken)
    throw new TripletexError("Restoq har ikke consumer token fra Tripletex ennå. Bruk en testkonto fra api-test.tripletex.tech (lim inn begge nøklene), eller et API-token fra Tripletex (Selskap → API-tokens).");
  const expires = isoDate(new Date(Date.now() + 2 * 864e5));
  const q = new URLSearchParams({ consumerToken: ctx.consumerToken, employeeToken, expirationDate: expires });
  const res = await fetch(`${ctx.base}/token/session/:create?${q}`, { method: "PUT", signal: AbortSignal.timeout(20_000) });
  if (!res.ok) throw new TripletexError(res.status === 403 || res.status === 401 ? "Tripletex godtok ikke nøkkelen. Sjekk at API-nøkkelen er laget for Restoq og ikke er slettet." : `Tripletex svarte ${res.status} ved innlogging.`, res.status);
  const j = (await res.json()) as { value?: { token?: string } };
  if (!j.value?.token) throw new TripletexError("Tripletex sendte ingen øktnøkkel.");
  return { token: j.value.token, expires };
}

/**
 * Lagrer kundens employeeToken kryptert og tester det.
 * opts.consumerToken: kunden bruker en egen testkonto fra api-test.tripletex.tech (begge nøklene følger med
 * kontoen). Da kobles kunden alltid mot testmiljøet, uansett TRIPLETEX_ENV, og consumer token lagres kryptert.
 */
export async function connectTripletex(orgId: number, employeeToken: string, opts: { consumerToken?: string } = {}) {
  if (!secretKeyOk()) throw new TripletexError("Tripletex-koblingen er ikke satt opp på serveren (SECRET_KEY mangler).");
  const own = (opts.consumerToken ?? "").trim();
  const env: TtxEnv = own ? "test" : globalEnv();
  const ctx: Ctx = own ? { base: baseFor("test"), consumerToken: own } : ctxFromInfo({ env });
  const s = await createSession(employeeToken.trim(), ctx);
  const sess: Sess = { token: s.token, base: ctx.base };
  if (isTripletexJwt(employeeToken)) jwtSessions.set(orgId, { ...sess, until: Date.now() + 7 * 3600e3 });
  const who = await rawCall(sess, "GET", "/token/session/>whoAmI");
  let companyName: string | null = null;
  try { const c = await rawCall(sess, "GET", `/company/${who?.value?.company?.id ?? who?.value?.companyId}?fields=name,organizationNumber`); companyName = c?.value?.name ?? null; } catch {}
  const p = await db();
  const info = { tokenType: isTripletexJwt(employeeToken) ? "jwt" : "employee", env, ...(own ? { ck: encrypt(own), ownTestAccount: true } : {}), companyId: who?.value?.company?.id ?? who?.value?.companyId ?? null, companyName, employee: who?.value?.employee?.id ?? null, connectedAt: new Date().toISOString() };
  await p.query(
    `INSERT INTO integrations (org_id, provider, secret, info, session_token, session_expires) VALUES ($1, 'tripletex', $2, $3, $4, $5)
     ON CONFLICT (org_id, provider) DO UPDATE SET secret = EXCLUDED.secret, info = EXCLUDED.info, session_token = EXCLUDED.session_token, session_expires = EXCLUDED.session_expires`,
    [orgId, encrypt(employeeToken.trim()), JSON.stringify(info), encrypt(s.token), s.expires]
  );
  return info;
}

export async function tripletexStatus(orgId: number) {
  const p = await db();
  const r = (await p.query("SELECT info, created_at FROM integrations WHERE org_id = $1 AND provider = 'tripletex'", [orgId])).rows[0];
  // consumer token (ck) sendes aldri til nettleseren
  const info = r?.info ? { ...r.info, ck: undefined } : null;
  return { available: secretKeyOk(), connected: !!r, env: (r?.info?.env as TtxEnv | undefined) ?? globalEnv(), serverEnv: globalEnv(), hasConsumerToken: !!process.env.TRIPLETEX_CONSUMER_TOKEN, info };
}

export async function disconnectTripletex(orgId: number) {
  const p = await db();
  await p.query("DELETE FROM integrations WHERE org_id = $1 AND provider = 'tripletex'", [orgId]);
}

const jwtSessions = new Map<number, Sess & { until: number }>();

async function sessionFor(orgId: number): Promise<Sess> {
  if (!secretKeyOk()) throw new TripletexError("Tripletex-koblingen er ikke satt opp på serveren (SECRET_KEY).");
  const p = await db();
  const r = (await p.query("SELECT secret, info, session_token, session_expires FROM integrations WHERE org_id = $1 AND provider = 'tripletex'", [orgId])).rows[0];
  if (!r) throw new TripletexError("Regnskap er ikke koblet til. Leder kobler til under Innstillinger → Regnskap.");
  // Demokunden: simulert regnskap (tripletex-demo.ts), ingen kall til Tripletex
  if (r.info?.demo) return { token: "demo", base: `demo:${orgId}` };
  const secret = decrypt(r.secret);
  const ctx = ctxFromInfo(r.info);
  if (isTripletexJwt(secret)) {
    const c = jwtSessions.get(orgId);
    if (c && c.until > Date.now() && c.base === ctx.base) return { token: c.token, base: c.base };
    const s = await createSession(secret, ctx);
    jwtSessions.set(orgId, { token: s.token, base: ctx.base, until: Date.now() + 7 * 3600e3 });
    return { token: s.token, base: ctx.base };
  }
  const today = isoDate(new Date());
  if (r.session_token && r.session_expires && isoDate(new Date(r.session_expires)) > today) return { token: decrypt(r.session_token), base: ctx.base };
  const s = await createSession(secret, ctx);
  await p.query("UPDATE integrations SET session_token = $2, session_expires = $3 WHERE org_id = $1 AND provider = 'tripletex'", [orgId, encrypt(s.token), s.expires]);
  return { token: s.token, base: ctx.base };
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
async function rawCall(sess: Sess, method: string, path: string, body?: BodyInit, headers: Record<string, string> = {}): Promise<any> {
  if (sess.base.startsWith("demo:")) {
    try { return await demoTripletex(Number(sess.base.slice(5)), method, path); }
    catch (e) { throw new TripletexError(e instanceof Error ? e.message : "Feil i det simulerte regnskapet.", e instanceof DemoTripletexError ? e.status : 400); }
  }
  const res = await fetch(`${sess.base}${path}`, {
    method,
    headers: { Authorization: "Basic " + Buffer.from(`0:${sess.token}`).toString("base64"), Accept: "application/json", ...headers },
    body,
    signal: AbortSignal.timeout(60_000),
  });
  const text = await res.text();
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  let j: any = null;
  try {
    j = text ? JSON.parse(text) : null;
  } catch {}
  if (!res.ok) {
    const msg = j?.validationMessages?.map((v: { message: string }) => v.message).join("; ") || j?.message || `HTTP ${res.status}`;
    throw new TripletexError(`Tripletex: ${msg}`, res.status);
  }
  return j;
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
export async function ttx(orgId: number, method: string, path: string, body?: BodyInit, headers?: Record<string, string>): Promise<any> {
  await guardWrite("Tripletex", method, path); // skriving bare etter bekreftelse med passord
  return rawCall(await sessionFor(orgId), method, path, body, headers);
}

/** Laster opp faktura/pakkseddel (PDF, PNG, JPEG, TIFF eller EHF) til bilagsmottaket i Tripletex. */
export async function importDocument(orgId: number, file: { name: string; mime: string; data: Buffer }, description: string) {
  const fd = new FormData();
  fd.append("file", new Blob([new Uint8Array(file.data)], { type: file.mime }), file.name);
  if (description) fd.append("description", description.slice(0, 250));
  const j = await ttx(orgId, "POST", "/ledger/voucher/importDocument", fd);
  const vouchers = (j?.values ?? (j?.value ? [j.value] : [])) as { id: number }[];
  return vouchers.map((v) => v.id);
}

export type TtxSupplierInvoice = {
  id: number;
  invoiceNumber?: string;
  invoiceDate?: string;
  invoiceDueDate?: string;
  amount?: number;
  amountExcludingVat?: number;
  amountCurrency?: number;
  supplier?: { id: number; name?: string; organizationNumber?: string };
  voucher?: { id: number };
};

/** Leverandørfakturaer i Tripletex (bl.a. EHF som kommer rett inn dit). */
export async function listSupplierInvoices(orgId: number, from: string, to: string): Promise<TtxSupplierInvoice[]> {
  const q = new URLSearchParams({ invoiceDateFrom: from, invoiceDateTo: to, count: "500", fields: "id,invoiceNumber,invoiceDate,invoiceDueDate,amount,amountExcludingVat,amountCurrency,supplier(id,name,organizationNumber),voucher(id)" });
  const j = await ttx(orgId, "GET", `/supplierInvoice?${q}`);
  return (j?.values ?? []) as TtxSupplierInvoice[];
}

export async function approveSupplierInvoice(orgId: number, ttxId: number, comment: string) {
  const q = new URLSearchParams(comment ? { comment: comment.slice(0, 250) } : {});
  return ttx(orgId, "PUT", `/supplierInvoice/${ttxId}/:approve?${q}`);
}

/** Legger fakturaen til betaling i Tripletex. Selve utbetalingen krever bankintegrasjon (autobank) i Tripletex. */
export async function addSupplierPayment(orgId: number, ttxId: number, opts: { paymentType?: number; amount?: number; paymentDate?: string }) {
  const q = new URLSearchParams({ paymentType: String(opts.paymentType ?? Number(process.env.TRIPLETEX_PAYMENT_TYPE ?? 0)) });
  if (opts.amount) q.set("amount", String(opts.amount));
  if (opts.paymentDate) q.set("paymentDate", opts.paymentDate);
  return ttx(orgId, "POST", `/supplierInvoice/${ttxId}/:addPayment?${q}`);
}

/** Henter rått innhold (PDF, bilde, EHF-XML) fra Tripletex. */
export async function ttxBinary(orgId: number, path: string): Promise<{ data: Buffer; mime: string }> {
  const sess = await sessionFor(orgId);
  if (sess.base.startsWith("demo:")) throw new TripletexError("Det simulerte regnskapet for demokunden har ingen vedlegg.", 404);
  const res = await fetch(`${sess.base}${path}`, { headers: { Authorization: "Basic " + Buffer.from(`0:${sess.token}`).toString("base64"), Accept: "*/*" }, signal: AbortSignal.timeout(60_000) });
  if (!res.ok) throw new TripletexError(`Tripletex: HTTP ${res.status}`, res.status);
  const buf = Buffer.from(await res.arrayBuffer());
  if (buf.length > 15 * 1024 * 1024) throw new TripletexError("Vedlegget er for stort.");
  return { data: buf, mime: (res.headers.get("content-type") ?? "application/octet-stream").split(";")[0].trim() };
}

export type TtxVoucher = {
  id: number; date?: string; description?: string; vendorInvoiceNumber?: string; externalVoucherNumber?: string;
  attachment?: { id: number; fileName?: string; mimeType?: string; size?: number } | null;
  ediDocument?: { id: number; fileName?: string; mimeType?: string } | null;
  postings?: { supplier?: { id: number; name?: string; organizationNumber?: string } | null }[];
};

/** Bilag som ligger i bilagsmottaket (ikke bokført ennå). */
export async function listVoucherReception(orgId: number, dateFrom: string, dateTo: string): Promise<TtxVoucher[]> {
  const out: TtxVoucher[] = [];
  const fields = "id,date,description,vendorInvoiceNumber,externalVoucherNumber,attachment(id,fileName,mimeType,size),ediDocument(id,fileName,mimeType),postings(supplier(id,name,organizationNumber))";
  for (let from = 0; from < 2000; from += 100) {
    const q = new URLSearchParams({ dateFrom, dateTo, from: String(from), count: "100", fields });
    const j = await ttx(orgId, "GET", `/ledger/voucher/>voucherReception?${q}`);
    const vals = (j?.values ?? []) as TtxVoucher[];
    out.push(...vals);
    if (vals.length < 100) break;
  }
  return out;
}

export type TtxAccount = { id: number; number: number; name: string; isInactive?: boolean; vatType?: { id: number; number?: string; percentage?: number; name?: string } | null };
export type TtxVatType = { id: number; number: string; name: string; percentage: number };

/** Kontoplanen til kunden (alle kontoer, også inaktive, så historikk kan vises). */
export async function listAccounts(orgId: number): Promise<TtxAccount[]> {
  const out: TtxAccount[] = [];
  const fields = "id,number,name,isInactive,vatType(id,number,percentage,name)";
  for (let from = 0; from < 5000; from += 1000) {
    const q = new URLSearchParams({ from: String(from), count: "1000", fields });
    const j = await ttx(orgId, "GET", `/ledger/account?${q}`);
    const vals = (j?.values ?? []) as TtxAccount[];
    out.push(...vals);
    if (vals.length < 1000) break;
  }
  return out;
}

export async function listVatTypes(orgId: number): Promise<TtxVatType[]> {
  const j = await ttx(orgId, "GET", `/ledger/vatType?${new URLSearchParams({ count: "1000", fields: "id,number,name,percentage" })}`);
  return (j?.values ?? []) as TtxVatType[];
}

/**
 * Konterer et leverandørfakturabilag i bilagsmottaket: PUT /supplierInvoice/voucher/{voucherId}/postings ([BETA] i Tripletex).
 * Brutto beløp (inkl. mva) per linje; Tripletex beregner mva ut fra mva-koden.
 * sendToLedger=false: konteringen blir liggende som forslag i bilagsmottaket. true: bilaget bokføres.
 */
export async function putVoucherPostings(orgId: number, voucherId: number, lines: { accountId: number; vatTypeId: number | null; gross: number; description: string }[], sendToLedger: boolean) {
  const body = lines.map((l, i) => ({
    posting: {
      row: i + 1,
      account: { id: l.accountId },
      ...(l.vatTypeId != null ? { vatType: { id: l.vatTypeId } } : {}),
      amountGross: l.gross,
      amountGrossCurrency: l.gross,
      description: l.description.slice(0, 200),
    },
  }));
  const q = new URLSearchParams({ sendToLedger: String(sendToLedger) });
  const j = await ttx(orgId, "PUT", `/supplierInvoice/voucher/${voucherId}/postings?${q}`, JSON.stringify(body), { "Content-Type": "application/json; charset=utf-8" });
  return (j?.value ?? null) as { id?: number } | null;
}

/** Finn leverandørfakturaen som hører til et bilag (etter bokføring). */
export async function supplierInvoiceForVoucher(orgId: number, voucherId: number, around: string): Promise<number | null> {
  const t = Date.parse(around || new Date().toISOString());
  const d = (n: number) => new Date(t + n * 864e5).toISOString().slice(0, 10);
  const q = new URLSearchParams({ invoiceDateFrom: d(-400), invoiceDateTo: d(400), voucherId: String(voucherId), fields: "id" });
  const j = await ttx(orgId, "GET", `/supplierInvoice?${q}`);
  return (j?.values?.[0]?.id as number | undefined) ?? null;
}
