import { ID_RE, json } from "@/lib/api-auth";
import { audit } from "@/lib/db";
import { cleanValue, parsePath } from "@/lib/pl/edits";
import { getPl, plUser, putPl, withReportYoY } from "@/lib/pl/store";

// Kundens administrator retter, sletter eller legger til en kommentar i forklaringen.
// { path, value } lagrer en rettelse (value null = slett), { path, reset: true } tilbakestiller til teksten fra Claude.
export async function POST(req: Request, ctx: { params: Promise<{ id: string }> }) {
  const u = await plUser(req, true);
  if (u instanceof Response) return u;
  const { id } = await ctx.params;
  if (!ID_RE.test(id)) return json({ error: "Ugyldig." }, 400);
  const doc = await getPl(u.org_id!, id);
  if (!doc) return json({ error: "Fant ikke regnskapet." }, 404);
  const b = await req.json().catch(() => null);
  const path = String(b?.path ?? "");
  const p = parsePath(path);
  if (!p) return json({ error: "Ukjent kommentar." }, 400);
  if (p.kind === "accounts" && !doc.statement.lines.some((l) => l.id === p.id)) return json({ error: "Fant ikke kontoen." }, 400);
  const edits = { ...(doc.edits ?? {}) };
  if (Object.keys(edits).length >= 300 && !edits[path]) return json({ error: "For mange rettelser på dette regnskapet." }, 400);
  let what: string;
  if (b?.reset === true) { delete edits[path]; what = "tilbakestilte kommentar"; }
  else {
    try { edits[path] = { value: cleanValue(p.kind, b?.value), by: u.name || u.email, at: new Date().toISOString() }; }
    catch (e) { return json({ error: (e as Error).message }, 400); }
    what = edits[path].value === null ? "slettet kommentar" : "rettet kommentar";
  }
  doc.edits = edits;
  await putPl(u.org_id!, id, doc, u.id);
  await audit(u.email, `${what} i resultatregnskap`, `${doc.name} · ${path}`, u.org_id);
  return json(await withReportYoY(u.org_id!, id, doc));
}
