"use client";
import { useEffect, useState } from "react";
import Link from "next/link";
import { fmtNum } from "@/lib/format";

type Replay = {
  network: string;
  forkBlock: string;
  priceBps: number;
  pairCount: number;
  volume: number;
  pool: { before: { cash: number }; after: { cash: number } };
  txs: { kind: string; gasUsed: string }[];
  events: { event: string }[];
};

/** Summary of the real round recorded on a Monad mainnet copy (web/public/tur-replay.json). */
export function RecordedRound() {
  const [rep, setRep] = useState<Replay | null>(null);
  useEffect(() => {
    fetch("/tur-replay.json")
      .then((r) => (r.ok ? r.json() : null))
      .then(setRep)
      .catch(() => {});
  }, []);
  if (!rep) return null;
  const slashed = rep.events.filter((e) => e.event === "OrderInvalidated").length;
  const gas = rep.txs.reduce((s, t) => s + Number(t.gasUsed), 0);
  return (
    <div className="card" style={{ marginBottom: 18 }}>
      <h3>Kaydedilmiş gerçek tur</h3>
      <p style={{ margin: "0 0 14px" }}>
        Monad ana ağının kopyasında (blok {rep.forkBlock}), gerçek Aave ve Morpho üzerinde çalıştırılıp kaydedildi. İşlem kayıtları ve bakiyeler dosyada.
      </p>
      <div className="grid g4">
        <div className="stat"><div className="k">Eşleşen çift</div><div className="v">{rep.pairCount}</div></div>
        <div className="stat"><div className="k">Tur fiyatı</div><div className="v">%{fmtNum(rep.priceBps / 100)}</div></div>
        <div className="stat"><div className="k">Takas edilen</div><div className="v">{fmtNum(rep.volume)} $</div></div>
        <div className="stat"><div className="k">Kasadan çekilen nakit</div><div className="v">{fmtNum(Math.max(0, rep.pool.before.cash - rep.pool.after.cash))} $</div></div>
      </div>
      <p className="muted" style={{ fontSize: 13, margin: "14px 0 0" }}>
        {rep.txs.length} işlem, toplam {fmtNum(gas / 1e6)}M gaz, {slashed} ceza. <Link href="/tur">Turu adım adım izle →</Link>
      </p>
    </div>
  );
}
