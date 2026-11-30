import { apiUser, canManage, json } from "@/lib/api-auth";
import { onboardingOverview } from "@/lib/ttx-onboard";

// Kom i gang: leverandørfakturaer fra Tripletex for de siste ukene, gruppert per leverandør.
export async function GET(req: Request) {
  const u = await apiUser(req);
  if (u instanceof Response) return u;
  if (!canManage(u)) return json({ error: "Bare administrator kan hente fra regnskap." }, 403);
  const weeks = Math.min(12, Math.max(1, Math.round(Number(new URL(req.url).searchParams.get("uker")) || 8)));
  try {
    return json(await onboardingOverview(u.org_id!, weeks));
  } catch (e) {
    return json({ error: e instanceof Error ? e.message : "Kunne ikke hente fra regnskap." }, 502);
  }
}
