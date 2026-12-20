"use client";
import { useRadar } from "@/components/useRadar";
import { RecordedBook } from "@/components/RecordedBook";
import { fmtBps, fmtNum, fmtPct, fmtUsd } from "@/lib/format";
import { demoTxUrl } from "@/lib/networks";

function Stat({ k, v, src }: { k: string; v: string; src: "live" | "demo" }) {
  return (
    <div className="card stat">
      <div className="k">{k}</div>
      <div className="v">{v}</div>
      <div className={`src ${src}`}>{src === "live" ? "canlı: Monad mainnet" : "demo ağı"}</div>
    </div>
  );
}

export default function Radar() {
  const r = useRadar(10_000);
  const m = r?.mainnet;
  const d = r?.demo;
  return (
    <>
      <h1>RADAR</h1>
      <p className="sub">Monad Aave USDC havuzunun durumu doğrudan ana ağdan okunur (salt okuma), 10 saniyede bir yenilenir. Valva teklifleri ve turları demo ağından gelir.</p>
      {!m ? (
        <div className="card muted">Yükleniyor…</div>
      ) : m.error ? (
        <div className="card bad">{m.error}</div>
      ) : (
        <>
          <div className="card">
            <div className="hero">
              Kasada çekilebilir: {fmtUsd(m.withdrawable)} / {fmtUsd(m.supplied)}
              <small>Yatırılan paranın {fmtPct(100 - m.utilisation)}’i şu an çekilebilir. Gerisi borçta.</small>
            </div>
            <div className="bar" style={{ marginTop: 12 }}><div style={{ width: `${Math.min(100, m.utilisation)}%` }} /></div>
            <div className="src live">canlı: Monad mainnet · blok {m.block}{m.stale ? ` · ${m.ageSec} sn önceki veri (RPC yanıt vermedi)` : ""}</div>
          </div>
          <div style={{ height: 16 }} />
          <div className="grid g4">
            <Stat k="Yatırılan USDC" v={fmtUsd(m.supplied)} src="live" />
            <Stat k="Borçtaki USDC" v={fmtUsd(m.borrowed)} src="live" />
            <Stat k="Çekilebilir nakit" v={fmtUsd(m.withdrawable)} src="live" />
            <Stat k="Doluluk" v={fmtPct(m.utilisation)} src="live" />
            <Stat k="Yatırımcı faizi (yıllık)" v={fmtPct(m.supplyApy, 2)} src="live" />
            <Stat k="Borç faizi (yıllık)" v={fmtPct(m.borrowApy, 2)} src="live" />
            {m.collateral.map((c: any) => (
              <Stat key={c.key} k={`${c.key} teminat toplamı`} v={fmtUsd(c.supplied * (m.prices[c.key] || 1))} src="live" />
            ))}
          </div>
        </>
      )}
      <div style={{ height: 24 }} />
      <h2>Valva’da bekleyen</h2>
      {!d ? (
        <div className="card muted">…</div>
      ) : d.error ? (
        <RecordedBook note={d.error} />
      ) : (
        <>
          <div className="grid g2">
            {d.books.map((b: any) => (
              <div className="card" key={b.key}>
                <h3>{b.key} pazarı</h3>
                <table>
                  <tbody>
                    <tr><td>Çıkmak isteyen yatırımcılar (Ayşe)</td><td>{fmtNum(b.asks, 0)} USDC</td></tr>
                    <tr><td>Borç kapatmak isteyenler (Burak)</td><td>{fmtNum(b.bids, 0)} USDC</td></tr>
                    <tr><td>Şu anki tahmini tur fiyatı</td><td>{b.quoteBps ? fmtBps(b.quoteBps) : "eşleşme yok"}</td></tr>
                    <tr><td>Eşleşecek hacim</td><td>{fmtNum(b.quoteVolume, 0)} USDC · {b.quotePairs} çift</td></tr>
                  </tbody>
                </table>
                <div className="src demo">demo ağı · Valva {d.valva}</div>
              </div>
            ))}
          </div>
          <div style={{ height: 16 }} />
          <div className="card">
            <h3>Son turlar</h3>
            {d.rounds.length === 0 ? (
              <p className="muted">Henüz tur yok.</p>
            ) : (
              <table>
                <thead><tr><th>Tur</th><th>Pazar</th><th>Fiyat</th><th>Çift</th><th>Hacim</th><th>İşlem</th></tr></thead>
                <tbody>
                  {d.rounds.map((x: any) => (
                    <tr key={x.roundId}>
                      <td>#{x.roundId}</td><td>{x.market}</td><td>{fmtBps(x.priceBps)}</td><td>{x.pairCount}</td><td>{fmtNum(x.volume, 0)} USDC</td>
                      <td>{demoTxUrl(x.tx) ? <a href={demoTxUrl(x.tx)} target="_blank">↗</a> : <span className="mono">{x.tx.slice(0, 10)}</span>}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
            <div className="src demo">demo ağı · RoundSettled olayları</div>
          </div>
        </>
      )}
    </>
  );
}
