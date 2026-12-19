// OpenAPI-spesifikasjonen for Restoq API v1 – bare for innloggede brukere (filen ligger i docs/openapi.yaml).
import { readFile } from "node:fs/promises";
import path from "node:path";
import { getCurrentUser } from "@/lib/session";

export async function GET(req: Request) {
  if (!(await getCurrentUser())) return new Response("Logg inn for å se API-dokumentasjonen.", { status: 401, headers: { "Cache-Control": "private, no-store" } });
  const body = await readFile(path.join(process.cwd(), "docs", "openapi.yaml"), "utf8");
  const download = new URL(req.url).searchParams.has("last-ned");
  return new Response(body, { headers: {
    "Content-Type": "application/yaml; charset=utf-8",
    "Cache-Control": "private, no-store",
    "X-Robots-Tag": "noindex, nofollow",
    ...(download ? { "Content-Disposition": 'attachment; filename="restoq-openapi.yaml"' } : {}),
  } });
}
