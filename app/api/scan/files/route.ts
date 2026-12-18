import { saveFile } from "@/lib/files";
import { scanAuth, sjson } from "@/lib/scan/auth";

/** POST /api/scan/files – last opp bilde av pakkseddelen (multipart, felt «file»). Svar { id, name } brukes som slipFileId i varemottaket. */
export async function POST(req: Request) {
  const u = await scanAuth(req, true);
  if (u instanceof Response) return u;
  try {
    const f = (await req.formData()).get("file");
    if (!f || typeof f !== "object" || !("arrayBuffer" in f)) return sjson({ error: "invalid", message: "Filen mangler." }, 422);
    const saved = await saveFile(u.orgId, (f as File).name || "pakkseddel.jpg", (f as File).type || "", Buffer.from(await f.arrayBuffer()), u.id);
    return sjson({ id: saved.id, name: saved.name }, 201);
  } catch (e) {
    return sjson({ error: "invalid", message: e instanceof Error ? e.message : "Kunne ikke lagre filen." }, 422);
  }
}
