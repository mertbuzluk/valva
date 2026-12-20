"use client";
import { useEffect, useState } from "react";
import Link from "next/link";
import { fmtBps, fmtNum } from "@/lib/format";

type Replay = {
  createdAt: string;
  forkBlock: string;
  market: string;
  priceBps: number;
  pairCount: number;
  volume: number;
  people: { side: "ask" | "bid"; amount: number }[];
};

/** RADAR's "Valva'da bekleyen" block when no demo chain is connected: the book of the recorded real round. */
export function RecordedBook({ note }: { note: string }) {
  const [rep, setRep] = useState<Replay | null | undefined>(undefined);
  useEffect(() => {
    fetch("/tur-replay.json")
      .then((r) => (r.ok ? r.json() : null))
      .then(setRep)
      .catch(() => setRep(null));
  }, []);
  if (rep === undefined) return <div className="card muted">…</div>;
  if (!rep) return <div className="card muted">{note}</div>;
  const asks = rep.people.filter((p) => p.side === "ask");
  const bids = rep.people.filter((p) => p.side === "bid");
  const sum = (xs: { amount: number }[]) => xs.reduce((s, p) => s + p.amount, 0);
  return (
    <div className="card">
      <h3>{rep.market} pazarı · kaydedilmiş tur</h3>
      <table>
        <tbody>
          <tr><td>Çıkmak isteyen yatırımcılar (Ayşe)</td><td>{asks.length} kişi · {fmtNum(sum(asks), 0)} USDC</td></tr>
          <tr><td>Borç kapatmak isteyenler (Burak)</td><td>{bids.length} kişi · {fmtNum(sum(bids), 0)} USDC</td></tr>
          <tr><td>Tur fiyatı</td><td>%{fmtBps(rep.priceBps)}</td></tr>
          <tr><td>Eşleşen hacim</td><td>{fmtNum(rep.volume, 0)} USDC · {rep.pairCount} çift</td></tr>
        </tbody>
      </table>
      <div className="src demo">
        kayıt · Monad ana ağ kopyası, blok {rep.forkBlock} · {new Date(rep.createdAt).toLocaleString("tr-TR")} · <Link href="/tur">adım adım izle</Link>
      </div>
      <p className="muted" style={{ fontSize: 13, margin: "10px 0 0" }}>{note}</p>
    </div>
  );
}
