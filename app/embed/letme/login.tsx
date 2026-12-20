"use client";
import { useEffect, useState } from "react";

/** Logger inn med nøkkelen fra LetME (#token=…) og sender brukeren videre til Dispo i appen. */
export function LetmeLogin({ parents, page }: { parents: string[]; page: string | null }) {
  const [msg, setMsg] = useState("Åpner Dispo …");
  useEffect(() => {
    const post = (m: object) => { if (window.parent !== window) for (const o of parents) { try { window.parent.postMessage(m, o); } catch {} } };
    const token = new URLSearchParams(location.hash.slice(1)).get("token") ?? "";
    // Fjern nøkkelen fra adressen med en gang
    history.replaceState(null, "", location.pathname + location.search);
    if (!token) {
      const expired = new URLSearchParams(location.search).has("expired");
      setMsg(expired ? "Økten er utløpt. Åpner Dispo på nytt …" : "Mangler innloggingsnøkkel fra LetME. Åpne Dispo fra menyen i LetME.");
      post(expired ? { type: "dispo:expired" } : { type: "dispo:error", code: "missing", message: "No token" });
      return;
    }
    fetch("/api/sso/letme", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ token }), credentials: "same-origin" })
      .then(async (r) => ({ ok: r.ok, j: await r.json().catch(() => ({})) }))
      .then(({ ok, j }) => {
        if (ok && j.ok) { location.replace("/app#" + (page || j.view || "dispo")); return; }
        setMsg(j.error || "Innloggingen fra LetME feilet.");
        post({ type: j.code === "expired" || j.code === "replay" ? "dispo:expired" : "dispo:error", code: j.code || "error", message: j.error || "" });
      })
      .catch(() => { setMsg("Fikk ikke kontakt med Restoq. Prøv igjen."); post({ type: "dispo:error", code: "network", message: "Network error" }); });
  }, [parents, page]);
  return (
    <main style={{ fontFamily: "system-ui, sans-serif", padding: 32, color: "#1B1726" }}>
      <p role="status" style={{ margin: 0, fontSize: 15 }}>{msg}</p>
    </main>
  );
}
