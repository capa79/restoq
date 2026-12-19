import type { MetadataRoute } from "next";

// Søkemotorer skal bare se de offentlige sidene. Appen, admin og API-et er bak innlogging uansett.
export default function robots(): MetadataRoute.Robots {
  return {
    rules: [{ userAgent: "*", allow: "/", disallow: ["/app", "/admin", "/utvikler", "/api/", "/v/", "/login", "/bytt-passord", "/signert", "/test", "/api-dokumentasjon", "/openapi.yaml"] }],
    sitemap: "https://restoq.no/sitemap.xml",
  };
}
