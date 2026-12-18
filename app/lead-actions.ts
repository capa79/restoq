"use server";
import { redirect } from "next/navigation";
import { audit, db } from "@/lib/db";
import { sendMail } from "@/lib/mail";
import { clientIp } from "@/lib/session";
import { noteFail, tooManyFails } from "@/lib/rate-limit";

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export async function leadAction(form: FormData) {
  if (String(form.get("website") ?? "")) redirect("/?takk=1#kontakt"); // honningkrukke mot roboter
  const ip = await clientIp();
  if (tooManyFails(`lead:${ip}`)) redirect("/?feil=mange#kontakt");
  const g = (k: string, max = 200) => String(form.get(k) ?? "").replace(/\u0000/g, "").trim().slice(0, max);
  // Felt på én linje: ingen linjeskift eller kontrolltegn (de havner i e-postens emnefelt)
  const line = (k: string, max: number) => g(k, max * 2).replace(/[\u0000-\u001f\u007f]+/g, " ").replace(/\s+/g, " ").trim().slice(0, max);
  const name = line("name", 100), company = line("company", 120), email = line("email", 160).toLowerCase(), phone = line("phone", 40), venues = line("venues", 20), message = g("message", 2000);
  if (!name || !EMAIL_RE.test(email)) redirect("/?feil=mangler#kontakt");
  noteFail(`lead:${ip}`); // maks 8 henvendelser per IP per kvarter
  const p = await db();
  await p.query("INSERT INTO leads (name, company, email, phone, venues, message) VALUES ($1, $2, $3, $4, $5, $6)", [name, company, email, phone, venues, message]);
  await audit(email, "sendte henvendelse", company);
  const to = (process.env.LEADS_EMAIL ?? process.env.ADMIN_EMAIL ?? "").trim();
  if (to) await sendMail(to, `Ny henvendelse fra ${company || name} – Restoq`, `Navn: ${name}\nFirma: ${company}\nE-post: ${email}\nTelefon: ${phone}\nAntall steder: ${venues}\n\n${message}`);
  redirect("/?takk=1#kontakt");
}
