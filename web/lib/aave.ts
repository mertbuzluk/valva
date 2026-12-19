import type { PublicClient } from "viem";
import { erc20Abi, oracleAbi, poolAbi } from "./abis";
import { MARKETS, MONAD, type Hex } from "./addresses";

/// Standard Multicall3 (same address on every EVM chain, deployed on Monad). Our clients have no `chain`, so viem needs it explicitly.
const MULTICALL3 = "0xcA11bde05977b3631167028862bE2a173976CA11" as const;

const RAY = 10n ** 27n;
const SECONDS_PER_YEAR = 31_536_000;

/// Aave returns rates as APR in ray. Display as APY % (compounded per second), like the Aave UI.
export function rayToApyPct(rate: bigint): number {
  const apr = Number((rate * 1_000_000n) / RAY) / 1_000_000;
  return (Math.pow(1 + apr / SECONDS_PER_YEAR, SECONDS_PER_YEAR) - 1) * 100;
}

export type PoolState = {
  block: string;
  timestamp: number;
  supplied: number; // USDC
  borrowed: number;
  withdrawable: number;
  utilisation: number; // %
  supplyApy: number;
  borrowApy: number;
  collateral: { key: string; supplied: number; idle: number }[];
  prices: Record<string, number>; // USD
};

const n6 = (x: bigint) => Number(x) / 1e6;
const nDec = (x: bigint, d: number) => Number(x) / 10 ** d;

/// RADAR (spec §13): everything read directly from chain, one multicall.
export async function readPool(client: PublicClient): Promise<PoolState> {
  const block = await client.getBlock();
  const calls = [
    { address: MONAD.aUsdc as Hex, abi: erc20Abi, functionName: "totalSupply" },
    { address: MONAD.debtUsdc as Hex, abi: erc20Abi, functionName: "totalSupply" },
    { address: MONAD.usdc as Hex, abi: erc20Abi, functionName: "balanceOf", args: [MONAD.aUsdc] },
    { address: MONAD.pool as Hex, abi: poolAbi, functionName: "getReserveData", args: [MONAD.usdc] },
    ...MARKETS.map((m) => ({ address: m.aToken, abi: erc20Abi, functionName: "totalSupply" })),
    ...MARKETS.map((m) => ({ address: m.asset, abi: erc20Abi, functionName: "balanceOf", args: [m.aToken] })),
    { address: MONAD.oracle as Hex, abi: oracleAbi, functionName: "getAssetPrice", args: [MONAD.usdc] },
    ...MARKETS.map((m) => ({ address: MONAD.oracle as Hex, abi: oracleAbi, functionName: "getAssetPrice", args: [m.asset] })),
  ] as const;
  const r = await client.multicall({ contracts: calls as any, allowFailure: false, blockNumber: block.number, multicallAddress: MULTICALL3 });
  const supplied = r[0] as bigint;
  const borrowed = r[1] as bigint;
  const cash = r[2] as bigint;
  const reserve = r[3] as any;
  const k = 4;
  const nm = MARKETS.length;
  const collateral = MARKETS.map((m, i) => ({
    key: m.key,
    supplied: nDec(r[k + i] as bigint, m.decimals),
    idle: nDec(r[k + nm + i] as bigint, m.decimals),
  }));
  const prices: Record<string, number> = { USDC: Number(r[k + 2 * nm] as bigint) / 1e8 };
  MARKETS.forEach((m, i) => (prices[m.key] = Number(r[k + 2 * nm + 1 + i] as bigint) / 1e8));
  return {
    block: block.number.toString(),
    timestamp: Number(block.timestamp),
    supplied: n6(supplied),
    borrowed: n6(borrowed),
    withdrawable: n6(cash),
    utilisation: supplied > 0n ? (Number(borrowed) / Number(supplied)) * 100 : 0,
    supplyApy: rayToApyPct(BigInt(reserve.currentLiquidityRate)),
    borrowApy: rayToApyPct(BigInt(reserve.currentVariableBorrowRate)),
    collateral,
    prices,
  };
}

export type UserPosition = {
  address: Hex;
  aUsdc: number; // supplied USDC (investor side)
  debt: number; // USDC debt (borrower side)
  collateral: { key: string; amount: number; valueUsd: number }[];
  healthFactor: number | null;
  emode: number;
  mon: number;
};

export async function readUser(client: PublicClient, user: Hex): Promise<UserPosition> {
  const calls = [
    { address: MONAD.aUsdc as Hex, abi: erc20Abi, functionName: "balanceOf", args: [user] },
    { address: MONAD.debtUsdc as Hex, abi: erc20Abi, functionName: "balanceOf", args: [user] },
    { address: MONAD.pool as Hex, abi: poolAbi, functionName: "getUserAccountData", args: [user] },
    { address: MONAD.pool as Hex, abi: poolAbi, functionName: "getUserEMode", args: [user] },
    ...MARKETS.map((m) => ({ address: m.aToken, abi: erc20Abi, functionName: "balanceOf", args: [user] })),
    ...MARKETS.map((m) => ({ address: MONAD.oracle as Hex, abi: oracleAbi, functionName: "getAssetPrice", args: [m.asset] })),
  ] as const;
  const [r, mon] = await Promise.all([
    client.multicall({ contracts: calls as any, allowFailure: false, multicallAddress: MULTICALL3 }),
    client.getBalance({ address: user }),
  ]);
  const acct = r[2] as readonly bigint[];
  const hf = acct[5];
  return {
    address: user,
    aUsdc: n6(r[0] as bigint),
    debt: n6(r[1] as bigint),
    healthFactor: hf > 10n ** 30n ? null : Number(hf) / 1e18,
    emode: Number(r[3] as bigint),
    collateral: MARKETS.map((m, i) => {
      const amount = nDec(r[4 + i] as bigint, m.decimals);
      const price = Number(r[4 + MARKETS.length + i] as bigint) / 1e8;
      return { key: m.key, amount, valueUsd: amount * price };
    }),
    mon: Number(mon) / 1e18,
  };
}

/// Off-chain mirror of Valva._toCollateral (used where no contract exists, e.g. mainnet mode).
export function toCollateral(usdcAmount: bigint, pUsdc: bigint, pCol: bigint, bps: bigint, colDecimals: number): bigint {
  return (usdcAmount * pUsdc * bps * 10n ** BigInt(colDecimals)) / (pCol * 10_000n * 1_000_000n);
}

export const FEE_BPS = 10;
/// Gross price an ask needs so the net after the 0.1% fee is still minBps (mirror of Valva._askGross).
export const askGross = (minBps: number) => Math.ceil((minBps * 10_000) / (10_000 - FEE_BPS));
