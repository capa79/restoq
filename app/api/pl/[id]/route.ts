import { ID_RE, json } from "@/lib/api-auth";
import { audit, db } from "@/lib/db";
import { isGroupId } from "@/lib/pl/groups";
import { getPl, PL_COL, plUser, putPl, recalc, withReportYoY } from "@/lib/pl/store";

type Ctx = { params: Promise<{ id: string }> };

export async function GET(req: Request, ctx: Ctx) {
  const u = await plUser(req);
  if (u instanceof Response) return u;
  const { id } = await ctx.params;
  if (!ID_RE.test(id)) return json({ error: "Ugyldig." }, 400);
  const doc = await getPl(u.org_id!, id);
  return doc ? json(await withReportYoY(u.org_id!, id, doc)) : json({ error: "Fant ikke regnskapet." }, 404);
}

// Endre navn, eller flytt kontoer til en annen gruppe / sett mat eller drikke. Summer og nøkkeltall regnes ut på nytt.
export async function PATCH(req: Request, ctx: Ctx) {
  const u = await plUser(req, true);
  if (u instanceof Response) return u;
  const { id } = await ctx.params;
  if (!ID_RE.test(id)) return json({ error: "Ugyldig." }, 400);
  const doc = await getPl(u.org_id!, id);
  if (!doc) return json({ error: "Fant ikke regnskapet." }, 404);
  const b = await req.json().catch(() => null);
  if (!b || typeof b !== "object") return json({ error: "Ugyldige data." }, 400);
  if (typeof b.name === "string" && b.name.trim()) doc.name = b.name.trim().slice(0, 80);
  let changed = 0;
  if (Array.isArray(b.lines)) {
    for (const ch of b.lines.slice(0, 600)) {
      const l = doc.statement.lines.find((x) => x.id === ch?.id);
      if (!l) continue;
      if (isGroupId(ch.group) && ch.group !== l.group) { l.group = ch.group; l.groupSource = "bruker"; changed++; }
      if (ch.sub === null || ch.sub === "mat" || ch.sub === "drikke" || ch.sub === "annet") { if (l.sub !== ch.sub) { l.sub = ch.sub; changed++; } }
    }
  }
  const next = changed ? { ...recalc(doc), stale: !!doc.explanation } : doc;
  await putPl(u.org_id!, id, next, u.id);
  if (changed) await audit(u.email, "endret grupper i resultatregnskap", `${doc.name} · ${changed} endringer`, u.org_id);
  return json(await withReportYoY(u.org_id!, id, next));
}

export async function DELETE(req: Request, ctx: Ctx) {
  const u = await plUser(req, true);
  if (u instanceof Response) return u;
  const { id } = await ctx.params;
  if (!ID_RE.test(id)) return json({ error: "Ugyldig." }, 400);
  const doc = await getPl(u.org_id!, id);
  if (!doc) return json({ error: "Fant ikke regnskapet." }, 404);
  const p = await db();
  await p.query("DELETE FROM docs WHERE org_id = $1 AND col = $2 AND id = $3", [u.org_id, PL_COL, id]);
  if (doc.source.fileId) await p.query("DELETE FROM files WHERE org_id = $1 AND id = $2", [u.org_id, doc.source.fileId]);
  await audit(u.email, "slettet resultatregnskap", doc.name, u.org_id);
  return json({ ok: true });
}
