import { defineChain } from "viem";

/// Two networks, one codebase (22.5.4): "demo" = copy of Monad mainnet (Tenderly Virtual TestNet or local
/// anvil), "mainnet" = real Monad, read-only in this app.
export type NetworkKey = "demo" | "mainnet";

export const MAINNET_RPC = process.env.MONAD_RPC || process.env.NEXT_PUBLIC_MONAD_RPC || "https://rpc.monad.xyz";
/// Public RPC of the demo network. Safe to expose: Tenderly's public RPC cannot set balances.
export const DEMO_RPC =
  process.env.NEXT_PUBLIC_DEMO_RPC || process.env.TENDERLY_PUBLIC_RPC || "http://127.0.0.1:8545";
/// Valva on the demo network. Set after deploy (deployments/demo.json or env).
export const DEMO_VALVA = (process.env.NEXT_PUBLIC_VALVA_ADDRESS || "") as `0x${string}` | "";
/// Valva on mainnet: empty until audited and deployed (22.5.4).
export const MAINNET_VALVA = (process.env.NEXT_PUBLIC_MAINNET_VALVA_ADDRESS || "") as `0x${string}` | "";
/// Public explorer for demo transactions (Tenderly), e.g. https://dashboard.tenderly.co/explorer/vnet/<id>
export const DEMO_EXPLORER = process.env.NEXT_PUBLIC_DEMO_EXPLORER || "";

export const monadMainnet = defineChain({
  id: 143,
  name: "Monad",
  nativeCurrency: { name: "MON", symbol: "MON", decimals: 18 },
  rpcUrls: { default: { http: [MAINNET_RPC] } },
  blockExplorers: { default: { name: "MonadScan", url: "https://monadscan.com" } },
});

export const monadDemo = defineChain({
  id: 143,
  name: "Monad (Valva demo kopyası)",
  nativeCurrency: { name: "MON", symbol: "MON", decimals: 18 },
  rpcUrls: { default: { http: [DEMO_RPC] } },
  testnet: true,
});

export function demoTxUrl(hash: string) {
  return DEMO_EXPLORER ? `${DEMO_EXPLORER.replace(/\/$/, "")}/tx/${hash}` : "";
}
