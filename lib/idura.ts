// Idura Signatures (tidligere Criipto): signering av PDF med norsk BankID. GraphQL-API, Basic-autentisering.
//   IDURA_CLIENT_ID / IDURA_CLIENT_SECRET  fra Idura-dashbordet (Signatures → API-nøkler). Testnøkler gir test-BankID.
//   IDURA_API (valgfritt)                   standard https://signatures-api.criipto.com/v1/graphql
// Skjemaet følger Idura sitt offisielle Node-SDK (criipto-signatures-nodejs, operations.graphql).
export const iduraEnabled = () => Boolean(process.env.IDURA_CLIENT_ID && process.env.IDURA_CLIENT_SECRET);
const API = () => process.env.IDURA_API || "https://signatures-api.criipto.com/v1/graphql";

export class IduraError extends Error {}

async function gql<T>(query: string, variables: Record<string, unknown>): Promise<T> {
  if (!iduraEnabled()) throw new IduraError("Signering med BankID er ikke satt opp (IDURA_CLIENT_ID og IDURA_CLIENT_SECRET i Render).");
  const auth = Buffer.from(`${process.env.IDURA_CLIENT_ID}:${process.env.IDURA_CLIENT_SECRET}`).toString("base64");
  let res: Response;
  try {
    res = await fetch(API(), {
      method: "POST",
      headers: { Authorization: `Basic ${auth}`, "Content-Type": "application/json", "Criipto-Sdk": "restoq" },
      body: JSON.stringify({ query, variables }),
      signal: AbortSignal.timeout(30_000),
    });
  } catch { throw new IduraError("Fikk ikke kontakt med Idura. Prøv igjen om litt."); }
  const j = (await res.json().catch(() => null)) as { data?: T; errors?: { message: string }[] } | null;
  if (res.status === 401 || res.status === 403) throw new IduraError("Idura avviste API-nøklene. Sjekk IDURA_CLIENT_ID og IDURA_CLIENT_SECRET.");
  if (!res.ok || !j || j.errors?.length) throw new IduraError(`Idura: ${j?.errors?.map((e) => e.message).join("; ") || `HTTP ${res.status}`}`);
  return j.data as T;
}

export type IduraSignatory = { id: string; status: "OPEN" | "SIGNED" | "REJECTED" | "ERROR" | "DELETED" | string; href: string; reference: string | null; role: string | null };
export type IduraOrder = { id: string; status: "OPEN" | "CLOSED" | "CANCELLED" | "EXPIRED" | string; title: string | null; signatories: IduraSignatory[] };
const ORDER = `id status title signatories { id status href reference role }`;

/** Lager signeringsordre med én PDF og signatarene. Bare norsk BankID, og hver signatar må være en egen person. */
export async function createOrder(o: { title: string; pdf: Buffer; docTitle: string; reference: string; expiresInDays: number; redirectUri?: string; webhookUrl?: string;
  signatories: { reference: string; role: string; birthdate?: string | null }[] }) {
  const input: Record<string, unknown> = {
    title: o.title,
    expiresInDays: o.expiresInDays,
    documents: [{ pdf: { title: o.docTitle, blob: o.pdf.toString("base64"), storageMode: "Temporary", reference: o.reference } }],
    evidenceProviders: [{ criiptoVerify: { acrValues: ["urn:grn:authn:no:bankid"], uniqueEvidenceKey: "sub" } }],
    ui: { language: "NB_NO", ...(o.redirectUri ? { signatoryRedirectUri: o.redirectUri } : {}) },
    signatories: o.signatories.map((s) => ({
      reference: s.reference, role: s.role,
      // Fødselsdatoen fra BankID må stemme med ansattkortet, så riktig person signerer
      ...(s.birthdate ? { evidenceValidation: [{ key: "birthdate", value: s.birthdate }] } : {}),
    })),
  };
  if (o.webhookUrl) input.webhook = { url: o.webhookUrl, validateConnectivity: false };
  const d = await gql<{ createSignatureOrder: { signatureOrder: IduraOrder } }>(
    `mutation createSignatureOrder($input: CreateSignatureOrderInput!) { createSignatureOrder(input: $input) { signatureOrder { ${ORDER} } } }`, { input });
  return d.createSignatureOrder.signatureOrder;
}

export async function getOrder(id: string) {
  const d = await gql<{ signatureOrder: IduraOrder | null }>(`query signatureOrder($id: ID!) { signatureOrder(id: $id) { ${ORDER} } }`, { id });
  return d.signatureOrder;
}

/** Lukker ordren når alle har signert, og gir det signerte dokumentet (PDF med forseglede signaturer) */
export async function closeOrder(id: string) {
  const d = await gql<{ closeSignatureOrder: { signatureOrder: IduraOrder & { documents: { id: string; title: string; blob: string | null }[] } } }>(
    `mutation closeSignatureOrder($input: CloseSignatureOrderInput!) { closeSignatureOrder(input: $input) { signatureOrder { ${ORDER} documents { id title blob } } } }`,
    { input: { signatureOrderId: id, retainDocumentsForDays: 7 } });
  const o = d.closeSignatureOrder.signatureOrder;
  const blob = o.documents[0]?.blob;
  return { order: o, pdf: blob ? Buffer.from(blob, "base64") : null };
}

export async function cancelOrder(id: string) {
  const d = await gql<{ cancelSignatureOrder: { signatureOrder: IduraOrder } }>(
    `mutation cancelSignatureOrder($input: CancelSignatureOrderInput!) { cancelSignatureOrder(input: $input) { signatureOrder { ${ORDER} } } }`, { input: { signatureOrderId: id } });
  return d.cancelSignatureOrder.signatureOrder;
}
