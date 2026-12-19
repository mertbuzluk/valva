/**
 * TOPLU TUR (spec §15): 50 investors and 50 borrowers clear in one round on the copy of Monad mainnet.
 * Buraks are real Monad Aave borrowers (impersonated) where available, synthetic otherwise.
 * The result (events, tx hashes, balances) is saved to web/public/tur-replay.json for the live replay.
 *
 *   npm run toplu-tur -- --n 50
 */
import { mkdirSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import { decodeEventLog, encodeFunctionData, parseUnits, type Hex } from "viem";
import { erc20Abi, valvaAbi } from "../web/lib/abis.ts";
import { MONAD, marketByKey } from "../web/lib/addresses.ts";
import { AYSE_BOT_BASE, BURAK_BOT_BASE, KEEPER_INDEX, botAddress } from "../web/lib/demo-core.ts";
import { demo, realBorrowers, rng } from "./common.ts";
import { root } from "./env.ts";

const arg = (k: string, d: number) => {
  const i = process.argv.indexOf(`--${k}`);
  return i > 0 ? Number(process.argv[i + 1]) : d;
};

type Person = { address: Hex; side: "ask" | "bid"; amount: number; bps: number; real: boolean; orderId?: string };

async function main() {
  const d = demo();
  const N = arg("n", 50);
  const rand = rng(Number(process.env.SEED || 2026));
  const market = marketByKey("syrupUSDC");
  const c = d.client;
  console.log(`TOPLU TUR: ${N}+${N} on ${d.cfg.backend}, Valva ${d.valva}`);
  const forkBlock = await c.getBlockNumber();
  await d.liftCaps();

  // 1. Investors
  const people: Person[] = [];
  for (let i = 0; i < N; i++) {
    const a = botAddress(AYSE_BOT_BASE + 300 + i);
    const amount = 500 + Math.floor(rand() * 30) * 100; // 500–3400 USDC
    await d.makeAyse(a, parseUnits(String(amount), 6));
    people.push({ address: a, side: "ask", amount, bps: 9800 + Math.floor(rand() * 16) * 10, real: false });
    process.stdout.write(`\r  ayşe ${i + 1}/${N}`);
  }
  console.log();

  // 2. Borrowers: real ones first.
  const real = realBorrowers().filter((b) => b.market === "syrupUSDC");
  let ri = 0;
  for (let i = 0; i < N; i++) {
    const bps = 9850 + Math.floor(rand() * 21) * 10; // 9850–10050
    let placed = false;
    while (!placed && ri < real.length) {
      const b = real[ri++];
      const amount = Math.max(100, Math.min(Math.floor(b.debt * 0.5), 500 + Math.floor(rand() * 30) * 100));
      try {
        await d.setNative(b.address);
        people.push({ address: b.address, side: "bid", amount, bps, real: true });
        placed = true;
      } catch {}
    }
    if (!placed) {
      const b = botAddress(BURAK_BOT_BASE + 300 + i);
      const amount = 500 + Math.floor(rand() * 30) * 100;
      await d.makeBurak(b, parseUnits(String(amount), 6));
      people.push({ address: b, side: "bid", amount, bps, real: false });
    }
    process.stdout.write(`\r  burak ${i + 1}/${N}`);
  }
  console.log();

  // 3. Orders
  const kept: Person[] = [];
  for (const p of people) {
    try {
      const h = await d.post(p.address, p.side, market.key, parseUnits(String(p.amount), 6), p.bps);
      const r = await c.getTransactionReceipt({ hash: h });
      for (const log of r.logs) {
        try {
          const ev = decodeEventLog({ abi: valvaAbi, data: log.data, topics: log.topics });
          if (ev.eventName === "AskPosted" || ev.eventName === "BidPosted") p.orderId = String((ev.args as any).id);
        } catch {}
      }
      kept.push(p);
    } catch (e) {
      console.log(`  order skipped ${p.address}: ${(e as Error).message.slice(0, 60)}`);
    }
  }

  const bal = async (p: Person) => {
    const [aU, debt, aCol, col] = await Promise.all([
      c.readContract({ address: MONAD.aUsdc as Hex, abi: erc20Abi, functionName: "balanceOf", args: [p.address] }),
      c.readContract({ address: MONAD.debtUsdc as Hex, abi: erc20Abi, functionName: "balanceOf", args: [p.address] }),
      c.readContract({ address: market.aToken, abi: erc20Abi, functionName: "balanceOf", args: [p.address] }),
      c.readContract({ address: market.asset, abi: erc20Abi, functionName: "balanceOf", args: [p.address] }),
    ]);
    return { aUsdc: Number(aU) / 1e6, debt: Number(debt) / 1e6, aCollateral: Number(aCol) / 1e6, collateral: Number(col) / 1e6 };
  };
  const pool = async () => ({
    supplied: Number(await c.readContract({ address: MONAD.aUsdc as Hex, abi: erc20Abi, functionName: "totalSupply" })) / 1e6,
    borrowed: Number(await c.readContract({ address: MONAD.debtUsdc as Hex, abi: erc20Abi, functionName: "totalSupply" })) / 1e6,
    cash: Number(await c.readContract({ address: MONAD.usdc as Hex, abi: erc20Abi, functionName: "balanceOf", args: [MONAD.aUsdc] })) / 1e6,
  });

  const before = await Promise.all(kept.map(bal));
  const poolBefore = await pool();

  // 4. The round: settle + execute(roundId, 20) × n
  const keeper = botAddress(KEEPER_INDEX);
  await d.setNative(keeper);
  await d.mine(1);
  const t0 = Date.now();
  const txs: { kind: string; hash: Hex; gasUsed: string }[] = [];
  const events: any[] = [];
  const collect = async (kind: string, hash: Hex) => {
    const r = await c.getTransactionReceipt({ hash });
    txs.push({ kind, hash, gasUsed: r.gasUsed.toString() });
    for (const log of r.logs) {
      if (log.address.toLowerCase() !== d.valva.toLowerCase()) continue;
      try {
        const ev = decodeEventLog({ abi: valvaAbi, data: log.data, topics: log.topics });
        events.push({ tx: hash, event: ev.eventName, args: Object.fromEntries(Object.entries(ev.args as any).map(([k, v]) => [k, String(v)])) });
      } catch {}
    }
  };
  await collect("settle", await d.sendAs(keeper, d.valva, encodeFunctionData({ abi: valvaAbi, functionName: "settle", args: [market.asset] }), 0n, 29_000_000n));
  for (let i = 0; i < 10; i++) {
    const rid = (await c.readContract({ address: d.valva, abi: valvaAbi, functionName: "activeRound", args: [market.asset] })) as bigint;
    if (rid === 0n) break;
    await collect(`execute #${i + 1}`, await d.sendAs(keeper, d.valva, encodeFunctionData({ abi: valvaAbi, functionName: "execute", args: [rid, 20n] }), 0n, 29_000_000n));
  }
  const seconds = (Date.now() - t0) / 1000;
  const after = await Promise.all(kept.map(bal));
  const poolAfter = await pool();

  const settled = events.find((e) => e.event === "RoundSettled");
  const executed = events.filter((e) => e.event === "PairExecuted");
  const out = {
    createdAt: new Date().toISOString(),
    network: d.cfg.backend === "tenderly" ? "Tenderly Virtual TestNet (Monad mainnet kopyası)" : "anvil (Monad mainnet kopyası)",
    forkBlock: forkBlock.toString(),
    valva: d.valva,
    market: market.key,
    priceBps: settled ? Number(settled.args.priceBps) : 0,
    pairCount: executed.length,
    volume: executed.reduce((s, e) => s + Number(e.args.amount) / 1e6, 0),
    seconds,
    pool: { before: poolBefore, after: poolAfter },
    people: kept.map((p, i) => ({ ...p, before: before[i], after: after[i] })),
    txs,
    events,
  };
  const file = resolve(root, "web/public/tur-replay.json");
  mkdirSync(resolve(root, "web/public"), { recursive: true });
  writeFileSync(file, JSON.stringify(out, null, 2));
  const matched = new Set(executed.flatMap((e) => [e.args.askId, e.args.bidId])).size;
  console.log(`\n${matched} kişi eşleşti · Tur fiyatı: ${(out.priceBps / 100).toFixed(2)} · Süre: ${seconds.toFixed(1)} sn · Kasadan çekilen nakit: ${(poolBefore.cash - poolAfter.cash).toFixed(2)} $`);
  console.log(`saved ${file}`);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
