"use client";
import {
  createPublicClient,
  createWalletClient,
  custom,
  http,
  type Hex,
  type PublicClient,
  type WalletClient,
} from "viem";
import { generatePrivateKey, privateKeyToAccount } from "viem/accounts";
import { cashAbi, erc20Abi, valvaAbi } from "./abis";
import { MONAD, marketByKey } from "./addresses";
import { monadDemo } from "./networks";

export type RuntimeConfig = {
  demoRpc: string;
  valva: Hex | null;
  cash: Hex | null;
  backend: string;
  interactive: boolean;
  explorer: string | null;
  forkBlock: string | null;
  mainnetValva: Hex | null;
};

let cfgPromise: Promise<RuntimeConfig> | null = null;
export const getConfig = () => (cfgPromise ??= fetch("/api/config").then((r) => r.json()));

const KEY = "valva.demoKey.v1";

/// Throw-away browser wallet for the demo network only (22.5.2). Holds test funds on the copy.
export function demoAccount() {
  let pk = localStorage.getItem(KEY) as Hex | null;
  if (!pk) {
    pk = generatePrivateKey();
    localStorage.setItem(KEY, pk);
  }
  return privateKeyToAccount(pk);
}

export function resetDemoAccount() {
  localStorage.removeItem(KEY);
}

export function demoChain(rpc: string) {
  return { ...monadDemo, rpcUrls: { default: { http: [rpc] } } } as typeof monadDemo;
}

export async function demoClients(): Promise<{ pub: PublicClient; wallet: WalletClient; cfg: RuntimeConfig }> {
  const cfg = await getConfig();
  const chain = demoChain(cfg.demoRpc);
  const account = demoAccount();
  return {
    cfg,
    pub: createPublicClient({ chain, transport: http(cfg.demoRpc) }) as PublicClient,
    wallet: createWalletClient({ account, chain, transport: http(cfg.demoRpc) }),
  };
}

/// MetaMask (or any injected wallet).
export async function injectedWallet(): Promise<{ wallet: WalletClient; address: Hex }> {
  const eth = (window as any).ethereum;
  if (!eth) throw new Error("Tarayıcıda MetaMask bulunamadı.");
  const wallet = createWalletClient({ transport: custom(eth) });
  const [address] = await wallet.requestAddresses();
  return { wallet, address };
}

export type Step = { label: string; hash?: Hex };

/// Approve exactly what the order needs (never unlimited, 22.1/22.2 #11) and post it.
export async function postOrder(opts: {
  pub: PublicClient;
  wallet: WalletClient;
  valva: Hex;
  side: "ask" | "bid";
  marketKey: string;
  amountUsdc: number;
  bps: number;
  onStep?: (s: Step) => void;
}) {
  const { pub, wallet, valva, side, bps } = opts;
  const m = marketByKey(opts.marketKey);
  const account = wallet.account!;
  const amount = BigInt(Math.round(opts.amountUsdc * 1e6));
  const chain = wallet.chain;
  let approveAmt: bigint;
  let token: Hex;
  if (side === "ask") {
    token = MONAD.aUsdc as Hex;
    // Aave rounds aToken transfers up by 1 wei, so each partial fill uses 1 wei more allowance than it moves.
    // A tiny buffer keeps an honest order valid across partial fills; Valva still only pulls the matched amount.
    // One allowance and one balance back all of this address's open asks (the contract checks the total).
    const open = (await pub.readContract({ address: valva, abi: valvaAbi, functionName: "askOpen", args: [account.address] })) as bigint;
    const bal = (await pub.readContract({ address: token, abi: erc20Abi, functionName: "balanceOf", args: [account.address] })) as bigint;
    if (bal < open + amount)
      throw new Error(
        open > 0n
          ? `Açık tekliflerin (${Number(open) / 1e6} USDC) ile bu teklif birlikte aUSDC bakiyeni (${Number(bal) / 1e6}) aşıyor. Önce bir teklifini iptal et ya da tutarı düşür.`
          : `aUSDC bakiyen (${Number(bal) / 1e6}) bu teklif için yetmiyor. Tutarı düşür ya da önce Aave'ye USDC yatır.`,
      );
    approveAmt = open + amount + (open + amount) / 100_000n + 10n;
  } else {
    token = m.aToken;
    const col = (await pub.readContract({ address: valva, abi: valvaAbi, functionName: "toCollateral", args: [m.asset, amount, BigInt(bps)] })) as bigint;
    approveAmt = col + col / 1000n + 10n; // small buffer for price moves; still bounded by the order
  }
  opts.onStep?.({ label: `İzin: ${side === "ask" ? "aUSDC" : m.key} (sadece bu teklif kadar)` });
  const h1 = await wallet.writeContract({ account, chain, address: token, abi: erc20Abi, functionName: "approve", args: [valva, approveAmt] });
  await pub.waitForTransactionReceipt({ hash: h1 });
  opts.onStep?.({ label: "İzin verildi", hash: h1 });
  const dep = (await pub.readContract({ address: valva, abi: valvaAbi, functionName: "requiredDeposit", args: [amount] })) as bigint;
  const block = await pub.getBlock();
  const deadline = Number(block.timestamp) + 86_400;
  const h2 = await wallet.writeContract({
    account,
    chain,
    address: valva,
    abi: valvaAbi,
    functionName: side === "ask" ? "postAsk" : "postBid",
    args: [m.asset, amount, bps, deadline],
    value: dep,
  });
  await pub.waitForTransactionReceipt({ hash: h2 });
  opts.onStep?.({ label: `Teklif verildi (${Number(dep) / 1e18} MON depozito)`, hash: h2 });
  return h2;
}

export type CashOffer = { id: bigint; priceBps: number; available: bigint; toSeller: bigint; fee: bigint };

/// Best live cash bid that can take `amount` aUSDC right now (ValvaCash checks the buyer's real USDC).
export async function bestCashOffer(pub: PublicClient, cash: Hex, amount: bigint): Promise<CashOffer | null> {
  const [id, priceBps, avail] = (await pub.readContract({ address: cash, abi: cashAbi, functionName: "bestBid", args: [amount, 200n] })) as readonly [bigint, bigint, bigint];
  if (priceBps === 0n) return null;
  const [toSeller, fee] = (await pub.readContract({ address: cash, abi: cashAbi, functionName: "quote", args: [amount, Number(priceBps)] })) as readonly [bigint, bigint];
  return { id, priceBps: Number(priceBps), available: avail, toSeller, fee };
}

/// Ayşe sells aUSDC into the best cash bid: approve exactly this sale (+Aave rounding buffer), then sell.
export async function sellForCash(opts: { pub: PublicClient; wallet: WalletClient; cash: Hex; offer: CashOffer; amount: bigint; onStep?: (s: Step) => void }) {
  const { pub, wallet, cash, offer, amount } = opts;
  const account = wallet.account!;
  const chain = wallet.chain;
  opts.onStep?.({ label: "İzin: aUSDC (sadece bu satış kadar)" });
  const h1 = await wallet.writeContract({ account, chain, address: MONAD.aUsdc as Hex, abi: erc20Abi, functionName: "approve", args: [cash, amount + amount / 100_000n + 10n] });
  await pub.waitForTransactionReceipt({ hash: h1 });
  opts.onStep?.({ label: "İzin verildi", hash: h1 });
  const h2 = await wallet.writeContract({ account, chain, address: cash, abi: cashAbi, functionName: "sell", args: [offer.id, amount, offer.priceBps] });
  const r = await pub.waitForTransactionReceipt({ hash: h2 });
  if (r.status !== "success") throw new Error("Satış gerçekleşmedi (alıcı teklifi değişmiş olabilir).");
  opts.onStep?.({ label: `Nakit geldi: ${(Number(offer.toSeller) / 1e6).toLocaleString("tr-TR")} USDC (fiyat %${(offer.priceBps / 100).toLocaleString("tr-TR")}, ücret ${(Number(offer.fee) / 1e6).toLocaleString("tr-TR")} USDC)`, hash: h2 });
}
