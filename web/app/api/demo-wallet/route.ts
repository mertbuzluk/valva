import { isAddress, parseUnits, type Hex } from "viem";
import { readUser } from "@/lib/aave";
import { clientIp, demoServer, json, rateLimit } from "@/lib/server";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

const loaded = new Set<string>();

/// Loads a demo wallet with test MON and an Ayşe (aUSDC) or Burak (syrupUSDC collateral + USDC debt)
/// position on the demo network. One load per wallet (22.5.2).
export async function POST(req: Request) {
  const { address, role } = (await req.json().catch(() => ({}))) as { address?: string; role?: string };
  if (!address || !isAddress(address)) return json({ error: "geçersiz adres" }, 400);
  if (role !== "ayse" && role !== "burak") return json({ error: "rol ayse ya da burak olmalı" }, 400);
  if (!rateLimit(`wallet:${clientIp(req)}`, 5, 10 * 60_000)) return json({ error: "Bu ağdan çok fazla cüzdan istendi, biraz bekle." }, 429);
  const key = address.toLowerCase();
  const d = demoServer();
  if (!d) return json({ error: "demo ağı ayarlanmadı" }, 503);
  const before = await readUser(d.client, address as Hex);
  if (loaded.has(key) || before.aUsdc > 0 || before.debt > 0) return json({ error: "Bu cüzdana zaten test parası yüklendi.", position: before }, 409);
  loaded.add(key);
  try {
    const amt = parseUnits("1000", 6);
    if (role === "ayse") await d.makeAyse(address as Hex, amt);
    else await d.makeBurak(address as Hex, amt);
    await d.setNative(address as Hex, parseUnits("20", 18));
    return json({ ok: true, position: await readUser(d.client, address as Hex) });
  } catch (e) {
    loaded.delete(key);
    return json({ error: (e as Error).message.split("\n")[0] }, 500);
  }
}
