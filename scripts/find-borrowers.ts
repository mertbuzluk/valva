/**
 * Finds real Aave USDC borrowers on Monad mainnet (spec 22.5.4 #1) from Borrow events.
 * The public RPC limits eth_getLogs to 100-block ranges, so the scan walks back in chunks.
 * Output: deployments/borrowers.json and web/data/borrowers.json (addresses + current positions).
 *
 *   MONAD_RPC=https://rpc.monad.xyz npm run find-borrowers -- --blocks 200000 --max 60
 */
import "./env.ts";
import { writeFileSync } from "node:fs";
import { resolve } from "node:path";
import { createPublicClient, http, parseAbiItem, type Hex } from "viem";
import { MONAD, MARKETS } from "../web/lib/addresses.ts";
import { readUser } from "../web/lib/aave.ts";
import { root } from "./env.ts";

const arg = (k: string, d: number) => {
  const i = process.argv.indexOf(`--${k}`);
  return i > 0 ? Number(process.argv[i + 1]) : d;
};
const SPAN = arg("blocks", 150_000);
const MAX = arg("max", 60);
const CHUNK = 100n;

const client = createPublicClient({ transport: http(process.env.MONAD_RPC || "https://rpc.monad.xyz", { retryCount: 5, timeout: 30_000 }) });
const borrowEvent = parseAbiItem(
  "event Borrow(address indexed reserve, address user, address indexed onBehalfOf, uint256 amount, uint8 interestRateMode, uint256 borrowRate, uint16 indexed referralCode)",
);

async function main() {
  const head = await client.getBlockNumber();
  const seen = new Set<string>();
  const stop = head - BigInt(SPAN);
  let to = head;
  let scanned = 0;
  const PAR = 8;
  console.log(`scanning Borrow(USDC) events from block ${head} back ${SPAN} blocks…`);
  while (to > stop && seen.size < MAX * 4) {
    const ranges: [bigint, bigint][] = [];
    for (let i = 0; i < PAR && to > stop; i++) {
      const from = to - CHUNK + 1n;
      ranges.push([from, to]);
      to = from - 1n;
    }
    const results = await Promise.all(
      ranges.map(([fromBlock, toBlock]) =>
        client
          .getLogs({ address: MONAD.pool as Hex, event: borrowEvent, args: { reserve: MONAD.usdc as Hex }, fromBlock, toBlock })
          .catch(() => []),
      ),
    );
    for (const logs of results) for (const l of logs) seen.add((l.args.onBehalfOf as string).toLowerCase());
    scanned += ranges.length * Number(CHUNK);
    if (scanned % 20_000 < PAR * 100) process.stdout.write(`\r  ${scanned} blocks, ${seen.size} borrowers`);
  }
  console.log(`\nchecking ${seen.size} candidates…`);
  const rows = [];
  for (const a of seen) {
    try {
      const p = await readUser(client as any, a as Hex);
      const col = p.collateral.find((c) => c.amount > 0 && MARKETS.some((m) => m.key === c.key && m.emode === p.emode));
      if (p.debt >= 100 && col) rows.push({ address: a, debt: p.debt, market: col.key, collateral: col.amount, healthFactor: p.healthFactor, emode: p.emode });
    } catch {}
  }
  rows.sort((x, y) => y.debt - x.debt);
  const out = { chainId: 143, scannedFromBlock: head.toString(), spanBlocks: SPAN, createdAt: new Date().toISOString(), borrowers: rows.slice(0, MAX) };
  for (const f of ["deployments/borrowers.json", "web/data/borrowers.json"]) writeFileSync(resolve(root, f), JSON.stringify(out, null, 2));
  console.log(`saved ${out.borrowers.length} borrowers with syrupUSDC/USDe collateral`);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
