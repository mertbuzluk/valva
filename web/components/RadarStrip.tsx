"use client";
import Link from "next/link";
import { fmtPct, fmtUsd } from "@/lib/format";
import { useRadar } from "./useRadar";

export function RadarStrip() {
  const r = useRadar();
  const m = r?.mainnet;
  if (!m || m.error)
    return <div className="card muted">RADAR: {m?.error || "Monad ana ağı okunuyor…"}</div>;
  return (
    <div className="card">
      <div className="row" style={{ justifyContent: "space-between" }}>
        <div className="hero" style={{ fontSize: 24 }}>
          Kasada çekilebilir: {fmtUsd(m.withdrawable)} / {fmtUsd(m.supplied)}
          <small>
            Aave USDC havuzu · doluluk {fmtPct(m.utilisation)} · yatırımcı faizi {fmtPct(m.supplyApy, 2)}
          </small>
        </div>
        <Link href="/radar" className="btn ghost">RADAR’ı aç</Link>
      </div>
      <div className="src live">canlı: Monad mainnet · blok {m.block}{m.stale ? ` · ${m.ageSec} sn önceki veri` : ""}</div>
    </div>
  );
}
