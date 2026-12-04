import { apiUser, json } from "@/lib/api-auth";
import { audit } from "@/lib/db";
import { deleteVault, listVault, saveVault } from "@/lib/vault";

// Hvelvet: bare administrator. Passord og brukernavn sendes aldri tilbake (bare et hint som «ma•••@firma.no»).
async function admin(req: Request, write = false) {
  const u = await apiUser(req, write);
  if (u instanceof Response) return u;
  if (!u.org_id || !u.perms.admin) return json({ error: "Bare administrator har tilgang til hvelvet." }, 403);
  return u;
}

export async function GET(req: Request) {
  const u = await admin(req);
  if (u instanceof Response) return u;
  return json({ items: await listVault(u.org_id!) });
}

export async function POST(req: Request) {
  const u = await admin(req, true);
  if (u instanceof Response) return u;
  const b = (await req.json().catch(() => ({}))) as Record<string, string>;
  try {
    const item = await saveVault(u.org_id!, u.name || u.email, b);
    await audit(u.email, b.id ? "endret innlogging i hvelvet" : "la til innlogging i hvelvet", item.name, u.org_id);
    return json({ item });
  } catch (e) {
    return json({ error: e instanceof Error ? e.message : "Kunne ikke lagre." }, 400);
  }
}

export async function DELETE(req: Request) {
  const u = await admin(req, true);
  if (u instanceof Response) return u;
  const id = new URL(req.url).searchParams.get("id") ?? "";
  if (!/^v[a-z0-9]{6,40}$/.test(id)) return json({ error: "Ugyldig." }, 400);
  await deleteVault(u.org_id!, id);
  await audit(u.email, "slettet innlogging i hvelvet", id, u.org_id);
  return json({ ok: true });
}
