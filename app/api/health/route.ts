import { NextResponse } from "next/server";
import { bootInfo } from "@/lib/runtime";

// Enkel helsesjekk: brukes av appen for å vente til serveren er oppe igjen etter en omstart.
export const dynamic = "force-dynamic";
export async function GET() {
  try {
    const b = await bootInfo();
    return NextResponse.json({ ok: true, startedAt: b.startedAt, version: b.commit }, { headers: { "Cache-Control": "no-store" } });
  } catch {
    return NextResponse.json({ ok: false }, { status: 503, headers: { "Cache-Control": "no-store" } });
  }
}
