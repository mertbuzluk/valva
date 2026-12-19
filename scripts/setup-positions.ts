/**
 * Prepares Ayşe / Burak positions on the demo network (spec §11, K9) and fills the book with bot orders
 * so a visitor always finds a counterparty (22.5.2).
 *
 *   npm run setup-positions -- --ayse 10 --burak 10
 */
import { parseUnits, type Hex } from "viem";
import { AYSE_BOT_BASE, BURAK_BOT_BASE, CASH_BOT_BASE, botAddress } from "../web/lib/demo-core.ts";
import { MONAD } from "../web/lib/addresses.ts";
import { demo, realBorrowers, rng } from "./common.ts";

const arg = (k: string, d: number) => {
  const i = process.argv.indexOf(`--${k}`);
  return i > 0 ? Number(process.argv[i + 1]) : d;
};

async function main() {
  const d = demo();
  const nA = arg("ayse", 10);
  const nB = arg("burak", 10);
  const rand = rng(7);
  console.log(`demo backend=${d.cfg.backend} valva=${d.valva}`);
  await d.liftCaps();

  for (let i = 0; i < nA; i++) {
    const a = botAddress(AYSE_BOT_BASE + i);
    const amt = parseUnits(String(500 + Math.floor(rand() * 20) * 100), 6);
    await d.makeAyse(a, amt);
    const bps = 9800 + Math.floor(rand() * 15) * 10; // 9800–9940
    await d.post(a, "ask", "syrupUSDC", amt, bps);
    console.log(`ayşe bot ${a} ${Number(amt) / 1e6} USDC @ ${bps}`);
  }

  // Burak side: real Monad borrowers first (impersonated on the copy), synthetic ones after that.
  const real = realBorrowers().filter((b) => b.market === "syrupUSDC");
  for (let i = 0; i < nB; i++) {
    const bps = 9950 + Math.floor(rand() * 10) * 10; // 9950–10040
    if (i < real.length) {
      const b = real[i];
      const amt = parseUnits(String(Math.max(100, Math.min(Math.floor(b.debt * 0.5), 5000))), 6);
      await d.setNative(b.address as Hex);
      try {
        await d.post(b.address as Hex, "bid", "syrupUSDC", amt, bps);
        console.log(`burak (real) ${b.address} ${Number(amt) / 1e6} USDC @ ${bps}`);
        continue;
      } catch (e) {
        console.log(`real borrower ${b.address} skipped: ${(e as Error).message.slice(0, 80)}`);
      }
    }
    const b = botAddress(BURAK_BOT_BASE + i);
    const amt = parseUnits(String(500 + Math.floor(rand() * 20) * 100), 6);
    await d.makeBurak(b, amt);
    await d.post(b, "bid", "syrupUSDC", amt, bps);
    console.log(`burak bot ${b} ${Number(amt) / 1e6} USDC @ ${bps}`);
  }
  // Cash door (ValvaCash): two USDC buyers so "Hemen nakde çık" always has a live bid.
  if (d.cfg.cash) {
    for (const [i, bps] of [[0, 9920], [1, 9900]] as const) {
      const c = botAddress(CASH_BOT_BASE + i);
      await d.postCashBid(c, parseUnits("50000", 6), bps);
      console.log(`cash buyer ${c} 50000 aUSDC @ ${bps}`);
    }
  }
  void MONAD;
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
