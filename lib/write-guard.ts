// Sperre for endringer i andre systemer (Tripletex, Planday).
// Restoq skal aldri endre eller slette noe i et annet system uten at brukeren har sett hva som skjer og bekreftet
// med passord. Alle skrivende kall mot Tripletex og Planday går gjennom guardWrite(), som stopper kallet med mindre
// forespørselen kjører i en «skriveramme» (withWriteScope) der requirePassword() har godkjent passordet.
// Hvert skrivende kall logges i hendelsesloggen med hvem som bekreftet og hva som ble endret.
// Restoq har ingen kall som sletter noe i Tripletex eller Planday; DELETE stoppes uansett.
import { AsyncLocalStorage } from "node:async_hooks";
import { audit } from "./db";

type Scope = { confirmed: boolean; by?: string; orgId?: number | null; what?: string };
const als = new AsyncLocalStorage<Scope>();

/** Pakker inn en route-handler slik at requirePassword() kan åpne for skriving i resten av forespørselen */
export function withWriteScope<A extends unknown[], R>(handler: (...a: A) => Promise<R>) {
  return (...a: A) => als.run({ confirmed: false }, () => handler(...a));
}

/** Kalles av requirePassword() når passordet er riktig */
export function markConfirmed(by: string, orgId: number | null, what: string) {
  const s = als.getStore();
  if (s) Object.assign(s, { confirmed: true, by, orgId, what });
}

export class UnconfirmedWriteError extends Error {}

/** Kalles før hvert skrivende kall mot et annet system */
export async function guardWrite(system: "Tripletex" | "Planday", method: string, path: string) {
  const m = method.toUpperCase();
  if (m === "GET" || m === "HEAD") return;
  const s = als.getStore();
  if (m === "DELETE") throw new UnconfirmedWriteError(`Restoq sletter ikke noe i ${system}.`);
  if (!s?.confirmed) throw new UnconfirmedWriteError(`Stoppet: Restoq endrer ikke noe i ${system} uten at du har bekreftet med passord.`);
  await audit(s.by ?? "ukjent", `endret i ${system}`, `${s.what ?? ""} – ${m} ${path.split("?")[0]}`.slice(0, 500), s.orgId ?? null).catch(() => {});
}
