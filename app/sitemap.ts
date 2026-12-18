import type { MetadataRoute } from "next";

export default function sitemap(): MetadataRoute.Sitemap {
  const base = "https://restoq.no";
  return [
    { url: `${base}/`, changeFrequency: "weekly", priority: 1 },
    { url: `${base}/api-dokumentasjon`, changeFrequency: "monthly", priority: 0.5 },
    { url: `${base}/personvern`, changeFrequency: "yearly", priority: 0.3 },
  ];
}
