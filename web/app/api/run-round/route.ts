import { encodeFunctionData, parseUnits, type Hex } from "viem";
import { valvaAbi } from "@/lib/abis";
import { BURAK_BOT_BASE, botAddress } from "@/lib/demo-core";
import { decodeValvaLogs, ensureBots } from "@/lib/bots";
import { readPool } from "@/lib/aave";
import { demoTxUrl } from "@/lib/networks";
import { clientIp, demoServer, json, rateLimit } from "@/lib/server";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

/// "Turu çalıştır": settle + execute on the demo network. The server pays the keeper gas and advances a
/// block if the network does not produce blocks by itself (22.5.2). scenario=cheat runs the
/// "Hile dene" demo: a bot borrower revokes its approval right before the round.
export async function POST(req: Request) {
  const { market = "syrupUSDC", scenario } = (await req.json().catch(() => ({}))) as { market?: string; scenario?: string };
  if (!rateLimit(`round:${clientIp(req)}`, 6, 60_000)) return json({ error: "Çok sık tur isteği. Biraz bekle." }, 429);
  const d = demoServer();
  if (!d) return json({ error: "demo ağı ayarlanmadı" }, 503);
  try {
    const poolBefore = await readPool(d.client);
    let cheater: Hex | null = null;
    if (scenario === "cheat") {
      cheater = botAddress(BURAK_BOT_BASE + 9000 + Math.floor(Math.random() * 1000));
      const amt = parseUnits("1000", 6);
      await d.makeBurak(cheater, amt);
      await d.post(cheater, "bid", "syrupUSDC", amt, 10_500); // best price: would match first
      // …then takes the approval back before the round
      await d.sendAs(cheater, "0xbc2A1FA0069e59e2552Ab40889520c7b0D413D9B", encodeFunctionData({ abi: [{ type: "function", name: "approve", stateMutability: "nonpayable", inputs: [{ type: "address" }, { type: "uint256" }], outputs: [{ type: "bool" }] }], functionName: "approve", args: [d.valva, 0n] }));
    }
    await ensureBots(d, market);
    let hashes: Hex[] = [];
    try {
      hashes = await d.runRound(market);
    } catch (e) {
      return json({ error: "Eşleşecek teklif yok (fiyatlar kesişmiyor).", detail: (e as Error).message.split("\n")[0] }, 409);
    }
    const events = await decodeValvaLogs(d, hashes);
    const poolAfter = await readPool(d.client);
    return json({
      ok: true,
      cheater,
      txs: hashes.map((h) => ({ hash: h, url: demoTxUrl(h) })),
      events,
      pool: { before: poolBefore, after: poolAfter },
    });
  } catch (e) {
    return json({ error: (e as Error).message.split("\n")[0] }, 500);
  }
  void valvaAbi;
}
