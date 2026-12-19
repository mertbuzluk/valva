"use client";
import { useState } from "react";
import { useNetwork } from "@/components/NetworkContext";
import { fmtBps, fmtNum } from "@/lib/format";
import { injectedWallet } from "@/lib/wallet";

type Msg = { me: boolean; text: string; facts?: any; mode?: string };

export default function Asistan() {
  const { network } = useNetwork();
  const [address, setAddress] = useState("");
  const [input, setInput] = useState("");
  const [msgs, setMsgs] = useState<Msg[]>([
    { me: false, text: "Merhaba! Cüzdan adresini yaz ya da bağla, Aave pozisyonunu zincirden okuyup sade Türkçeyle anlatayım. Tavsiye vermem; işlemi sen imzalarsın." },
  ]);
  const [busy, setBusy] = useState(false);

  async function send(text: string) {
    setBusy(true);
    setMsgs((m) => [...m, { me: true, text: text || "Durumumu anlat." }]);
    const r = await fetch("/api/asistan", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ address: address.trim() || undefined, message: text, network }),
    })
      .then((x) => x.json())
      .catch(() => ({ error: "istek başarısız" }));
    setMsgs((m) => [...m, r.error ? { me: false, text: r.error } : { me: false, text: r.answer, facts: r.facts, mode: r.mode }]);
    setInput("");
    setBusy(false);
  }

  return (
    <>
      <h1>Asistan</h1>
      <p className="sub">Rakamları yapay zeka üretmez, kod zincirden okur ve hesaplar. Asistanın anahtarı yoktur, işlem oluşturamaz, imza isteyemez.</p>
      <div className="card">
        <div className="row" style={{ marginBottom: 12 }}>
          <input style={{ flex: 1, minWidth: 260 }} placeholder="Cüzdan adresi (0x…)" value={address} onChange={(e) => setAddress(e.target.value)} />
          <button className="btn ghost" onClick={async () => setAddress((await injectedWallet()).address)}>MetaMask’tan al</button>
          <span className="pill">{network === "demo" ? "demo ağı" : "Monad ana ağı"}</span>
        </div>
        <div className="chat">
          {msgs.map((m, i) => (
            <div key={i} className={`msg ${m.me ? "me" : "bot"}`}>
              {m.text}
              {m.facts && <Facts f={m.facts} mode={m.mode} />}
            </div>
          ))}
        </div>
        <form className="row" style={{ marginTop: 12 }} onSubmit={(e) => { e.preventDefault(); send(input); }}>
          <input style={{ flex: 1 }} placeholder="Sor: Param ne zaman çıkar? Valva ile ne alırım?" value={input} onChange={(e) => setInput(e.target.value)} maxLength={500} />
          <button className="btn" disabled={busy}>{busy ? "…" : "Gönder"}</button>
        </form>
      </div>
    </>
  );
}

/// Numbers shown under the answer come from code (facts), never from the model text (22.2 #10).
function Facts({ f, mode }: { f: any; mode?: string }) {
  return (
    <div style={{ marginTop: 10, fontSize: 12 }} className="muted">
      <div>Kaynak: {f.network} · mod: {mode}</div>
      <div>Doluluk %{fmtNum(f.pool.utilisation)} · çekilebilir {fmtNum(f.pool.withdrawable, 0)} USDC · yatırımcı faizi %{fmtNum(f.pool.supplyApy)}</div>
      {f.estimate && (
        <div>
          Teklif taslağı (koddan): {f.estimate.side === "ayse" ? "çıkış" : "borç kapatma"} · {fmtNum(f.estimate.amountUsdc)} USDC · fiyat {fmtBps(f.estimate.priceBps)} · ≈{fmtNum(f.estimate.receiveAmount)} {f.estimate.receiveAsset}. Göndermek için Eşleştir ekranındaki formu kullan.
        </div>
      )}
    </div>
  );
}
