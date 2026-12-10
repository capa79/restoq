import { apiUser, json } from "@/lib/api-auth";
import { getForecast, weatherConfigured } from "@/lib/weather";

// Vær for Oversikt: varsel for de neste dagene (MET Locationforecast) og målt vær bakover (Frost, når FROST_CLIENT_ID finnes).
// Værdata er ikke følsomme, så alle innloggede i kunden kan se dem.
export async function GET(req: Request) {
  const u = await apiUser(req);
  if (u instanceof Response) return u;
  const doc = await getForecast(u.org_id!);
  const place = doc.place?.address ?? doc.geo?.address ?? null;
  return json({
    place,
    station: doc.place ? { name: doc.place.stationName, distanceKm: doc.place.distanceKm } : null,
    forecast: doc.forecast?.days ?? [],
    forecastUpdated: doc.forecast?.updated ?? null,
    forecastError: doc.forecastError ?? null,
    observed: doc.days ?? {},
    frost: weatherConfigured(),
    frostError: doc.lastError ?? null,
  });
}
