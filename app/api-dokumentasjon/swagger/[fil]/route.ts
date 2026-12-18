// Swagger UI-filene serveres fra vår egen server (pakken swagger-ui-dist), ikke fra en CDN.
// Da kjører det ikke fremmed JavaScript på restoq.no, og besøkendes IP-adresse sendes ikke til tredjepart.
import { readFile } from "node:fs/promises";
import path from "node:path";

const FILES: Record<string, string> = {
  "swagger-ui.css": "text/css; charset=utf-8",
  "swagger-ui-bundle.js": "text/javascript; charset=utf-8",
};

export async function GET(_req: Request, ctx: { params: Promise<{ fil: string }> }) {
  const { fil } = await ctx.params;
  const type = FILES[fil];
  if (!type) return new Response("Ikke funnet", { status: 404 });
  const body = await readFile(path.join(process.cwd(), "node_modules", "swagger-ui-dist", fil));
  return new Response(new Uint8Array(body), { headers: { "Content-Type": type, "Cache-Control": "public, max-age=86400" } });
}
