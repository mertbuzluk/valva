"use client";
import { createContext, useContext, useEffect, useState } from "react";
import type { NetworkKey } from "@/lib/networks";

const Ctx = createContext<{ network: NetworkKey; setNetwork: (n: NetworkKey) => void }>({ network: "demo", setNetwork: () => {} });

export function NetworkProvider({ children }: { children: React.ReactNode }) {
  const [network, setNetworkState] = useState<NetworkKey>("demo");
  useEffect(() => {
    const saved = localStorage.getItem("valva.network");
    if (saved === "mainnet" || saved === "demo") setNetworkState(saved);
  }, []);
  const setNetwork = (n: NetworkKey) => {
    localStorage.setItem("valva.network", n);
    setNetworkState(n);
  };
  return <Ctx.Provider value={{ network, setNetwork }}>{children}</Ctx.Provider>;
}

export const useNetwork = () => useContext(Ctx);

export function NetworkSwitch() {
  const { network, setNetwork } = useNetwork();
  return (
    <div className="switch" role="group" aria-label="Ağ">
      <button className={network === "demo" ? "on" : ""} onClick={() => setNetwork("demo")}>Demo (kopya)</button>
      <button className={network === "mainnet" ? "on" : ""} onClick={() => setNetwork("mainnet")}>Monad ana ağı</button>
    </div>
  );
}

export function NetworkBanner() {
  const { network } = useNetwork();
  return network === "demo" ? (
    <div className="banner">Demo — işlemler Monad ana ağının kopyası üzerindedir, gerçek para kullanılmaz.</div>
  ) : (
    <div className="banner main">Monad ana ağı: sadece okuma. Gönder butonu kapalı; ana ağ bağımsız denetimden sonra açılacak.</div>
  );
}
