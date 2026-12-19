/**
 * Demo network helpers shared by the Next.js API routes and the TypeScript scripts.
 *
 * The demo network is a copy of Monad mainnet with the real Aave and Morpho contracts:
 *   - Tenderly Virtual TestNet (live site, 22.5.2): DEMO_BACKEND=tenderly, DEMO_ADMIN_RPC = Tenderly admin RPC
 *   - local anvil fork (development, `make demo`): DEMO_BACKEND=anvil,   DEMO_ADMIN_RPC = http://127.0.0.1:8545
 *
 * The admin RPC can set balances and send transactions from any address. It is only ever used on the
 * server (never NEXT_PUBLIC_). Bots and demo positions use impersonation, so no private key is needed;
 * the only keys in the repo are anvil's public test keys (S12).
 */
import {
  createPublicClient,
  encodeFunctionData,
  http,
  maxUint256,
  numberToHex,
  type Hex,
  type PublicClient,
} from "viem";
import { mnemonicToAccount } from "viem/accounts";
import { cashAbi, erc20Abi, poolAbi, valvaAbi } from "./abis";
import { MARKETS, MONAD, marketByKey } from "./addresses";
import { toCollateral } from "./aave";

export type Backend = "anvil" | "tenderly";

export type DemoConfig = {
  backend: Backend;
  adminRpc: string;
  publicRpc: string;
  valva?: Hex;
  cash?: Hex;
};

/// anvil's well-known public test mnemonic. Never holds real funds.
export const ANVIL_MNEMONIC = "test test test test test test test test test test test junk";

export function demoConfigFromEnv(env: Record<string, string | undefined> = process.env): DemoConfig {
  const backend = (env.DEMO_BACKEND as Backend) || (env.TENDERLY_ADMIN_RPC ? "tenderly" : "anvil");
  const adminRpc = env.DEMO_ADMIN_RPC || env.TENDERLY_ADMIN_RPC || "http://127.0.0.1:8545";
  // Never fall back to the Tenderly admin RPC for the public URL: it would leak to the browser (T45).
  const publicRpc = env.NEXT_PUBLIC_DEMO_RPC || env.TENDERLY_PUBLIC_RPC || (backend === "anvil" ? adminRpc : "");
  const valva = (env.NEXT_PUBLIC_VALVA_ADDRESS || env.VALVA_ADDRESS || undefined) as Hex | undefined;
  const cash = (env.NEXT_PUBLIC_CASH_ADDRESS || env.CASH_ADDRESS || undefined) as Hex | undefined;
  return { backend, adminRpc, publicRpc, valva, cash };
}

/// Deterministic bot / demo addresses from the public anvil mnemonic (index offsets keep roles apart).
export const botAddress = (index: number) => mnemonicToAccount(ANVIL_MNEMONIC, { addressIndex: index }).address;
export const KEEPER_INDEX = 0;
export const AYSE_BOT_BASE = 100;
export const BURAK_BOT_BASE = 200;
export const CASH_BOT_BASE = 300;

export class Demo {
  readonly cfg: DemoConfig;
  readonly client: PublicClient;
  private id = 1;

  constructor(cfg: DemoConfig) {
    this.cfg = cfg;
    this.client = createPublicClient({ transport: http(cfg.adminRpc, { timeout: 60_000 }) }) as PublicClient;
  }

  get valva(): Hex {
    if (!this.cfg.valva) throw new Error("VALVA address not configured (NEXT_PUBLIC_VALVA_ADDRESS)");
    return this.cfg.valva;
  }

  async rpc<T = any>(method: string, params: unknown[] = []): Promise<T> {
    const res = await fetch(this.cfg.adminRpc, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ jsonrpc: "2.0", id: this.id++, method, params }),
    });
    const j = await res.json();
    if (j.error) throw new Error(`${method}: ${j.error.message || JSON.stringify(j.error)}`);
    return j.result as T;
  }

  // ---------------------------------------------------------------- balances & time

  async setNative(addr: Hex, wei: bigint = 10n ** 21n) {
    if (this.cfg.backend === "tenderly") await this.rpc("tenderly_setBalance", [[addr], numberToHex(wei)]);
    else await this.rpc("anvil_setBalance", [addr, numberToHex(wei)]);
  }

  /// Gives `addr` `amount` of `token` on top of what it holds.
  async addToken(token: Hex, addr: Hex, amount: bigint) {
    const bal = (await this.client.readContract({ address: token, abi: erc20Abi, functionName: "balanceOf", args: [addr] })) as bigint;
    if (this.cfg.backend === "tenderly") {
      await this.rpc("tenderly_setErc20Balance", [token, [addr], numberToHex(bal + amount)]);
      return;
    }
    // anvil: move tokens from a large holder (Morpho holds USDC; aTokens hold their underlying).
    const holder = (token.toLowerCase() === MONAD.usdc.toLowerCase()
      ? MONAD.morpho
      : MARKETS.find((m) => m.asset.toLowerCase() === token.toLowerCase())?.aToken) as Hex;
    if (!holder) throw new Error("no holder for token");
    await this.setNative(holder);
    await this.sendAs(holder, token, encodeFunctionData({ abi: erc20Abi, functionName: "transfer", args: [addr, amount] }));
  }

  async mine(blocks = 1) {
    if (this.cfg.backend === "tenderly") await this.rpc("evm_increaseBlocks", [numberToHex(blocks)]);
    else await this.rpc("anvil_mine", [numberToHex(blocks)]);
  }

  async snapshot(): Promise<string> {
    return this.rpc("evm_snapshot", []);
  }

  async revert(id: string) {
    return this.rpc("evm_revert", [id]);
  }

  // ---------------------------------------------------------------- transactions

  /// Sends a transaction as `from` without its key (impersonation). Demo networks only.
  async sendAs(from: Hex, to: Hex, data: Hex, value = 0n, gas = 3_000_000n): Promise<Hex> {
    if (this.cfg.backend === "anvil") await this.rpc("anvil_impersonateAccount", [from]);
    try {
      const hash = await this.rpc<Hex>("eth_sendTransaction", [
        { from, to, data, value: numberToHex(value), gas: numberToHex(gas) },
      ]);
      const rcpt = await this.client.waitForTransactionReceipt({ hash, timeout: 60_000 });
      if (rcpt.status !== "success") throw new Error(`tx reverted: ${hash}`);
      return hash;
    } finally {
      if (this.cfg.backend === "anvil") await this.rpc("anvil_stopImpersonatingAccount", [from]).catch(() => {});
    }
  }

  async price(asset: Hex): Promise<bigint> {
    return this.client.readContract({
      address: MONAD.oracle as Hex,
      abi: [{ type: "function", name: "getAssetPrice", stateMutability: "view", inputs: [{ type: "address" }], outputs: [{ type: "uint256" }] }],
      functionName: "getAssetPrice",
      args: [asset],
    }) as Promise<bigint>;
  }

  /// The syrupUSDC supply cap on Monad mainnet is full (75M, 19 Dec 2026), so synthetic demo borrowers
  /// could not supply collateral. On the copy only, lift caps as Aave's risk admin would. Real borrowers
  /// already have their positions and need no change.
  async liftCaps() {
    const ap = MONAD.poolAddressesProvider as Hex;
    const read = (fn: string) =>
      this.client.readContract({ address: ap, abi: [{ type: "function", name: fn, stateMutability: "view", inputs: [], outputs: [{ type: "address" }] }], functionName: fn }) as Promise<Hex>;
    const [aclAdmin, acl, configurator] = await Promise.all([read("getACLAdmin"), read("getACLManager"), read("getPoolConfigurator")]);
    const admin = botAddress(KEEPER_INDEX);
    await this.setNative(aclAdmin);
    await this.setNative(admin);
    const fn = (name: string, inputs: { type: string }[]) => [{ type: "function", name, stateMutability: "nonpayable", inputs, outputs: [] }] as const;
    await this.sendAs(aclAdmin, acl, encodeFunctionData({ abi: fn("addRiskAdmin", [{ type: "address" }]), functionName: "addRiskAdmin", args: [admin] } as any));
    for (const asset of [MONAD.syrup, MONAD.usde, MONAD.usdc] as Hex[])
      await this.sendAs(admin, configurator, encodeFunctionData({ abi: fn("setSupplyCap", [{ type: "address" }, { type: "uint256" }]), functionName: "setSupplyCap", args: [asset, 0n] } as any));
    await this.sendAs(admin, configurator, encodeFunctionData({ abi: fn("setBorrowCap", [{ type: "address" }, { type: "uint256" }]), functionName: "setBorrowCap", args: [MONAD.usdc, 0n] } as any));
  }

  // ---------------------------------------------------------------- positions (spec §11)

  /// Ayşe: supplies USDC to Aave and holds aUSDC.
  async makeAyse(addr: Hex, usdc: bigint) {
    await this.setNative(addr);
    await this.addToken(MONAD.usdc as Hex, addr, usdc);
    await this.sendAs(addr, MONAD.usdc as Hex, encodeFunctionData({ abi: erc20Abi, functionName: "approve", args: [MONAD.pool, usdc] }));
    await this.sendAs(addr, MONAD.pool as Hex, encodeFunctionData({ abi: poolAbi, functionName: "supply", args: [MONAD.usdc, usdc, addr, 0] }));
  }

  /// Burak: supplies collateral, enters its eMode, switches collateral on (Aave 3.7 does not do it for
  /// LTV-0 assets, 22.6) and borrows `debt` USDC.
  async makeBurak(addr: Hex, debt: bigint, marketKey = "syrupUSDC") {
    const m = marketByKey(marketKey);
    const [pU, pC] = await Promise.all([this.price(MONAD.usdc as Hex), this.price(m.asset)]);
    const col = toCollateral(debt, pU, pC, 13_000n, m.decimals);
    await this.setNative(addr);
    await this.addToken(m.asset, addr, col);
    await this.sendAs(addr, m.asset, encodeFunctionData({ abi: erc20Abi, functionName: "approve", args: [MONAD.pool, col] }));
    await this.sendAs(addr, MONAD.pool as Hex, encodeFunctionData({ abi: poolAbi, functionName: "supply", args: [m.asset, col, addr, 0] }));
    await this.sendAs(addr, MONAD.pool as Hex, encodeFunctionData({ abi: poolAbi, functionName: "setUserEMode", args: [m.emode] }));
    await this.sendAs(addr, MONAD.pool as Hex, encodeFunctionData({ abi: poolAbi, functionName: "setUserUseReserveAsCollateral", args: [m.asset, true] }));
    await this.sendAs(addr, MONAD.pool as Hex, encodeFunctionData({ abi: poolAbi, functionName: "borrow", args: [MONAD.usdc, debt, 2n, 0, addr] }));
  }

  /// A cash buyer (ValvaCash): holds USDC, approves exactly the bid's cost, posts a standing bid for aUSDC.
  async postCashBid(owner: Hex, amount: bigint, priceBps: number, ttlSec = 86_400 * 7) {
    if (!this.cfg.cash) throw new Error("CASH address not configured (NEXT_PUBLIC_CASH_ADDRESS)");
    const cost = (amount * BigInt(priceBps)) / 10_000n;
    await this.setNative(owner);
    await this.addToken(MONAD.usdc as Hex, owner, cost);
    await this.sendAs(owner, MONAD.usdc as Hex, encodeFunctionData({ abi: erc20Abi, functionName: "approve", args: [this.cfg.cash, cost] }));
    const block = await this.client.getBlock();
    await this.sendAs(owner, this.cfg.cash, encodeFunctionData({ abi: cashAbi, functionName: "postBid", args: [amount, priceBps, Number(block.timestamp) + ttlSec] }));
  }

  async approve(owner: Hex, token: Hex, amount: bigint) {
    await this.sendAs(owner, token, encodeFunctionData({ abi: erc20Abi, functionName: "approve", args: [this.valva, amount] }));
  }

  async requiredDeposit(amount: bigint): Promise<bigint> {
    return this.client.readContract({ address: this.valva, abi: valvaAbi, functionName: "requiredDeposit", args: [amount] }) as Promise<bigint>;
  }

  async post(owner: Hex, side: "ask" | "bid", marketKey: string, amount: bigint, bps: number, ttlSec = 86_400) {
    const m = marketByKey(marketKey);
    const block = await this.client.getBlock();
    const deadline = Number(block.timestamp) + ttlSec;
    const dep = await this.requiredDeposit(amount);
    // UI rule (22.1): approve only what the order needs, never unlimited.
    if (side === "ask") {
      // The allowance backs all of this owner's open asks; +buffer for Aave's 1-wei rounding per partial fill.
      const open = (await this.client.readContract({ address: this.valva, abi: valvaAbi, functionName: "askOpen", args: [owner] })) as bigint;
      const total = open + amount;
      await this.approve(owner, MONAD.aUsdc as Hex, total + total / 100_000n + 10n);
    }
    else {
      const [pU, pC] = await Promise.all([this.price(MONAD.usdc as Hex), this.price(m.asset)]);
      await this.approve(owner, m.aToken, toCollateral(amount, pU, pC, BigInt(bps), m.decimals) + 10n);
    }
    const data = encodeFunctionData({
      abi: valvaAbi,
      functionName: side === "ask" ? "postAsk" : "postBid",
      args: [m.asset, amount, bps, deadline],
    });
    return this.sendAs(owner, this.valva, data, dep);
  }

  /// settle + execute until the round is done. Returns tx hashes.
  async runRound(marketKey = "syrupUSDC", keeper: Hex = botAddress(KEEPER_INDEX)) {
    const m = marketByKey(marketKey);
    await this.setNative(keeper);
    await this.mine(1); // minOrderAge = 1 on the demo deployment
    const hashes: Hex[] = [];
    hashes.push(await this.sendAs(keeper, this.valva, encodeFunctionData({ abi: valvaAbi, functionName: "settle", args: [m.asset] }), 0n, 29_000_000n));
    for (let i = 0; i < 10; i++) {
      const rid = (await this.client.readContract({ address: this.valva, abi: valvaAbi, functionName: "activeRound", args: [m.asset] })) as bigint;
      if (rid === 0n) break;
      hashes.push(await this.sendAs(keeper, this.valva, encodeFunctionData({ abi: valvaAbi, functionName: "execute", args: [rid, 20n] }), 0n, 29_000_000n));
    }
    return hashes;
  }
}

export { maxUint256 };
