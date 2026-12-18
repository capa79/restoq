import { onceOp, scanAuth, sjson } from "@/lib/scan/auth";
import { parseCode } from "@/lib/scan/gs1";
import { itemView, linkCode, loadCatalog, ScanError, unlinkCode } from "@/lib/scan/items";

/**
 * POST /api/scan/link – koble en strekkode til en vare. Body: { opId, code, itemId, move? }.
 * Første kode blir varens hovedkode; flere koder (f.eks. kartong og enkeltpakning) legges til som ekstra koder.
 * Er koden koblet til en annen vare, svares 409; move: true flytter den (bare administrator).
 * DELETE /api/scan/link – fjern en kode fra en vare. Body: { opId, code, itemId }.
 */
export async function POST(req: Request) {
  const u = await scanAuth(req, true);
  if (u instanceof Response) return u;
  const b = await req.json().catch(() => null);
  if (!b || typeof b !== "object") return sjson({ error: "bad_request", message: "Body må være JSON." }, 400);
  return onceOp(u.orgId, b.opId, async () => {
    const p = parseCode(String(b.code ?? ""));
    if (p.kind === "ean" && !p.checkOk) return { status: 422, body: { error: "invalid", message: "Kontrollsifferet i strekkoden stemmer ikke. Skann på nytt." } };
    // GS1-koder med dato og lot kobles på GTIN-en i dem, ikke hele koden
    const code = p.gtin ?? String(b.code ?? "").trim();
    try {
      const r = await linkCode(u.orgId, String(b.itemId ?? ""), code, { move: b.move === true, canManage: u.canManage, actor: u.label });
      const cat = await loadCatalog(u.orgId);
      return { status: 200, body: { item: itemView(r.item, cat.sups, true), added: r.added, movedFrom: r.moved, version: cat.version } };
    } catch (e) {
      if (e instanceof ScanError) return { status: e.status, body: { error: e.status === 409 ? "conflict" : e.status === 403 ? "forbidden" : "invalid", message: e.message, ...e.extra } };
      throw e;
    }
  });
}

export async function DELETE(req: Request) {
  const u = await scanAuth(req, true);
  if (u instanceof Response) return u;
  if (!u.canManage) return sjson({ error: "forbidden", message: "Bare administrator kan fjerne strekkoder fra varer." }, 403);
  const b = await req.json().catch(() => null);
  if (!b || typeof b !== "object") return sjson({ error: "bad_request", message: "Body må være JSON." }, 400);
  return onceOp(u.orgId, b.opId, async () => {
    try {
      const it = await unlinkCode(u.orgId, String(b.itemId ?? ""), String(b.code ?? ""), u.label);
      const cat = await loadCatalog(u.orgId);
      return { status: 200, body: { item: itemView(it, cat.sups, true), version: cat.version } };
    } catch (e) {
      if (e instanceof ScanError) return { status: e.status, body: { error: "invalid", message: e.message } };
      throw e;
    }
  });
}
