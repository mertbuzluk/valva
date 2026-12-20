"use client";
import { useEffect, useMemo, useState } from "react";
import { explorerAddress } from "@/lib/addresses";
import { fmtBps, fmtNum, short } from "@/lib/format";
import { demoTxUrl } from "@/lib/networks";

type Replay = {
  createdAt: string;
  network: string;
  forkBlock: string;
  priceBps: number;
  pairCount: number;
  volume: number;
  seconds: number;
  pool: { before: { supplied: number; borrowed: number; cash: number }; after: { supplied: number; borrowed: number; cash: number } };
  people: { address: string; side: "ask" | "bid"; amount: number; bps: number; real: boolean; orderId?: string }[];
  txs: { kind: string; hash: string; gasUsed: string }[];
  events: { event: string; args: Record<string, string>; tx: string }[];
};

export default function Tur() {
  const [rep, setRep] = useState<Replay | null>(null);
  const [missing, setMissing] = useState(false);
  const [shown, setShown] = useState(0);
  const [playing, setPlaying] = useState(false);

  useEffect(() => {
    fetch("/tur-replay.json")
      .then((r) => (r.ok ? r.json() : Promise.reject()))
      .then(setRep)
      .catch(() => setMissing(true));
  }, []);

  const pairs = useMemo(() => (rep ? rep.events.filter((e) => e.event === "PairExecuted") : []), [rep]);
  useEffect(() => {
    if (!playing) return;
    if (shown >= pairs.length) {
      setPlaying(false);
      return;
    }
    const t = setTimeout(() => setShown((s) => s + 1), 120);
    return () => clearTimeout(t);
  }, [playing, shown, pairs.length]);

  if (missing)
    return (
      <>
        <h1>Toplu Tur</h1>
        <div className="card">
          Henüz kayıtlı bir tur yok. Demo ağında <code>npm run toplu-tur</code> çalıştırınca sonuç <code>web/public/tur-replay.json</code> dosyasına kaydedilir ve burada adım adım oynatılır.
        </div>
      </>
    );
  if (!rep) return <p className="muted">Yükleniyor…</p>;

  const doneIds = new Set(pairs.slice(0, shown).flatMap((e) => [e.args.askId, e.args.bidId]));
  const asks = rep.people.filter((p) => p.side === "ask");
  const bids = rep.people.filter((p) => p.side === "bid");
  const matchedPeople = new Set(pairs.flatMap((e) => [e.args.askId, e.args.bidId])).size;
  const drained = rep.pool.before.cash - rep.pool.after.cash;
  const finished = shown >= pairs.length && pairs.length > 0;

  return (
    <>
      <h1>Toplu Tur</h1>
      <p className="sub">{asks.length} yatırımcı ve {bids.length} borçlu tek turda, tek fiyatla eşleşiyor. Solda kilitli Ayşe’ler, sağda borçlu Burak’lar.</p>
      <div className="row" style={{ marginBottom: 16 }}>
        <button className="btn" onClick={() => { setShown(0); setPlaying(true); }}>{shown ? "Baştan oynat" : "Turu oynat"}</button>
        <span className="muted">{shown}/{pairs.length} eşleşme uygulandı</span>
      </div>
      <div className="grid g2">
        <div className="card ayse">
          <h3>Ayşe’ler (yatırımcı)</h3>
          <div className="boxes">
            {asks.map((p) => {
              const done = p.orderId && doneIds.has(p.orderId);
              return <div key={p.address} title={`${short(p.address)} · ${p.amount} USDC · min ${fmtBps(p.bps)}`} className={`box ${done ? "done" : "lockA"}`}>{done ? "🔓" : "🔒"}</div>;
            })}
          </div>
        </div>
        <div className="card burak">
          <h3>Burak’lar (borçlu)</h3>
          <div className="boxes">
            {bids.map((p) => {
              const done = p.orderId && doneIds.has(p.orderId);
              return (
                <a key={p.address} href={explorerAddress(p.address)} target="_blank" title={`${short(p.address)} · ${p.amount} USDC · max ${fmtBps(p.bps)}${p.real ? " · ana ağdaki gerçek borçlu" : ""}`} className={`box ${done ? "done" : "lockB"}`}>
                  {done ? "✅" : p.real ? "💳" : "💸"}
                </a>
              );
            })}
          </div>
        </div>
      </div>
      <div style={{ height: 16 }} />
      <div className="card">
        <div className="big" style={{ fontSize: 26 }}>
          {finished ? matchedPeople : "…"} kişi eşleşti · Tur fiyatı: {fmtBps(rep.priceBps)} · Süre: {fmtNum(rep.seconds, 1)} sn · Kasadan çekilen nakit: {fmtNum(Math.max(0, drained), 0)} $
        </div>
        <p>
          Havuz: önce/sonra aynı oranda küçüldü; kasaya dokunulmadı. Yatırılan {fmtNum(rep.pool.before.supplied, 0)} → {fmtNum(rep.pool.after.supplied, 0)}, borç{" "}
          {fmtNum(rep.pool.before.borrowed, 0)} → {fmtNum(rep.pool.after.borrowed, 0)}, nakit {fmtNum(rep.pool.before.cash, 0)} → {fmtNum(rep.pool.after.cash, 0)} USDC.
        </p>
        <p className="muted" style={{ fontSize: 13 }}>
          Monad ana ağının kopyasında ({rep.network}, blok {rep.forkBlock}); {rep.people.some((p) => p.real) ? "💳 işaretli Burak’lar ana ağdaki gerçek borçluların pozisyonları. " : "Borçlular kopyada açılmış test pozisyonları. "}Toplam hacim {fmtNum(rep.volume, 0)} USDC.
        </p>
        <table>
          <thead><tr><th>Adım</th><th>İşlem</th></tr></thead>
          <tbody>
            {rep.txs.map((t) => (
              <tr key={t.hash}><td>{t.kind}</td><td>{demoTxUrl(t.hash) ? <a href={demoTxUrl(t.hash)} target="_blank">{short(t.hash)} ↗</a> : <span className="mono">{short(t.hash)}</span>}</td></tr>
            ))}
          </tbody>
        </table>
      </div>
    </>
  );
}
