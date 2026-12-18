import { apiUser, json } from "@/lib/api-auth";
import { mailEnabled, sendMail } from "@/lib/mail";
import { cleanOrder, orderFileName, orderPdf, orderText, orderXlsx } from "@/lib/order-doc";

// POST /api/bestilling/send – sender bestillingen på e-post til leverandøren, med PDF og Excel vedlagt.
// Kopi går til den som bestiller, og svar fra leverandøren går til den som bestiller (reply-to).
const sent = new Map<number, number[]>(); // enkel brems: maks 30 bestillinger per time per kunde (i minnet)
const okMail = (s: string) => /^[^\s@<>,;]+@[^\s@<>,;]+\.[a-z]{2,}$/i.test(s);

export async function POST(req: Request) {
  const u = await apiUser(req, true);
  if (u instanceof Response) return u;
  if (u.perms.restoq !== "write") return json({ error: "Du har ikke tilgang til å sende bestillinger." }, 403);
  if (!mailEnabled()) return json({ error: "Utsending av e-post er ikke satt opp for Restoq ennå. Last ned PDF eller Excel og send fra din egen e-post." }, 503);
  const now = Date.now(); const hist = (sent.get(u.org_id!) ?? []).filter((t) => now - t < 3600_000);
  if (hist.length >= 30) return json({ error: "For mange bestillinger sendt den siste timen. Prøv igjen senere." }, 429);
  const b = (await req.json().catch(() => null)) as { to?: unknown; copyMe?: unknown } & Record<string, unknown> | null;
  const to = String(b?.to ?? "").trim();
  if (!okMail(to)) return json({ error: "Ugyldig e-postadresse til leverandøren." }, 400);
  const d = cleanOrder(b, { name: u.name, email: u.email, org: u.org_name });
  if (typeof d === "string") return json({ error: d }, 400);
  const [pdf, xlsx] = await Promise.all([orderPdf(d), orderXlsx(d)]);
  const subject = `Bestilling fra ${d.venue || "oss"}${d.deliveryDate ? ` – levering ${d.deliveryDate.slice(8, 10)}.${d.deliveryDate.slice(5, 7)}.${d.deliveryDate.slice(0, 4)}` : ""}`;
  const ok = await sendMail(to, subject, orderText(d), {
    replyTo: okMail(u.email) ? u.email : undefined,
    cc: b?.copyMe !== false && okMail(u.email) ? [u.email] : [],
    attachments: [{ filename: orderFileName(d, "pdf"), content: pdf }, { filename: orderFileName(d, "xlsx"), content: xlsx }],
  });
  if (!ok) return json({ error: "E-posten ble ikke sendt. Prøv igjen, eller last ned og send selv." }, 502);
  hist.push(now); sent.set(u.org_id!, hist);
  return json({ ok: true, to, at: new Date().toISOString() });
}
