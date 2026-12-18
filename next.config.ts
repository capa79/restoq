import type { NextConfig } from "next";

const securityHeaders = [
  { key: "X-Content-Type-Options", value: "nosniff" },
  { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
  { key: "X-Frame-Options", value: "DENY" },
  { key: "Permissions-Policy", value: "camera=(self), microphone=(), geolocation=()" },
  { key: "Strict-Transport-Security", value: "max-age=63072000; includeSubDomains" },
  { key: "Content-Security-Policy", value: "object-src 'none'; base-uri 'self'; frame-ancestors 'none'" },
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
      { source: "/:path*", headers: securityHeaders },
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
