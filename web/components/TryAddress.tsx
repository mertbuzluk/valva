"use client";
import { useState } from "react";
import { explorerAddress } from "@/lib/addresses";
import { fmtNum, short } from "@/lib/format";

/// "Kendi adresini dene" (22.5.4 #2): any real Monad address, today's real position, simulated exit.
export function TryAddress() {
  const [addr, setAddr] = useState("");
  const [busy, setBusy] = useState(false);
  const [res, setRes] = useState<any>(null);
  async function run() {
    setBusy(true);
    setRes(null);
    const r = await fetch("/api/simulate", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ address: addr.trim() }) })
      .then((x) => x.json())
      .catch(() => ({ error: "istek başarısız" }));
    setRes(r);
    setBusy(false);
  }
  const col = (p: any) => (p?.collateral || []).reduce((s: number, c: any) => s + (c.key === "syrupUSDC" ? c.amount : 0), 0);
  return (
    <div className="card">
      <h2>Kendi adresini dene</h2>
      <p className="muted">Herhangi bir gerçek Monad adresi gir. Bugünkü Aave pozisyonu ana ağdan okunur, Valva takası kopyada o adres adına simüle edilir ve kopya geri alınır.</p>
      <div className="row">
        <input style={{ flex: 1, minWidth: 260 }} placeholder="0x…" value={addr} onChange={(e) => setAddr(e.target.value)} />
        <button className="btn" disabled={busy || !/^0x[0-9a-fA-F]{40}$/.test(addr.trim())} onClick={run}>{busy ? "Simüle ediliyor…" : "Simüle et"}</button>
      </div>
      {res?.error && <p className="bad">{res.error}</p>}
      {res?.mainnet && (
        <div style={{ marginTop: 12 }}>
          <p>
            <a href={explorerAddress(res.mainnet.address)} target="_blank">{short(res.mainnet.address)}</a> · gerçek ağda bugün:{" "}
            <b>{fmtNum(res.mainnet.aUsdc)} USDC</b> alacak, <b>{fmtNum(res.mainnet.debt)} USDC</b> borç
            <span className="src live"> canlı: Monad mainnet</span>
          </p>
          {res.note && <p className="muted">{res.note}</p>}
          {res.after && (
            <p className="ok">
              {res.role === "burak"
                ? `Bu takas, adresin bugünkü gerçek pozisyonuyla simüle edildi: ${fmtNum(res.amount)} USDC borç kapandı (${fmtNum(res.before.debt)} → ${fmtNum(res.after.debt)}), karşılığında ${fmtNum(col(res.before) - col(res.after))} syrupUSDC teminat verildi.`
                : `Gerçek ağda bugün çıksaydın: ${fmtNum(res.amount)} USDC alacağın karşılığında yaklaşık ${fmtNum(col(res.after) - col(res.before))} syrupUSDC eline geçerdi.`}
            </p>
          )}
        </div>
      )}
    </div>
  );
}
