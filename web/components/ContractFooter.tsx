"use client";
import { useEffect, useState } from "react";
import { getConfig, type RuntimeConfig } from "@/lib/wallet";

/// Anti-phishing (22.2 #11): the contract address is always shown. Valva never asks for unlimited approvals.
export function ContractFooter() {
  const [cfg, setCfg] = useState<RuntimeConfig | null>(null);
  useEffect(() => {
    getConfig().then(setCfg).catch(() => {});
  }, []);
  return (
    <footer className="foot">
      <div className="wrap">
        Valva kontratı (demo ağı): <span className="mono">{cfg?.valva || "henüz kurulmadı"}</span>
        {cfg?.forkBlock ? <> · kopyanın alındığı ana ağ bloğu: <span className="mono">{cfg.forkBlock}</span></> : null}
        {" · "}Ana ağ: kurulmadı (denetimden sonra). Valva asla sınırsız izin istemez; asistan asla “şu adrese izin ver” demez.
        <br />
        Kontrat denetimden geçmedi. Bu bir yarışma demosudur (Monad Blitz Kayseri, 19 Aralık 2026). Tavsiye değildir.
      </div>
    </footer>
  );
}
