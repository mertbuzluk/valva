"use client";
import { useCallback, useEffect, useState } from "react";
import { createPublicClient, http, type Hex } from "viem";
import { askGross, toCollateral } from "@/lib/aave";
import { MARKETS, MONAD, explorerAddress } from "@/lib/addresses";
import { fmtBps, fmtNum, short } from "@/lib/format";
import { bestCashOffer, demoChain, demoClients, getConfig, injectedWallet, postOrder, sellForCash, type CashOffer, type RuntimeConfig, type Step } from "@/lib/wallet";
import { useNetwork } from "./NetworkContext";
import { ExchangePreview } from "./ExchangePreview";

type Role = "ayse" | "burak";
type Position = { aUsdc: number; debt: number; collateral: { key: string; amount: number }[]; healthFactor: number | null; mon: number };

export function Exchange() {
  const { network } = useNetwork();
  const [cfg, setCfg] = useState<RuntimeConfig | null>(null);
  const [role, setRole] = useState<Role | null>(null);
  const [address, setAddress] = useState<Hex | null>(null);
  const [useMetaMask, setUseMetaMask] = useState(false);
  const [pos, setPos] = useState<Position | null>(null);
  const [before, setBefore] = useState<Position | null>(null);
  const [prices, setPrices] = useState<Record<string, number>>({});
  const [amount, setAmount] = useState(1000);
  const [market, setMarket] = useState<string>("syrupUSDC");
  const [bps, setBps] = useState(9850);
  const [steps, setSteps] = useState<Step[]>([]);
  const [busy, setBusy] = useState(false);
  const [round, setRound] = useState<any>(null);
  const [error, setError] = useState<string | null>(null);
  const [cashOffer, setCashOffer] = useState<CashOffer | null>(null);

  useEffect(() => {
    getConfig().then(setCfg).catch(() => {});
  }, []);
  useEffect(() => {
    setBps(role === "burak" ? 10_000 : 9850);
  }, [role]);
  useEffect(() => {
    setPos(null);
    setBefore(null);
    setRound(null);
    setSteps([]);
    setAddress(null);
  }, [network]);

  const loadPos = useCallback(
    async (addr: Hex, net: "demo" | "mainnet" = network) => {
      const r = await fetch(`/api/position?network=${net}&address=${addr}`).then((x) => x.json());
      if (r.user) {
        setPos(r.user);
        setPrices(r.prices || {});
        return r.user as Position;
      }
      return null;
    },
    [network],
  );

  // Cash door (ValvaCash): the best live USDC bid for Ayşe's amount, refreshed when it changes.
  useEffect(() => {
    if (role !== "ayse" || network !== "demo" || !cfg?.cash || !amount) {
      setCashOffer(null);
      return;
    }
    let live = true;
    demoClients()
      .then(({ pub }) => bestCashOffer(pub, cfg.cash!, BigInt(Math.round(amount * 1e6))))
      .then((o) => live && setCashOffer(o))
      .catch(() => live && setCashOffer(null));
    return () => {
      live = false;
    };
  }, [role, network, cfg, amount, pos]);

  const log = (s: Step) => setSteps((x) => [...x, s]);
  const txLink = (h?: Hex) => (h && cfg?.explorer ? `${cfg.explorer.replace(/\/$/, "")}/tx/${h}` : null);

  // ---------------------------------------------------------------- demo actions

  async function getWallet(r: Role) {
    setBusy(true);
    setError(null);
    setSteps([]);
    setRound(null);
    try {
      let addr: Hex;
      if (useMetaMask) addr = (await injectedWallet()).address;
      else addr = (await demoClients()).wallet.account!.address;
      setRole(r);
      setAddress(addr);
      log({ label: `Cüzdan: ${short(addr)}` });
      const res = await fetch("/api/demo-wallet", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ address: addr, role: r }) });
      const j = await res.json();
      if (res.ok) log({ label: r === "ayse" ? "Test parası yüklendi: Aave’ye 1.000 USDC yatırıldı (aUSDC)" : "Test pozisyonu kuruldu: syrupUSDC teminat, 1.000 USDC borç" });
      else if (res.status === 409) log({ label: "Bu cüzdan daha önce yüklenmiş; mevcut pozisyon kullanılıyor" });
      else throw new Error(j.error || "yükleme başarısız");
      const p = await loadPos(addr, "demo");
      // Ayşe: what she holds (rounded down). Burak: rounded UP so the bid covers Aave's rounding and the
      // contract repays min(bid, current debt) = the whole debt.
      if (p) setAmount((r === "ayse" ? Math.floor(p.aUsdc) : Math.ceil(p.debt)) || 1000);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }

  async function placeOrder() {
    if (!cfg?.valva || !role || !address) return;
    setBusy(true);
    setError(null);
    try {
      let pub, wallet;
      if (useMetaMask) {
        const chain = demoChain(cfg.demoRpc);
        pub = createPublicClient({ chain, transport: http(cfg.demoRpc) });
        const eth = (window as any).ethereum;
        await eth.request({
          method: "wallet_addEthereumChain",
          params: [{ chainId: "0x8f", chainName: "Monad (Valva demo)", rpcUrls: [cfg.demoRpc], nativeCurrency: { name: "MON", symbol: "MON", decimals: 18 } }],
        }).catch(() => {});
        const iw = await injectedWallet();
        wallet = { ...iw.wallet, account: { address: iw.address, type: "json-rpc" }, chain } as any;
      } else ({ pub, wallet } = await demoClients());
      setBefore(pos);
      await postOrder({ pub: pub as any, wallet, valva: cfg.valva, side: role === "ayse" ? "ask" : "bid", marketKey: market, amountUsdc: amount, bps, onStep: log });
    } catch (e) {
      setError((e as Error).message.split("\n")[0]);
    } finally {
      setBusy(false);
    }
  }

  async function sellCash() {
    if (!cfg?.cash || !cashOffer || !address) return;
    setBusy(true);
    setError(null);
    try {
      const { pub, wallet } = await demoClients();
      setBefore(pos);
      setRound(null);
      log({ label: "Nakit kapısı: aUSDC alacağın, USDC ödeyen alıcıya tek işlemde geçiyor" });
      await sellForCash({ pub, wallet, cash: cfg.cash, offer: cashOffer, amount: BigInt(Math.round(amount * 1e6)), onStep: log });
      await loadPos(address, "demo");
    } catch (e) {
      setError((e as Error).message.split("\n")[0]);
    } finally {
      setBusy(false);
    }
  }

  async function runRound(scenario?: "cheat") {
    setBusy(true);
    setBefore(pos);
    setError(null);
    log({ label: scenario === "cheat" ? "Hile denemesi: bir borçlu teklif verip son anda iznini geri çekiyor…" : "Tur çalışıyor: ön kontrol → tek fiyat → anlık borçla takas" });
    log({ label: "Demo ağında blok ilerletip her çifti tek tek takas ediyoruz; bu 1–2 dakika sürebilir, sayfayı kapatmayın." });
    try {
      const res = await fetch("/api/run-round", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ market, scenario }) });
      const j = await res.json();
      if (!res.ok) throw new Error(j.error || "tur çalışmadı");
      setRound(j);
      const settled = j.events.find((e: any) => e.event === "RoundSettled");
      if (settled) log({ label: `Tur fiyatı ${fmtBps(Number(settled.args.priceBps))} · ${settled.args.pairCount} eşleşme`, hash: j.txs[0]?.hash });
      for (const e of j.events.filter((x: any) => x.event === "OrderInvalidated"))
        log({ label: `Teklif #${e.args.id} reddedildi; depozitosu zarar gören karşı tarafa (${short(e.args.slashedTo)}) gitti. Kimse para kaybetmedi.` });
      for (const e of j.events.filter((x: any) => x.event === "PairFailed")) log({ label: `Bir çift atlandı (#${e.args.pairIndex}); diğerleri devam etti.` });
      if (address) await loadPos(address, "demo");
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }

  async function connectMainnet() {
    setError(null);
    try {
      const { address } = await injectedWallet();
      setAddress(address);
      const p = await loadPos(address, "mainnet");
      if (p) setRole(p.debt > 0 ? "burak" : "ayse");
    } catch (e) {
      setError((e as Error).message);
    }
  }

  // ---------------------------------------------------------------- derived numbers (code, not AI)

  const m = MARKETS.find((x) => x.key === market)!;
  const pU = BigInt(Math.round((prices.USDC || 1) * 1e8));
  const pC = BigInt(Math.round((prices[market] || 1) * 1e8));
  const amt = BigInt(Math.round(amount * 1e6));
  const colAtLimit = Number(toCollateral(amt, pU, pC, BigInt(role === "ayse" ? askGross(bps) : bps), m.decimals)) / 10 ** m.decimals;
  const netAyse = colAtLimit * 0.999;
  const unlocked = before && pos && role === "ayse" && pos.aUsdc < before.aUsdc - 1;
  const debtZero = before && pos && role === "burak" && pos.debt < before.debt - 1;

  const demoReady = network === "demo" && cfg?.interactive;

  // Hosted site without a demo chain: show the in-browser preview instead of disabled buttons.
  if (network === "demo" && cfg && !cfg.interactive) return <ExchangePreview />;

  return (
    <div className="grid g2">
      <div className="card howto">
        <h2>Nasıl denenir</h2>
        {network === "demo" ? (
          <ol>
            <li><b>Demo cüzdanı al:</b> MetaMask gerekmez, tarayıcında geçici bir cüzdan açılır.</li>
            <li><b>Ayşe ya da Burak ol, teklif ver:</b> miktar ve fiyat sınırını seç. Karşı tarafı botlar hazır tutar.</li>
            <li><b>Turu çalıştır</b> ve sonucu gör: öncesi/sonrası bakiyeler ve işlem kaydı.</li>
          </ol>
        ) : (
          <ol>
            <li>MetaMask’ını bağla; gerçek Aave pozisyonun Monad ana ağından okunur.</li>
            <li>Gerçek fiyatla ne alacağını/vereceğini gör.</li>
            <li>Gönder kapalı: ana ağ bağımsız denetimden sonra açılacak. Kodda değişiklik gerekmez, tek ayar yeter.</li>
          </ol>
        )}
        {!demoReady && network === "demo" && (
          <p className="warn" style={{ fontSize: 13 }}>
            Canlı demo ağı şu an bağlı değil. <a href="/tur">Toplu tur kaydını</a> izleyebilir ya da ağ anahtarından Monad ana ağını seçebilirsin.
          </p>
        )}
        {network === "demo" && (
          <>
            <div className="row" style={{ marginTop: 12 }}>
              <button className="btn ayse" disabled={busy || !demoReady} onClick={() => getWallet("ayse")}>Ayşe ol (yatırımcı)</button>
              <button className="btn burak" disabled={busy || !demoReady} onClick={() => getWallet("burak")}>Burak ol (borçlu)</button>
            </div>
            <label className="row" style={{ gap: 6 }}>
              <input type="checkbox" checked={useMetaMask} onChange={(e) => setUseMetaMask(e.target.checked)} style={{ width: "auto" }} />
              Demo cüzdanı yerine MetaMask kullan (demo ağı cüzdana eklenir)
            </label>
          </>
        )}
        {network === "mainnet" && (
          <div className="row" style={{ marginTop: 12 }}>
            <button className="btn" onClick={connectMainnet}>MetaMask bağla</button>
          </div>
        )}
        {steps.length > 0 && (
          <ul className="steps">
            {steps.map((s, i) => (
              <li key={i}>
                {s.label} {s.hash && (txLink(s.hash) ? <a href={txLink(s.hash)!} target="_blank">işlem ↗</a> : <span className="mono muted">{short(s.hash)}</span>)}
              </li>
            ))}
          </ul>
        )}
        {error && <p className="bad">{error}</p>}
      </div>

      <div className={`card ${role || ""}`}>
        <h2>{role === "burak" ? "Burak: borcunu kapat" : role === "ayse" ? "Ayşe: çıkış teklifi" : "Teklif"}</h2>
        {pos ? (
          <div className="grid g2" style={{ marginBottom: 8 }}>
            <div className="stat">
              <div className="k">Aave alacağı (aUSDC)</div>
              <div className="v">{fmtNum(pos.aUsdc)} USDC {role === "ayse" && (unlocked ? "🔓" : "🔒")}</div>
            </div>
            <div className="stat">
              <div className="k">USDC borcu</div>
              <div className="v">{fmtNum(pos.debt)} {debtZero ? "✅" : ""}</div>
            </div>
            {pos.collateral.filter((c) => c.amount > 0).map((c) => (
              <div className="stat" key={c.key}>
                <div className="k">{c.key}</div>
                <div className="v">{fmtNum(c.amount)}</div>
              </div>
            ))}
            {address && <div className="src">{network === "mainnet" ? "canlı: Monad mainnet" : "demo ağı"} · <a href={explorerAddress(address)} target="_blank">{short(address)}</a></div>}
          </div>
        ) : (
          <p className="muted">{network === "demo" ? "Önce soldan bir rol seç." : "Pozisyonunu görmek için MetaMask’ını bağla."}</p>
        )}

        {role && (
          <>
            <label>Miktar (USDC)</label>
            <input type="number" min={100} step={100} value={amount} onChange={(e) => setAmount(Number(e.target.value))} />
            <label>Teminat pazarı</label>
            <select value={market} onChange={(e) => setMarket(e.target.value)}>
              {MARKETS.map((x) => (
                <option key={x.key} value={x.key}>{x.label}</option>
              ))}
            </select>
            <label>
              {role === "ayse" ? "En düşük fiyatım (net, Aave değerinin %’si)" : "En yüksek fiyatım (Aave değerinin %’si)"}: <b>{fmtBps(bps)}</b>
            </label>
            <input type="range" min={role === "ayse" ? 9490 : 9500} max={role === "ayse" ? 10_000 : 10_500} step={10} value={bps} onChange={(e) => setBps(Number(e.target.value))} />
            <p className="muted" style={{ fontSize: 13 }}>
              {role === "ayse"
                ? `En kötü durumda ücret düştükten sonra yaklaşık ${fmtNum(netAyse)} ${market} alırsın. Tur fiyatı bundan iyi olabilir, kötü olamaz.`
                : `En fazla yaklaşık ${fmtNum(colAtLimit)} ${market} teminat verirsin; karşılığında ${fmtNum(amount)} USDC borcun kapanır.`}
              {" "}İzin yalnızca bu teklif kadar istenir.
            </p>
            <div className="row">
              {network === "demo" ? (
                <>
                  <button className="btn" disabled={busy || !demoReady || !address} onClick={placeOrder}>Teklif ver</button>
                  <button className="btn ghost" disabled={busy || !demoReady} onClick={() => runRound()}>Turu çalıştır</button>
                  <button className="btn bad" disabled={busy || !demoReady} onClick={() => runRound("cheat")}>Hile dene</button>
                </>
              ) : (
                <>
                  <button className="btn" disabled>Gönder</button>
                  <span className="muted" style={{ fontSize: 13 }}>Ana ağ, bağımsız denetimden sonra açılacak.</span>
                </>
              )}
            </div>
            {role === "ayse" && network === "demo" && cfg?.cash && (
              <div className="stat" style={{ marginTop: 12 }}>
                <div className="k">Hemen nakit lazımsa: nakit kapısı</div>
                {pos && pos.aUsdc + 0.000001 < amount ? (
                  <p className="muted" style={{ fontSize: 13 }}>aUSDC bakiyen ({fmtNum(pos.aUsdc)}) bu tutara yetmiyor; tutarı düşür ya da önce Aave'ye USDC yatır.</p>
                ) : cashOffer ? (
                  <>
                    <div className="v">%{fmtNum(cashOffer.priceBps / 100)} fiyatla {fmtNum(Number(cashOffer.toSeller) / 1e6)} USDC</div>
                    <p className="muted" style={{ fontSize: 13 }}>
                      USDC’si olan bir alıcı {fmtNum(amount)} aUSDC alacağını şimdi satın alıyor; tur beklemezsin, ücret {fmtNum(Number(cashOffer.fee) / 1e6)} USDC.
                      Alıcı, alacağı Aave’den kasa dolunca tam değerinden çeker. Teminat yerine nakit istersen bunu seç.
                    </p>
                    <button className="btn ayse" disabled={busy || !demoReady || !address} onClick={sellCash}>Hemen nakde çık</button>
                  </>
                ) : (
                  <p className="muted" style={{ fontSize: 13 }}>Şu an bu tutarı alacak bir nakit alıcısı yok; teminatla çıkış teklifi verebilirsin.</p>
                )}
              </div>
            )}
            {(unlocked || debtZero) && <p className="ok" style={{ fontSize: 18, fontWeight: 700 }}>{unlocked ? "Kilit açıldı 🔓" : "Borç sıfır ✅"}</p>}
          </>
        )}
        {round && (
          <div style={{ marginTop: 12 }}>
            <h3>Takas sonucu</h3>
            <table>
              <tbody>
                <tr><td>Kasadaki çekilebilir nakit (önce)</td><td>{fmtNum(round.pool.before.withdrawable)} USDC</td></tr>
                <tr><td>Kasadaki çekilebilir nakit (sonra)</td><td>{fmtNum(round.pool.after.withdrawable)} USDC</td></tr>
                {before && pos && (
                  <>
                    <tr><td>aUSDC önce → sonra</td><td>{fmtNum(before.aUsdc)} → {fmtNum(pos.aUsdc)}</td></tr>
                    <tr><td>Borç önce → sonra</td><td>{fmtNum(before.debt)} → {fmtNum(pos.debt)}</td></tr>
                  </>
                )}
              </tbody>
            </table>
            <div className="src demo">
              {round.txs.map((t: any, i: number) => (
                <span key={t.hash}>{t.url ? <a href={t.url} target="_blank">işlem {i + 1} ↗</a> : <span className="mono">{short(t.hash)}</span>} </span>
              ))}
            </div>
          </div>
        )}
      </div>
      <span hidden>{MONAD.chainId}</span>
    </div>
  );
}
