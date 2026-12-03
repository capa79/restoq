import { readFile } from "node:fs/promises";
import path from "node:path";
import { getCurrentUser } from "@/lib/session";
import { canUsePl } from "@/lib/pl/store";

// Klientkoden for P/L-modulen ligger ikke i public/, men sendes bare til kundens administrator når modulen er slått på.
let cache: string | null = null;
export async function GET() {
  const u = await getCurrentUser();
  if (!u || u.must_change_password || !(await canUsePl(u))) return new Response("Not found", { status: 404 });
  if (!cache || process.env.NODE_ENV !== "production") cache = await readFile(path.join(process.cwd(), "lib", "pl", "client.js"), "utf8");
  return new Response(cache, { headers: { "Content-Type": "text/javascript; charset=utf-8", "Cache-Control": "private, max-age=3600", "X-Content-Type-Options": "nosniff", "X-Robots-Tag": "noindex, nofollow" } });
}
