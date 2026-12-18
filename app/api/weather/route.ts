import { apiUser, json } from "@/lib/api-auth";
import { getForecast, syncWeather, weatherConfigured } from "@/lib/weather";
import { db } from "@/lib/db";

// Vær for Oversikt: varsel for de neste dagene (MET Locationforecast, samme kilde som yr.no) og målt vær bakover
// (MET Frost – målestasjonen nærmest stedet, når FROST_CLIENT_ID finnes). Værdata er ikke følsomme, så alle innloggede
// i kunden kan se dem. Målt vær hentes her når det er mer enn 6 timer siden sist (første gang også to år bakover),
// fordi den planlagte kjøringen ikke er til å stole på.
export async function GET(req: Request) {
  const u = await apiUser(req);
  if (u instanceof Response) return u;
  const org = u.org_id!;
  let syncError: string | null = null;
  if (weatherConfigured()) {
    const r = (await (await db()).query("SELECT data->>'lastRun' AS last, (data ? 'sky') AS sky FROM docs WHERE org_id = $1 AND col = 'weather' AND id = 'days'", [org])).rows[0];
    const last = r?.last ? Date.parse(r.last) : 0;
    // Også én gang når skydekke-stasjonen ikke er satt opp ennå (lagt til desember 2026)
    if (Date.now() - last > 6 * 36e5 || (r && !r.sky)) {
      try { await syncWeather(org); } catch (e) { syncError = e instanceof Error ? e.message : String(e); }
    }
  }
  const doc = await getForecast(org);
  const place = doc.place?.address ?? doc.geo?.address ?? null;
  return json({
    place,
    station: doc.place ? { name: doc.place.stationName, distanceKm: doc.place.distanceKm } : null,
    sky: doc.sky && doc.place && doc.sky.station !== doc.place.station ? { name: doc.sky.name, distanceKm: doc.sky.distanceKm } : null,
    forecast: doc.forecast?.days ?? [],
    forecastUpdated: doc.forecast?.updated ?? null,
    forecastError: doc.forecastError ?? null,
    observed: doc.days ?? {},
    histFrom: doc.histFrom ?? null,
    frost: weatherConfigured(),
    frostError: syncError ?? doc.lastError ?? null,
  });
}
