// Signering med BankID (Idura): arbeidsavtale eller søndagsavtale lages som PDF, sendes til signering for arbeidsgiver og
// arbeidstaker, og den signerte PDF-en lagres på den ansatte når begge har signert. Da registreres også signert dato
// (contract.signedAt, eller agreements.sunday + sundayFrom). Status hentes fra Idura (webhook, cron og når Personal åpnes).
import { createHmac, timingSafeEqual } from "node:crypto";
import { audit, db } from "../db";
import { saveHrFile } from "../files";
import { cancelOrder, closeOrder, createOrder, getOrder, IduraError, type IduraOrder } from "../idura";
import { appUrl, sendMail } from "../mail";
import { todayOslo } from "./check";
import { blocksHtml, contractBlocks, validate, type Lang } from "./contract";
import { loadLogo } from "./logo";
import { htmlToPdf } from "./pdf";
import { getEmployee, getSettings, HR_COL, putEmployee } from "./store";
import { sundayBlocks } from "./sunday";
import type { Employee, Signing } from "./types";

const EXPIRES_DAYS = 30;
const PDF = "application/pdf";
const safeName = (n: string) => n.replace(/[^\p{L}\p{N} ._-]/gu, "").trim().replace(/\s+/g, " ") || "ansatt";

/** Hemmelig del av webhook-adressen (webhooken gjør uansett ikke annet enn å be Restoq hente status fra Idura) */
export function webhookToken() {
  return createHmac("sha256", process.env.SECRET_KEY ?? "").update("idura-webhook").digest("base64url").slice(0, 32);
}
export function webhookTokenOk(t: string) {
  const a = Buffer.from(t), b = Buffer.from(webhookToken());
  return a.length === b.length && timingSafeEqual(a, b);
}

type Who = { id: number; email: string; name?: string | null };

export async function startSigning(orgId: number, who: Who, empId: string, doc: "kontrakt" | "sondag", opts: { lang?: Lang; reason?: string; allmenngjort?: boolean } = {}) {
  const e = await getEmployee(orgId, empId);
  if (!e) throw new IduraError("Fant ikke den ansatte.");
  if ((e.signings ?? []).some((x) => x.doc === doc && x.status === "open")) throw new IduraError("Dette dokumentet er allerede sendt til signering. Trekk tilbake den åpne signeringen først.");
  const s = await getSettings(orgId);
  if (!s.employer.name) throw new IduraError("Fyll inn arbeidsgiver under Personal → Kontroll → Innstillinger først.");
  const lang: Lang = opts.lang === "en" ? "en" : opts.lang === "both" ? "both" : "nb";
  const logo = await loadLogo(orgId);
  let html: string, title: string;
  if (doc === "kontrakt") {
    const v = validate(e, s);
    if (v.errors.length) throw new IduraError(`Avtalen kan ikke lages ennå: ${v.errors.join(" ")}`);
    const b = contractBlocks(e, s);
    html = blocksHtml(b.title, b.blocks, e, s, lang, logo, { bar: false, esign: true });
    title = `${b.title[lang === "en" ? 1 : 0]} – ${e.name}`;
  } else {
    const b = sundayBlocks(e, s, { reason: opts.reason, allmenngjort: opts.allmenngjort });
    html = blocksHtml(b.title, b.blocks, e, s, "nb", logo, { bar: false, esign: true, subtitle: b.subtitle });
    title = `Avtale om søndagsarbeid – ${e.name}`;
  }
  const pdf = await htmlToPdf(html);
  const now = new Date().toISOString();
  const day = now.slice(0, 10);
  const f = await saveHrFile(orgId, `${doc === "kontrakt" ? "Arbeidsavtale" : "Avtale søndagsarbeid"} ${safeName(e.name)} ${day} til signering.pdf`, PDF, pdf, who.id);
  const order = await createOrder({
    title, pdf, docTitle: title, reference: `${orgId}:${e.id}:${doc}`, expiresInDays: EXPIRES_DAYS,
    redirectUri: `${appUrl()}/signert`, webhookUrl: `${appUrl()}/api/hr/signering/webhook?t=${webhookToken()}`,
    signatories: [
      { reference: `arbeidsgiver:${who.id}`, role: "arbeidsgiver" },
      { reference: `arbeidstaker:${e.id}`, role: "arbeidstaker", birthdate: e.birthDate || null },
    ],
  });
  const href = (role: string) => order.signatories.find((x) => x.role === role)?.href ?? "";
  const sid = (role: string) => order.signatories.find((x) => x.role === role)?.id ?? "";
  const signing: Signing = {
    id: order.id, doc, title, status: "open", createdAt: now, by: who.email,
    expiresAt: new Date(Date.now() + EXPIRES_DAYS * 864e5).toISOString(), pdfId: f.id,
    signers: [
      { id: sid("arbeidsgiver"), role: "arbeidsgiver", name: who.name || who.email, email: who.email, href: href("arbeidsgiver"), status: "OPEN" },
      { id: sid("arbeidstaker"), role: "arbeidstaker", name: e.name, email: e.email || null, href: href("arbeidstaker"), status: "OPEN" },
    ],
    checkedAt: now,
  };
  e.documents = [{ id: f.id, kind: doc === "kontrakt" ? "avtale" as const : "sondag" as const, name: f.name, mime: PDF, size: f.size, at: now, by: who.email, lang, title: `${doc === "kontrakt" ? "Arbeidsavtale" : "Avtale om søndagsarbeid"} sendt til signering ${day}` }, ...(e.documents ?? [])].slice(0, 50);
  if (doc === "kontrakt") e.contract = { ...(e.contract ?? {}), generatedAt: e.contract?.generatedAt ?? now, lang };
  else e.agreements = { ...(e.agreements ?? {}), sundayDraftAt: now };
  e.signings = [signing, ...(e.signings ?? [])].slice(0, 20);
  await putEmployee(orgId, e, who.id);
  await audit(who.email, `sendte ${doc === "kontrakt" ? "arbeidsavtale" : "søndagsavtale"} til signering med BankID`, e.name, orgId);
  // Lenken til arbeidstakeren sendes på e-post (den er personlig og gjelder bare denne signeringen)
  const emp = signing.signers[1];
  if (emp.email && emp.href) {
    const ok = await sendMail(emp.email, `${s.employer.name}: ${doc === "kontrakt" ? "arbeidsavtale" : "avtale om søndagsarbeid"} til signering`,
      `Hei ${e.name.split(" ")[0]},\n\n${s.employer.name} har sendt deg ${doc === "kontrakt" ? "arbeidsavtalen din" : "en avtale om søndagsarbeid"} til signering.\n\nLes avtalen og signer med BankID her:\n${emp.href}\n\nLenken er personlig og gjelder til ${new Date(signing.expiresAt).toLocaleDateString("nb-NO")}. Har du spørsmål om avtalen, ta kontakt med lederen din før du signerer.\n\nHilsen ${s.employer.name}`);
    if (ok) { emp.mailedAt = new Date().toISOString(); await putEmployee(orgId, e, who.id); }
  }
  return { signing, employee: e };
}

const MAP: Record<string, Signing["status"]> = { CLOSED: "signed", CANCELLED: "cancelled", EXPIRED: "expired" };

/** Henter status fra Idura og fullfører når alle har signert. Gir oppdatert ansatt (eller null hvis ingenting endret). */
export async function refreshSigning(orgId: number, empId: string, orderId: string): Promise<Employee | null> {
  const e = await getEmployee(orgId, empId);
  const sg = e?.signings?.find((x) => x.id === orderId);
  if (!e || !sg || sg.status !== "open") return null;
  let order: IduraOrder | null;
  try { order = await getOrder(orderId); } catch (err) { console.error("Idura status", err); return null; }
  const now = new Date().toISOString();
  sg.checkedAt = now;
  if (!order) { sg.status = "error"; await putEmployee(orgId, e, null); return e; }
  for (const x of sg.signers) {
    const o = order.signatories.find((y) => y.id === x.id);
    if (o && o.status !== x.status) { x.status = o.status; if (o.status === "SIGNED") x.signedAt = now; }
  }
  if (sg.signers.some((x) => x.status === "REJECTED")) {
    sg.status = "rejected";
    await cancelOrder(orderId).catch(() => {});
    await audit("Restoq (BankID)", "signering avvist", `${e.name}: ${sg.title}`, orgId);
  } else if (order.status === "OPEN" && sg.signers.every((x) => x.status === "SIGNED")) {
    const { pdf } = await closeOrder(orderId);
    const day = todayOslo();
    if (pdf) {
      const f = await saveHrFile(orgId, `${sg.doc === "kontrakt" ? "Arbeidsavtale" : "Avtale søndagsarbeid"} ${safeName(e.name)} signert ${day}.pdf`, PDF, pdf, null);
      e.documents = [{ id: f.id, kind: sg.doc === "kontrakt" ? "signert" as const : "sondag-signert" as const, name: f.name, mime: PDF, size: f.size, at: now, by: "BankID", title: `${sg.doc === "kontrakt" ? "Arbeidsavtale" : "Avtale om søndagsarbeid"} signert med BankID ${day}` }, ...(e.documents ?? [])].slice(0, 50);
      sg.signedDocId = f.id;
    }
    sg.status = "signed"; sg.signedAt = day;
    if (sg.doc === "kontrakt") e.contract = { ...(e.contract ?? {}), signedAt: day, elsewhere: null, remindAt: null };
    else e.agreements = { ...(e.agreements ?? {}), sunday: true, sundayFrom: day };
    await audit("Restoq (BankID)", `${sg.doc === "kontrakt" ? "arbeidsavtale" : "søndagsavtale"} signert med BankID av begge parter`, e.name, orgId);
  } else if (MAP[order.status]) {
    sg.status = MAP[order.status];
  }
  await putEmployee(orgId, e, null);
  return e;
}

export async function cancelSigning(orgId: number, who: Who, empId: string, orderId: string) {
  const e = await getEmployee(orgId, empId);
  const sg = e?.signings?.find((x) => x.id === orderId);
  if (!e || !sg) throw new IduraError("Fant ikke signeringen.");
  if (sg.status === "open") await cancelOrder(orderId);
  sg.status = "cancelled";
  await putEmployee(orgId, e, who.id);
  await audit(who.email, "trakk tilbake signering", `${e.name}: ${sg.title}`, orgId);
  return e;
}

/** Åpne signeringer (for cron og webhook). orderId = bare den ene. */
export async function openSignings(orderId?: string) {
  const q = orderId
    ? (await (await db()).query(`SELECT org_id, data FROM docs WHERE col = $1 AND id LIKE 'emp:%' AND data->'signings' @> $2::jsonb`, [HR_COL, JSON.stringify([{ id: orderId }])])).rows
    : (await (await db()).query(`SELECT org_id, data FROM docs WHERE col = $1 AND id LIKE 'emp:%' AND data->'signings' @> '[{"status":"open"}]'::jsonb`, [HR_COL])).rows;
  const out: { orgId: number; empId: string; orderId: string }[] = [];
  for (const r of q as { org_id: number; data: Employee }[]) for (const s of r.data.signings ?? []) if (s.status === "open" && (!orderId || s.id === orderId)) out.push({ orgId: Number(r.org_id), empId: r.data.id, orderId: s.id });
  return out;
}

export async function refreshAllOpen() {
  let n = 0;
  for (const x of await openSignings()) { if (await refreshSigning(x.orgId, x.empId, x.orderId)) n++; }
  return n;
}

/** Arbeidsgiverens personlige lenke vises bare for den som sendte dokumentet til signering */
export function hideLinks(e: Employee, email: string): Employee {
  if (!e.signings?.length) return e;
  return { ...e, signings: e.signings.map((s) => ({ ...s, signers: s.signers.map((x) => (x.role === "arbeidsgiver" && s.by !== email) || s.status !== "open" ? { ...x, href: "" } : x) })) };
}
