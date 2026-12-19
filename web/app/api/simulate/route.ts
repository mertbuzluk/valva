import { isAddress, parseUnits, type Hex } from "viem";
import { readUser } from "@/lib/aave";
import { MONAD } from "@/lib/addresses";
import { AYSE_BOT_BASE, BURAK_BOT_BASE, botAddress } from "@/lib/demo-core";
import { decodeValvaLogs } from "@/lib/bots";
import { clientIp, demoServer, json, mainnetClient, rateLimit } from "@/lib/server";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

/// "Kendi adresini dene" (22.5.4 #2): reads any real Monad address's Aave position on mainnet, then
/// replays an exit for it on the copy (impersonated) and rolls the copy back afterwards.
export async function POST(req: Request) {
  const { address } = (await req.json().catch(() => ({}))) as { address?: string };
  if (!address || !isAddress(address)) return json({ error: "geçersiz adres" }, 400);
  if (!rateLimit(`sim:${clientIp(req)}`, 3, 60_000)) return json({ error: "Çok sık istek. Biraz bekle." }, 429);
  const user = address as Hex;
  const mainnet = await readUser(mainnetClient, user).catch(() => null);
  if (!mainnet) return json({ error: "Monad ana ağı okunamadı" }, 502);
  const role = mainnet.debt >= 100 ? "burak" : mainnet.aUsdc >= 100 ? "ayse" : null;
  if (!role) return json({ mainnet, role: null, note: "Bu adresin Aave'de en az 100 USDC alacağı ya da borcu yok." });

  const d = demoServer();
  if (!d) return json({ mainnet, role, note: "Demo ağı ayarlanmadı; sadece ana ağ pozisyonu gösterildi." });

  const snap = await d.snapshot();
  try {
    const onCopy = await readUser(d.client, user);
    const amount = parseUnits(String(Math.floor(Math.min(role === "burak" ? onCopy.debt : onCopy.aUsdc, 5_000))), 6);
    if (amount < parseUnits("100", 6)) return json({ mainnet, role, note: "Kopyadaki pozisyon çok küçük." });
    await d.setNative(user);
    const nonce = Date.now() % 1000;
    if (role === "burak") {
      const a = botAddress(AYSE_BOT_BASE + 7000 + nonce);
      await d.makeAyse(a, amount);
      await d.post(a, "ask", "syrupUSDC", amount, 9850);
      await d.post(user, "bid", "syrupUSDC", amount, 10_000);
    } else {
      const b = botAddress(BURAK_BOT_BASE + 7000 + nonce);
      await d.makeBurak(b, amount);
      await d.post(b, "bid", "syrupUSDC", amount, 10_000);
      await d.post(user, "ask", "syrupUSDC", amount, 9850);
    }
    const hashes = await d.runRound("syrupUSDC");
    const events = await decodeValvaLogs(d, hashes);
    const after = await readUser(d.client, user);
    return json({ mainnet, role, before: onCopy, after, events, amount: Number(amount) / 1e6, collateralAsset: MONAD.syrup });
  } catch (e) {
    return json({ mainnet, role, error: (e as Error).message.split("\n")[0] }, 500);
  } finally {
    await d.revert(snap).catch(() => {});
  }
}
