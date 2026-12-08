// Felles for /api/mfa: innlogget bruker (også uten kunde), og bare fra vår egen side ved endringer
import { json } from "./api-auth";
import { getCurrentUser, sameOrigin, type CurrentUser } from "./session";

export async function mfaUser(req: Request, write = true): Promise<CurrentUser | Response> {
  if (write && !(await sameOrigin(req))) return json({ error: "Ugyldig opphav." }, 403);
  const u = await getCurrentUser();
  if (!u) return json({ error: "Du er logget ut. Logg inn på nytt." }, 401);
  return u;
}
