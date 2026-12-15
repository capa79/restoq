import { openSignings, refreshSigning, webhookTokenOk } from "@/lib/hr/signing";

// Varsel fra Idura når noen har signert eller ordren er endret. Innholdet stoles ikke på: Restoq henter status fra Idura selv.
export async function POST(req: Request) {
  if (!webhookTokenOk(new URL(req.url).searchParams.get("t") ?? "")) return new Response("Ugyldig", { status: 401 });
  const b = (await req.json().catch(() => ({}))) as { signatureOrderId?: unknown; signatureOrder?: { id?: unknown } };
  const id = typeof b.signatureOrderId === "string" ? b.signatureOrderId : typeof b.signatureOrder?.id === "string" ? b.signatureOrder.id : "";
  if (!id || id.length > 200) return new Response("OK");
  for (const x of await openSignings(id)) await refreshSigning(x.orgId, x.empId, x.orderId);
  return new Response("OK");
}
