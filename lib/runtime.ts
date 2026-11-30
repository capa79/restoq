// Hvorfor stoppet serveren? Restoq noterer hver oppstart (versjon fra RENDER_GIT_COMMIT) og hver tung jobb
// (fakturalesing, AI) som pågår. Når serveren starter igjen, ser vi på forrige oppstart:
//  - ny versjon (annen commit)         → «deploy»: ny versjon ble publisert
//  - samme versjon, avsluttet pent     → «restart»: Render startet på nytt (dvale, manuell omstart, endrede innstillinger)
//  - samme versjon, ikke avsluttet     → «crash»: prosessen ble drept, mest sannsynlig tom for minne
// Jobber som pågikk, knyttes til omstarten, så appen kan forklare hvorfor en faktura ble avbrutt.
import { randomUUID } from "node:crypto";
import { db } from "./db";

declare global {
  // eslint-disable-next-line no-var
  var __restoqBoot: { id: string; commit: string; ready?: Promise<void>; analysis?: Promise<void>; peak: number; timer?: NodeJS.Timeout; hooked?: boolean } | undefined;
}

export const COMMIT = (process.env.RENDER_GIT_COMMIT || "lokal").slice(0, 12);
const rssMb = () => Math.round(process.memoryUsage().rss / 1048576);

function boot() {
  if (!globalThis.__restoqBoot) globalThis.__restoqBoot = { id: process.env.RENDER_INSTANCE_ID ? `${process.env.RENDER_INSTANCE_ID}-${randomUUID().slice(0, 8)}` : randomUUID(), commit: COMMIT, peak: rssMb() };
  return globalThis.__restoqBoot;
}

const SCHEMA = `
CREATE TABLE IF NOT EXISTS runtime_boots (id TEXT PRIMARY KEY, commit TEXT NOT NULL, started_at TIMESTAMPTZ NOT NULL DEFAULT now(), ended_at TIMESTAMPTZ, end_reason TEXT, peak_rss_mb INT);
CREATE TABLE IF NOT EXISTS runtime_jobs (id BIGSERIAL PRIMARY KEY, boot_id TEXT NOT NULL, org_id BIGINT, what TEXT NOT NULL, bytes INT, rss_mb INT, started_at TIMESTAMPTZ NOT NULL DEFAULT now());
CREATE TABLE IF NOT EXISTS runtime_restarts (id BIGSERIAL PRIMARY KEY, at TIMESTAMPTZ NOT NULL DEFAULT now(), prev_boot TEXT, prev_commit TEXT, commit TEXT, reason TEXT NOT NULL, prev_started TIMESTAMPTZ, prev_last_seen TIMESTAMPTZ, peak_rss_mb INT, jobs JSONB NOT NULL DEFAULT '[]');
`;

/** Kjøres én gang per prosess: registrerer oppstarten og finner ut hvorfor forrige prosess stoppet. */
export function ensureBoot(): Promise<void> {
  const b = boot();
  if (!b.ready) {
    b.ready = (async () => {
      const p = await db();
      await p.query(SCHEMA);
      await p.query("INSERT INTO runtime_boots (id, commit, peak_rss_mb) VALUES ($1, $2, $3) ON CONFLICT (id) DO NOTHING", [b.id, b.commit, b.peak]);
      // Render bytter uten nedetid: ny prosess starter før den gamle får SIGTERM. Vent litt, så den gamle rekker å notere at den avsluttes pent.
      b.analysis = new Promise<void>((resolve) => { const t = setTimeout(() => analyze().catch((e) => console.error("runtime-analyse", e)).finally(resolve), Number(process.env.RUNTIME_ANALYSIS_DELAY_MS ?? 30_000)); t.unref(); });
      async function analyze() {
      const prev = (await p.query("SELECT * FROM runtime_boots WHERE id <> $1 AND started_at <= (SELECT started_at FROM runtime_boots WHERE id = $1) ORDER BY started_at DESC LIMIT 1", [b.id])).rows[0];
      if (prev) {
        const jobs = (await p.query("SELECT org_id, what, bytes, rss_mb, started_at FROM runtime_jobs WHERE boot_id <> $1", [b.id])).rows;
        const reason = prev.commit !== b.commit ? "deploy" : prev.end_reason ? "restart" : "crash";
        const lastSeen = (await p.query("SELECT max(started_at) AS t FROM runtime_jobs WHERE boot_id = $1", [prev.id])).rows[0]?.t ?? null;
        await p.query(
          "INSERT INTO runtime_restarts (prev_boot, prev_commit, commit, reason, prev_started, prev_last_seen, peak_rss_mb, jobs) VALUES ($1, $2, $3, $4, $5, $6, $7, $8)",
          [prev.id, prev.commit, b.commit, reason, prev.started_at, lastSeen, prev.peak_rss_mb, JSON.stringify(jobs)]
        );
        await p.query("DELETE FROM runtime_jobs WHERE boot_id <> $1", [b.id]);
        if (reason === "crash" || jobs.length) {
          const { logError } = await import("./error-log");
          await logError({
            source: "server",
            message: `Serveren stoppet (${reason === "deploy" ? "ny versjon" : reason === "restart" ? "omstart fra Render" : "uventet – trolig tom for minne"}). Høyeste minnebruk ${prev.peak_rss_mb ?? "?"} MB. Avbrutte jobber: ${jobs.map((j) => `${j.what}${j.bytes ? ` (${Math.round(j.bytes / 1024)} kB)` : ""}`).join(", ") || "ingen"}.`,
            path: "/runtime",
          }).catch(() => {});
        }
      }
      // Rydd gamle oppstarter (behold 50)
      await p.query("DELETE FROM runtime_boots WHERE id NOT IN (SELECT id FROM runtime_boots ORDER BY started_at DESC LIMIT 50)");
      }
      // Høyeste minnebruk oppdateres jevnlig, så vi vet hvor nær grensen serveren var før den stoppet
      if (!b.timer) {
        let saved = b.peak;
        b.timer = setInterval(() => {
          const r = rssMb();
          if (r > b.peak) b.peak = r;
          if (b.peak > saved + 10) { saved = b.peak; p.query("UPDATE runtime_boots SET peak_rss_mb = $2 WHERE id = $1", [b.id, b.peak]).catch(() => {}); }
        }, 2000);
        b.timer.unref();
      }
    })().catch((e) => { b.ready = undefined; console.error("runtime", e); });
  }
  return b.ready!;
}

/** Noter at prosessen avsluttes pent (Render sender SIGTERM ved ny versjon, omstart og dvale). Beste forsøk. */
export function installShutdownHook() {
  const b = boot();
  if (b.hooked) return;
  b.hooked = true;
  process.once("SIGTERM", () => {
    // Er det ingen andre som håndterer SIGTERM (Next.js gjør det vanligvis), avslutter vi selv når notatet er lagret
    const alone = process.listenerCount("SIGTERM") === 0;
    const done = () => { if (alone) process.exit(0); };
    const t = setTimeout(done, 3000); t.unref();
    db().then((p) => p.query("UPDATE runtime_boots SET ended_at = now(), end_reason = 'sigterm', peak_rss_mb = $2 WHERE id = $1", [b.id, b.peak])).catch(() => {}).finally(() => { clearTimeout(t); done(); });
  });
}

/** Kjør en tung jobb (fakturalesing, AI) og noter den mens den pågår. */
export async function withJob<T>(orgId: number | null, what: string, bytes: number | null, fn: () => Promise<T>): Promise<T> {
  await ensureBoot();
  const b = boot();
  const p = await db();
  const r = rssMb();
  if (r > b.peak) b.peak = r;
  const id = (await p.query("INSERT INTO runtime_jobs (boot_id, org_id, what, bytes, rss_mb) VALUES ($1, $2, $3, $4, $5) RETURNING id", [b.id, orgId, what.slice(0, 200), bytes, r]).catch(() => ({ rows: [{ id: null }] }))).rows[0]?.id;
  try {
    return await fn();
  } finally {
    if (id) await p.query("DELETE FROM runtime_jobs WHERE id = $1", [id]).catch(() => {});
    const r2 = rssMb();
    if (r2 > b.peak) { b.peak = r2; p.query("UPDATE runtime_boots SET peak_rss_mb = $2 WHERE id = $1", [b.id, b.peak]).catch(() => {}); }
  }
}

/** Oppdater hvor stor jobben er når vi vet det (f.eks. etter at fila er hentet fra Tripletex). */
export async function jobSize(what: string, bytes: number) {
  const b = boot();
  const p = await db();
  await p.query("UPDATE runtime_jobs SET bytes = $3, rss_mb = $4 WHERE boot_id = $1 AND what = $2", [b.id, what.slice(0, 200), bytes, rssMb()]).catch(() => {});
}

export async function bootInfo() {
  await ensureBoot();
  const b = boot();
  const p = await db();
  const row = (await p.query("SELECT started_at FROM runtime_boots WHERE id = $1", [b.id])).rows[0];
  return { startedAt: row?.started_at ?? null, commit: b.commit, rssMb: rssMb() };
}

/** Siste omstart etter et tidspunkt, med jobbene som tilhørte kunden. */
export async function restartSince(sinceIso: string, orgId: number | null) {
  await ensureBoot();
  await boot().analysis;
  const p = await db();
  const r = (await p.query("SELECT * FROM runtime_restarts WHERE at >= $1::timestamptz - interval '5 seconds' ORDER BY at DESC LIMIT 1", [sinceIso])).rows[0];
  if (!r) return null;
  const jobs = (r.jobs as { org_id: number | null; what: string; bytes: number | null; rss_mb: number | null }[]).filter((j) => orgId != null && Number(j.org_id) === Number(orgId)).map((j) => ({ what: j.what, bytes: j.bytes, rssMb: j.rss_mb }));
  return { at: r.at, reason: r.reason as "deploy" | "restart" | "crash", prevCommit: r.prev_commit, commit: r.commit, peakRssMb: r.peak_rss_mb, jobs };
}
