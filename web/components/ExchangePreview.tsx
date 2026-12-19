"use client";
import { useMemo, useState } from "react";
import { fmtNum } from "@/lib/format";
import { RecordedRound } from "./RecordedRound";

/**
 * Preview mode for the hosted site when no demo chain (Tenderly / anvil) is connected.
 * It runs Valva's matching rule (spec §5: uniform price, midpoint of the last crossing pair,
 * 95–105% bounds, 0.1% fee on the collateral) in the browser against a fixed sample book.
 * Nothing is sent to any chain; the real swap runs on a Monad mainnet copy with `npm run demo`.
 */

type Role = "ayse" | "burak";
type Order = { who: string; amount: number; bps: number; mine?: boolean };

const FEE_BPS = 10;
const MIN_PRICE = 9_500;
const MAX_PRICE = 10_500;

// Sample counterparties (same shape as the demo bots: several Ayşe asks, several Burak bids).
const SAMPLE_ASKS: Order[] = [
  { who: "Ayşe #1", amount: 2_000, bps: 9_900 },
  { who: "Ayşe #2", amount: 1_500, bps: 9_930 },
  { who: "Ayşe #3", amount: 3_000, bps: 9_960 },
];
const SAMPLE_BIDS: Order[] = [
  { who: "Burak #1", amount: 2_500, bps: 10_000 },
  { who: "Burak #2", amount: 1_000, bps: 9_980 },
  { who: "Burak #3", amount: 2_000, bps: 9_950 },
];
// Cash door sample bids (USDC buyers of aUSDC), like the demo's cash buyer bots.
const CASH_BIDS = [9_920, 9_900];

/** Ask limits are grossed up by the fee so the seller's own floor holds after the fee (as in Valva.sol). */
const gross = (bps: number) => Math.ceil((bps * 10_000) / (10_000 - FEE_BPS));

function match(asks: Order[], bids: Order[]) {
  const a = asks.map((o) => ({ ...o, lim: gross(o.bps), left: o.amount })).sort((x, y) => x.lim - y.lim);
  const b = bids.map((o) => ({ ...o, lim: o.bps, left: o.amount })).sort((x, y) => y.lim - x.lim);
  const pairs: { ask: string; bid: string; amount: number; askMine?: boolean; bidMine?: boolean }[] = [];
  let i = 0;
  let j = 0;
  let lastAsk = 0;
  let lastBid = 0;
  while (i < a.length && j < b.length && a[i].lim <= b[j].lim) {
    const amt = Math.min(a[i].left, b[j].left);
    pairs.push({ ask: a[i].who, bid: b[j].who, amount: amt, askMine: a[i].mine, bidMine: b[j].mine });
    lastAsk = a[i].lim;
    lastBid = b[j].lim;
    a[i].left -= amt;
    b[j].left -= amt;
    if (a[i].left === 0) i++;
    if (b[j].left === 0) j++;
  }
  if (!pairs.length) return null;
  const price = Math.min(MAX_PRICE, Math.max(MIN_PRICE, Math.floor((lastAsk + lastBid) / 2)));
  return { price, pairs };
}

export function ExchangePreview() {
  const [role, setRole] = useState<Role>("ayse");
  const [amount, setAmount] = useState(1_000);
  const [bps, setBps] = useState(9_850);
  const [ran, setRan] = useState(false);

  const result = useMemo(() => {
    const mine: Order = { who: role === "ayse" ? "Sen (Ayşe)" : "Sen (Burak)", amount, bps, mine: true };
    return role === "ayse" ? match([...SAMPLE_ASKS, mine], SAMPLE_BIDS) : match(SAMPLE_ASKS, [...SAMPLE_BIDS, mine]);
  }, [role, amount, bps]);

  const myFill = result?.pairs.filter((p) => (role === "ayse" ? p.askMine : p.bidMine)).reduce((s, p) => s + p.amount, 0) ?? 0;
  const colValue = result ? (myFill * result.price) / 10_000 : 0;
  const fee = colValue * (FEE_BPS / 10_000);
  const cashGross = (amount * CASH_BIDS[0]) / 10_000;
  const cashFee = Math.ceil(cashGross * 10) / 10_000;

  return (
    <>
    <RecordedRound />
    <div className="grid g2">
      <div className="card howto">
        <h2>Nasıl denenir</h2>
        <p className="muted" style={{ fontSize: 13 }}>
          <b>Önizleme modu:</b> Valva’nın tek fiyat kuralı tarayıcında, örnek bir defterle hesaplanır; zincire işlem gitmez.
          Gerçek takası Monad ana ağının kopyasında, gerçek Aave ve Morpho ile görmek için: <code>npm run demo</code> (README §7).
          Gerçek bir 50+50 tur kaydı için <a href="/tur">TOPLU TUR</a>.
        </p>
        <ol>
          <li><b>Ayşe ya da Burak ol</b>, miktar ve fiyat sınırını seç.</li>
          <li><b>Turu hesapla:</b> herkes aynı fiyatı alır, kimse kendi sınırından kötü fiyat almaz.</li>
          <li>Ayşe için <b>nakit kapısı</b>: USDC alıcısına anında satış.</li>
        </ol>
      </div>
      <div className="card">
        <div style={{ display: "flex", gap: 8, marginBottom: 12 }}>
          <button className={`btn ayse ${role === "ayse" ? "" : "ghost"}`} onClick={() => { setRole("ayse"); setBps(9_850); setRan(false); }}>Ayşe (yatırımcı)</button>
          <button className={`btn burak ${role === "burak" ? "" : "ghost"}`} onClick={() => { setRole("burak"); setBps(10_000); setRan(false); }}>Burak (borçlu)</button>
        </div>
        <label>
          Miktar (USDC)
          <input type="number" min={100} step={100} value={amount} onChange={(e) => { setAmount(Math.max(0, Number(e.target.value))); setRan(false); }} />
        </label>
        <label>
          {role === "ayse" ? "En az kabul edeceğin teminat değeri (%)" : "En fazla vereceğin teminat değeri (%)"}
          <input type="number" min={95} max={105} step={0.05} value={bps / 100} onChange={(e) => { setBps(Math.round(Number(e.target.value) * 100)); setRan(false); }} />
        </label>
        <div style={{ display: "flex", gap: 8, marginTop: 8 }}>
          <button className="btn" disabled={amount < 100} onClick={() => setRan(true)}>Turu hesapla</button>
        </div>
        {ran && (
          <div style={{ marginTop: 12 }}>
            {!result || myFill === 0 ? (
              <p className="warn">Bu fiyat sınırıyla bu turda eşleşme yok; teklifin defterde bekler. Sınırı {role === "ayse" ? "düşürmeyi" : "yükseltmeyi"} dene.</p>
            ) : (
              <>
                <h3>Tur sonucu</h3>
                <p>Tur fiyatı <b>%{fmtNum(result.price / 100)}</b>. Senin dolan miktarın <b>{fmtNum(myFill)} USDC</b>.</p>
                <p>
                  {role === "ayse"
                    ? `Alacağın ${fmtNum(myFill)} USDC azalır; karşılığında ücret düştükten sonra ${fmtNum(colValue - fee)} $ değerinde syrupUSDC alırsın.`
                    : `Borcun ${fmtNum(myFill)} USDC azalır; karşılığında ${fmtNum(colValue)} $ değerinde teminatın Ayşe'ye geçer.`}
                </p>
                <table>
                  <thead><tr><th>Ayşe</th><th>Burak</th><th>Miktar</th></tr></thead>
                  <tbody>
                    {result.pairs.map((p, k) => (
                      <tr key={k}><td>{p.ask}</td><td>{p.bid}</td><td>{fmtNum(p.amount)} USDC</td></tr>
                    ))}
                  </tbody>
                </table>
              </>
            )}
          </div>
        )}
        {role === "ayse" && (
          <div className="stat" style={{ marginTop: 12 }}>
            <div className="k">Hemen nakit lazımsa: nakit kapısı</div>
            <div className="v">%{fmtNum(CASH_BIDS[0] / 100)} fiyatla {fmtNum(cashGross - cashFee)} USDC</div>
            <p className="muted" style={{ fontSize: 13 }}>USDC’si olan bir alıcı {fmtNum(amount)} aUSDC alacağını tek işlemde satın alır; ücret {fmtNum(cashFee)} USDC.</p>
          </div>
        )}
      </div>
    </div>
    </>
  );
}
