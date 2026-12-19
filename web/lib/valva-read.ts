import { parseAbiItem, type PublicClient, type Hex } from "viem";
import { valvaAbi } from "./abis";
import { MARKETS } from "./addresses";

const MULTICALL3 = "0xcA11bde05977b3631167028862bE2a173976CA11" as const;

/// Sum of active remaining USDC per side (book + waitlist). Computed off-chain to keep the contract small.
export async function openInterest(client: PublicClient, valva: Hex, asset: Hex): Promise<readonly [bigint, bigint]> {
  const lists = await client.multicall({
    multicallAddress: MULTICALL3,
    allowFailure: false,
    contracts: [
      { address: valva, abi: valvaAbi, functionName: "bookIds", args: [asset, true] },
      { address: valva, abi: valvaAbi, functionName: "waitIds", args: [asset, true] },
      { address: valva, abi: valvaAbi, functionName: "bookIds", args: [asset, false] },
      { address: valva, abi: valvaAbi, functionName: "waitIds", args: [asset, false] },
    ],
  }) as unknown as (readonly bigint[])[];
  const askIds = [...lists[0], ...lists[1]];
  const ids = [...askIds, ...lists[2], ...lists[3]];
  if (ids.length === 0) return [0n, 0n];
  const orders = (await client.multicall({
    multicallAddress: MULTICALL3,
    allowFailure: false,
    contracts: ids.map((id) => ({ address: valva, abi: valvaAbi, functionName: "orders", args: [id] })) as any,
  })) as unknown as (readonly unknown[])[];
  let asks = 0n;
  let bids = 0n;
  orders.forEach((o, i) => {
    const remaining = o[3] as bigint;
    if (i < askIds.length) asks += remaining;
    else bids += remaining;
  });
  return [asks, bids];
}

export type MarketBook = { key: string; asks: number; bids: number; quoteBps: number; quoteVolume: number; quotePairs: number };
export type RoundRow = { roundId: string; market: string; priceBps: number; pairCount: number; volume: number; tx: Hex; block: string };

/// Valva order book + quote() per market (RADAR "Valva'da bekleyen", assistant).
export async function readBooks(client: PublicClient, valva: Hex): Promise<MarketBook[]> {
  return Promise.all(
    MARKETS.map(async (m) => {
      const [oi, q] = await Promise.all([
        openInterest(client, valva, m.asset as Hex),
        client.readContract({ address: valva, abi: valvaAbi, functionName: "quote", args: [m.asset] }).catch(() => [0n, 0n, 0n]) as Promise<readonly bigint[]>,
      ]);
      return {
        key: m.key,
        asks: Number(oi[0]) / 1e6,
        bids: Number(oi[1]) / 1e6,
        quoteBps: Number(q[0]),
        quoteVolume: Number(q[1]) / 1e6,
        quotePairs: Number(q[2]),
      };
    }),
  );
}

const settledEv = parseAbiItem("event RoundSettled(uint256 indexed roundId, address indexed market, uint256 priceBps, uint256 pairCount, uint256 volume)");

/// Last rounds from RoundSettled events (looks back `span` blocks in 100-block chunks for public RPCs).
export async function readRecentRounds(client: PublicClient, valva: Hex, span = 2000n): Promise<RoundRow[]> {
  const head = await client.getBlockNumber();
  const from = head > span ? head - span : 0n;
  let logs: any[] = [];
  try {
    logs = await client.getLogs({ address: valva, event: settledEv, fromBlock: from, toBlock: head });
  } catch {
    for (let to = head; to > from && logs.length < 20; to -= 100n) {
      const l = await client.getLogs({ address: valva, event: settledEv, fromBlock: to - 99n, toBlock: to }).catch(() => []);
      logs.push(...l);
    }
  }
  return logs
    .map((l) => ({
      roundId: String(l.args.roundId),
      market: MARKETS.find((m) => m.asset.toLowerCase() === String(l.args.market).toLowerCase())?.key || "?",
      priceBps: Number(l.args.priceBps),
      pairCount: Number(l.args.pairCount),
      volume: Number(l.args.volume) / 1e6,
      tx: l.transactionHash as Hex,
      block: String(l.blockNumber),
    }))
    .sort((a, b) => Number(b.roundId) - Number(a.roundId))
    .slice(0, 10);
}
