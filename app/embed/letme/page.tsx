import { letmeConfig, LETME_PAGES } from "@/lib/letme";
import { LetmeLogin } from "./login";

export const metadata = { title: "LetME Dispo", robots: { index: false, follow: false } };
export const dynamic = "force-dynamic";

// LetME Dispo: rammen LetME åpner (https://dispo.letme-app.com/embed/letme?page=orders#token=…).
// Leser nøkkelen fra fragmentet (sendes aldri til servere eller logger), logger inn og går til Dispo.
export default async function LetmeEmbed({ searchParams }: { searchParams: Promise<Record<string, string | undefined>> }) {
  const sp = await searchParams;
  const page = sp.page && LETME_PAGES[sp.page] ? LETME_PAGES[sp.page] : null;
  return <LetmeLogin parents={letmeConfig().parents} page={page} />;
}
