import type { NextConfig } from "next";

const securityHeaders = [
  { key: "X-Content-Type-Options", value: "nosniff" },
  { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
  { key: "X-Frame-Options", value: "DENY" },
  { key: "Permissions-Policy", value: "camera=(self), microphone=(), geolocation=()" },
  { key: "Strict-Transport-Security", value: "max-age=63072000; includeSubDomains" },
  { key: "Content-Security-Policy", value: "object-src 'none'; base-uri 'self'; frame-ancestors 'none'" },
];

// LetME Dispo: på LetMEs underdomener (dispo.letme-app.com o.l.) kan appen vises i en ramme, men bare av LetME (frame-ancestors).
// Alle andre adresser, også restoq.no, nekter fortsatt all innramming. Leses ved bygging (miljøvariabler på Render).
const splitEnv = (v: string | undefined, d: string) => (v ?? d).split(/[\s,]+/).map((x) => x.trim()).filter(Boolean);
const letmeHosts = splitEnv(process.env.LETME_EMBED_HOSTS, "dispo.letme-app.com,dispo-test.letme-app.com").map((h) => h.toLowerCase());
const letmeParents = splitEnv(process.env.LETME_PARENT_ORIGINS, "https://app.letme-app.com").filter((o) => /^https?:\/\/[a-z0-9.-]+(:\d+)?$/i.test(o));
const letmeHostRe = `^(${letmeHosts.map((h) => h.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")).join("|")})$`;
const letmeHeaders = [
  ...securityHeaders.filter((h) => h.key !== "X-Frame-Options" && h.key !== "Content-Security-Policy"),
  { key: "Content-Security-Policy", value: `object-src 'none'; base-uri 'self'; frame-ancestors ${letmeParents.join(" ") || "'none'"}` },
];

const nextConfig: NextConfig = {
  poweredByHeader: false,
  // Nettleseren som brukes til å hente tall fra Katria skal ikke pakkes av Next
  serverExternalPackages: ["@sparticuz/chromium", "puppeteer-core", "exceljs", "unzipper"],
  experimental: { serverActions: { bodySizeLimit: "6mb" } },
  // Klikkbar prototype av den nye oppstarten (fiktive testdata, ingenting sendes): restoq.no/test
  async rewrites() {
    return [{ source: "/test", destination: "/test.html" }];
  },
  async headers() {
    return [
      { source: "/:path*", missing: [{ type: "host", value: letmeHostRe }], headers: securityHeaders },
      { source: "/:path*", has: [{ type: "host", value: letmeHostRe }], headers: letmeHeaders },
      // Swagger-siden: bare skript og stiler fra restoq.no (filene serveres fra pakken swagger-ui-dist, ikke CDN)
      { source: "/api-dokumentasjon/swagger", headers: [{ key: "Content-Security-Policy", value: "default-src 'self'; script-src 'self' 'unsafe-inline'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; connect-src 'self'; object-src 'none'; base-uri 'self'; frame-ancestors 'none'; form-action 'self'" }] },
      { source: "/v/:path*", headers: [{ key: "X-Robots-Tag", value: "noindex, nofollow" }] },
      { source: "/test", headers: [{ key: "X-Robots-Tag", value: "noindex, nofollow" }] },
      { source: "/test.html", headers: [{ key: "X-Robots-Tag", value: "noindex, nofollow" }] },
      { source: "/login", headers: [{ key: "X-Robots-Tag", value: "noindex, nofollow" }] },
    ];
  },
};
export default nextConfig;
