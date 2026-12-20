import { NextRequest, NextResponse } from "next/server";

// Rask første sjekk: uten innloggings-cookie sendes man til /login.
// Selve kontrollen av sesjonen (mot databasen) skjer i sidene og API-ene.
const SESSION_COOKIE = "restoq_session";

// LetME Dispo: på LetMEs underdomener vises bare Dispo. Admin og utviklersider finnes ikke der, og uten økt
// sendes rammen til /embed/letme, som ber LetME om en ny innloggingsnøkkel (dispo:expired).
const LETME_HOSTS = (process.env.LETME_EMBED_HOSTS ?? "dispo.letme-app.com,dispo-test.letme-app.com").split(/[\s,]+/).map((h) => h.trim().toLowerCase()).filter(Boolean);

export function proxy(request: NextRequest) {
  const host = (request.headers.get("x-forwarded-host") ?? request.headers.get("host") ?? "").split(",")[0].trim().toLowerCase().split(":")[0];
  if (LETME_HOSTS.includes(host)) {
    const path = request.nextUrl.pathname;
    if (!(path === "/app" || path.startsWith("/app/"))) return new NextResponse("Not found", { status: 404 });
    if (!request.cookies.get(SESSION_COOKIE)?.value) {
      const url = request.nextUrl.clone();
      url.pathname = "/embed/letme";
      url.search = "?expired=1";
      return NextResponse.redirect(url);
    }
  }
  if (!request.cookies.get(SESSION_COOKIE)?.value) {
    const url = request.nextUrl.clone();
    url.pathname = "/login";
    url.search = "";
    url.searchParams.set("next", request.nextUrl.pathname);
    return NextResponse.redirect(url);
  }
  const res = NextResponse.next();
  res.headers.set("X-Robots-Tag", "noindex, nofollow");
  res.headers.set("Cache-Control", "private, no-store");
  return res;
}

export const config = { matcher: ["/app", "/app/:path*", "/admin", "/admin/:path*", "/bytt-passord", "/api-dokumentasjon", "/api-dokumentasjon/:path*", "/openapi.yaml"] };
