import { readFile } from "node:fs/promises";
import path from "node:path";
import { getCurrentUser } from "@/lib/session";
import { canUseHr } from "@/lib/hr/store";

// Klientkoden for Personal (ansattregister, kontroll, kontraktsautomat) sendes bare til kundens administrator.
let cache: string | null = null;
export async function GET() {
  const u = await getCurrentUser();
  if (!u || u.must_change_password || !(await canUseHr(u))) return new Response("Not found", { status: 404 });
  if (!cache || process.env.NODE_ENV !== "production") cache = await readFile(path.join(process.cwd(), "lib", "hr", "client.js"), "utf8");
  return new Response(cache, { headers: { "Content-Type": "text/javascript; charset=utf-8", "Cache-Control": "private, max-age=3600", "X-Content-Type-Options": "nosniff", "X-Robots-Tag": "noindex, nofollow" } });
}
