import { apiUser, json } from "@/lib/api-auth";
import { getDoc, putDoc } from "@/lib/invoices";

// Dagsnotater: korte forklaringer per dag («regn hele kvelden», «stort selskap», «kassen nede») med merker.
// Brukes til å forklare avvik i omsetningen, og senere av Restoq-innsikt. Ett dokument per kunde (docs/notes/days).
// Notatene skal ikke inneholde navn eller helseopplysninger (det står i skjemaet), og merket heter «fravær», ikke «sykdom».
const NOTE_TAGS = ["vær", "fravær", "vikar", "selskap", "arrangement", "langhelg", "kampanje", "stengt", "teknisk feil"] as const;
type Note = { text: string; tags: string[]; by: string; at: string };
type NotesDoc = { days: Record<string, Note> };
const ok = (d: string) => /^\d{4}-\d{2}-\d{2}$/.test(d) && !Number.isNaN(Date.parse(d));

export async function GET(req: Request) {
  const u = await apiUser(req);
  if (u instanceof Response) return u;
  const q = new URL(req.url).searchParams;
  const from = q.get("fra") ?? "0000-00-00", to = q.get("til") ?? "9999-12-31";
  const doc = (await getDoc<NotesDoc>(u.org_id!, "notes", "days")) ?? { days: {} };
  const days: Record<string, Note> = {};
  for (const [d, n] of Object.entries(doc.days ?? {})) if (d >= from && d <= to) days[d] = n;
  return json({ days, tags: NOTE_TAGS });
}

export async function PUT(req: Request) {
  const u = await apiUser(req);
  if (u instanceof Response) return u;
  const b = (await req.json().catch(() => null)) as { date?: string; text?: string; tags?: string[] } | null;
  const date = String(b?.date ?? "");
  if (!ok(date)) return json({ error: "Ugyldig dato." }, 400);
  const text = String(b?.text ?? "").replace(/\s+/g, " ").trim().slice(0, 500);
  const tags = [...new Set((Array.isArray(b?.tags) ? b!.tags : []).map(String).filter((t) => (NOTE_TAGS as readonly string[]).includes(t)))];
  const doc = (await getDoc<NotesDoc>(u.org_id!, "notes", "days")) ?? { days: {} };
  doc.days = doc.days ?? {};
  if (!text && !tags.length) delete doc.days[date];
  else doc.days[date] = { text, tags, by: u.name || u.email, at: new Date().toISOString() };
  await putDoc(u.org_id!, "notes", "days", doc, u.id);
  return json({ ok: true, note: doc.days[date] ?? null });
}
