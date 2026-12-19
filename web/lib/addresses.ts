// Monad mainnet (chain 143). Aave from the official AaveV3Monad address book (spec §9).
export const MONAD = {
  chainId: 143,
  explorer: "https://monadscan.com",
  pool: "0x69a5F9AD4f96ebf0a0C792dD42a01cC5C0102fef",
  poolAddressesProvider: "0x34793Fb9935F7bB5E5aE920fb963F39063E7A615",
  oracle: "0x0c02b2c2038066C10Eab8fe1D5Cdb73d5a78A1Bf",
  protocolDataProvider: "0xB65A68B98274ef7D9a60E0C0747dD1BEc3D32fad",
  uiPoolDataProvider: "0xa7D38785be3422c25677A8aa4a44D3a0853A3a17",
  usdc: "0x754704Bc059F8C67012fEd69BC8A327a5aafb603",
  aUsdc: "0x35a73BAcb179d3740395A3ceCc87FF2e581d6042",
  debtUsdc: "0x9F555aB84C4e0a531B50283f09Dba7A97134c4e4",
  syrup: "0xaB6e5a0C3799d020c790D34F7B2C02639e238AF7",
  aSyrup: "0xbc2A1FA0069e59e2552Ab40889520c7b0D413D9B",
  syrupPriceSource: "0xB1f36c815761a3F77CE26c013F646cdCdCd06384",
  usde: "0x5d3a1Ff2b6BAb83b63cd9AD0787074081a52ef34",
  aUsde: "0x37cAbe3eDD86165886877Cc8b6Be10269f21893d",
  usdePriceSource: "0x3abA25B23378A84FD7638E20F9Af86A66000f090",
  usdt0: "0xe7cd86e13AC4309349F30B3435a9d337750fC82D",
  morpho: "0xD5D960E8C380B724a48AC59E2DfF1b2CB4a1eAee",
} as const satisfies Record<string, string | number>;

export type Hex = `0x${string}`;

/// Collateral markets. Names and symbols come from code, never from chain data (S13).
export const MARKETS = [
  { key: "syrupUSDC", asset: MONAD.syrup as Hex, aToken: MONAD.aSyrup as Hex, decimals: 6, emode: 1, label: "syrupUSDC (Maple)" },
  { key: "USDe", asset: MONAD.usde as Hex, aToken: MONAD.aUsde as Hex, decimals: 18, emode: 2, label: "USDe (Ethena)" },
] as const;

export type MarketKey = (typeof MARKETS)[number]["key"];

export function marketByKey(key: string) {
  const m = MARKETS.find((x) => x.key === key);
  if (!m) throw new Error("unknown market");
  return m;
}

export function marketByAsset(asset: string) {
  return MARKETS.find((x) => x.asset.toLowerCase() === asset.toLowerCase());
}

export const explorerAddress = (a: string) => `${MONAD.explorer}/address/${a}`;
