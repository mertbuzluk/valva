import "server-only";
import { decodeEventLog, parseUnits, type Hex } from "viem";
import { valvaAbi } from "./abis";
import { marketByKey } from "./addresses";
import { AYSE_BOT_BASE, BURAK_BOT_BASE, botAddress, type Demo } from "./demo-core";

const MIN_SIDE_USDC = 3_000;
const BOT_ORDER = 2_000;

/// Keeps both sides of the book stocked so a visitor never sees "no match" (22.5.2).
export async function ensureBots(d: Demo, marketKey = "syrupUSDC") {
  const m = marketByKey(marketKey);
  const [asks, bids] = (await d.client.readContract({ address: d.valva, abi: valvaAbi, functionName: "openInterest", args: [m.asset] })) as readonly [bigint, bigint];
  const next = Number(await d.client.readContract({ address: d.valva, abi: valvaAbi, functionName: "nextOrderId" }));
  const added: string[] = [];
  const amt = parseUnits(String(BOT_ORDER), 6);
  if (Number(asks) / 1e6 < MIN_SIDE_USDC) {
    const a = botAddress(AYSE_BOT_BASE + 1000 + (next % 5000));
    await d.makeAyse(a, amt);
    await d.post(a, "ask", m.key, amt, 9850);
    added.push(`ask ${a}`);
  }
  if (Number(bids) / 1e6 < MIN_SIDE_USDC) {
    const b = botAddress(BURAK_BOT_BASE + 1000 + (next % 5000));
    await d.makeBurak(b, amt, m.key);
    await d.post(b, "bid", m.key, amt, 10_000);
    added.push(`bid ${b}`);
  }
  return added;
}

export async function decodeValvaLogs(d: Demo, hashes: Hex[]) {
  const out: { tx: Hex; event: string; args: Record<string, string> }[] = [];
  for (const hash of hashes) {
    const r = await d.client.getTransactionReceipt({ hash });
    for (const log of r.logs) {
      if (log.address.toLowerCase() !== d.valva.toLowerCase()) continue;
      try {
        const ev = decodeEventLog({ abi: valvaAbi, data: log.data, topics: log.topics });
        out.push({ tx: hash, event: ev.eventName, args: Object.fromEntries(Object.entries((ev.args as any) || {}).map(([k, v]) => [k, String(v)])) });
      } catch {}
    }
  }
  return out;
}
