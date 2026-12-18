import { createItem, itemView, loadCatalog, ScanError } from "@/lib/scan/items";
import { onceOp, scanAuth, sjson } from "@/lib/scan/auth";

/**
 * GET /api/scan/items?since=<version> – alle varer med strekkoder, til appens lokale kopi (oppslag uten nett).
 * Er ingenting endret siden «version» appen har, svares { unchanged: true }.
 */
export async function GET(req: Request) {
  const u = await scanAuth(req);
  if (u instanceof Response) return u;
  const cat = await loadCatalog(u.orgId);
  const since = Number(new URL(req.url).searchParams.get("since") || 0);
  if (since && since >= cat.version) return sjson({ unchanged: true, version: cat.version });
  return sjson({
    version: cat.version,
    suppliers: Object.entries(cat.sups).filter(([, s]) => s && typeof s === "object").map(([code, s]) => ({ code, name: s.name || code, placeholder: !!s.placeholder })),
    items: cat.items.map((i) => itemView(i, cat.sups, true)),
  });
}

/**
 * POST /api/scan/items – ny vare fra skanneren (bare administrator). Body: { opId, name, code?, supplier?, itemNo?, unit?, price?,
 * storage?, category?, subcategory?, pack?, shelfDays? }. Uten leverandør havner varen under «Uten leverandør» og kobles senere i Restoq.
 */
export async function POST(req: Request) {
  const u = await scanAuth(req, true);
  if (u instanceof Response) return u;
  if (!u.canManage) return sjson({ error: "forbidden", message: "Bare administrator kan legge inn nye varer. Koble strekkoden til en vare som finnes, eller be administratoren legge inn varen." }, 403);
  const b = await req.json().catch(() => null);
  if (!b || typeof b !== "object") return sjson({ error: "bad_request", message: "Body må være JSON." }, 400);
  return onceOp(u.orgId, b.opId, async () => {
    try {
      const it = await createItem(u.orgId, b, u.label);
      const cat = await loadCatalog(u.orgId);
      return { status: 201, body: { item: itemView(it, cat.sups, true), version: cat.version } };
    } catch (e) {
      if (e instanceof ScanError) return { status: e.status, body: { error: "invalid", message: e.message, ...e.extra } };
      throw e;
    }
  });
}
