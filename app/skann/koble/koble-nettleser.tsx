"use client";
import { PairForm } from "../scanner";

/** Knapp som kobler denne nettleseren til kontoen med engangskoden fra QR-koden, og åpner skanneren. */
export function KobleNettleser({ code }: { code: string }) {
  return <div className="skann-koble"><PairForm initial={code} auto /></div>;
}
