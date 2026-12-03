import { json } from "@/lib/api-auth";
import { plUser } from "@/lib/pl/store";
import { createShares, listShares, SHARE_DAYS } from "@/lib/pl/share";
import { EMAIL_RE } from "@/lib/users";

// Deling av P/L med ansatte via e-post (bare kundens administrator)
export async function GET(req: Request) {
  const u = await plUser(req);
  if (u instanceof Response) return u;
  return json({ shares: await listShares(u.org_id!), days: SHARE_DAYS });
}

export async function POST(req: Request) {
  const u = await plUser(req, true);
  if (u instanceof Response) return u;
  const b = await req.json().catch(() => null);
  const raw: string = typeof b?.recipients === "string" ? b.recipients : "";
  // Én per linje (eller skilt med komma/semikolon): «navn <e-post>», «e-post, navn» eller bare e-post
  const recipients: { email: string; name: string }[] = []; const bad: string[] = [];
  for (const part of raw.split(/[\n;]+/).flatMap((l) => (l.match(/@/g)?.length ?? 0) > 1 ? l.split(",") : [l]).map((x) => x.trim()).filter(Boolean)) {
    const email = part.match(/[^\s<>,;"']+@[^\s<>,;"']+\.[^\s<>,;"']+/)?.[0]?.toLowerCase() ?? "";
    if (!EMAIL_RE.test(email)) { bad.push(part.slice(0, 80)); continue; }
    const name = part.replace(email, "").replace(/[<>,"']/g, " ").replace(/\s+/g, " ").trim();
    if (!recipients.some((r) => r.email === email)) recipients.push({ email, name });
  }
  if (bad.length) return json({ error: `Fant ingen gyldig e-postadresse i: ${bad.join(" · ")}` }, 400);
  if (!recipients.length) return json({ error: "Skriv inn minst én e-postadresse." }, 400);
  if (recipients.length > 30) return json({ error: "Maks 30 mottakere om gangen." }, 400);
  const out = await createShares({
    orgId: u.org_id!, orgName: u.org_name || "", by: u.email, byName: u.name || u.email,
    recipients, days: Number(b?.days) || 90, message: typeof b?.message === "string" ? b.message.trim().slice(0, 500) : "",
  });
  return json({ ...out, shares: await listShares(u.org_id!) });
}
