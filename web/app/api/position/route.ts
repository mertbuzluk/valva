import { isAddress, type Hex } from "viem";
import { readPool, readUser } from "@/lib/aave";
import { cached, demoPublicClient, json, mainnetClient } from "@/lib/server";

export const dynamic = "force-dynamic";

/// Read-only position lookup for the UI (mainnet or demo copy).
export async function GET(req: Request) {
  const url = new URL(req.url);
  const address = url.searchParams.get("address") || "";
  const network = url.searchParams.get("network") === "demo" ? "demo" : "mainnet";
  if (!isAddress(address)) return json({ error: "geçersiz adres" }, 400);
  const client = network === "demo" ? demoPublicClient() : mainnetClient;
  if (!client) return json({ error: "demo ağı ayarlanmadı" }, 503);
  try {
    const [user, pool] = await Promise.all([
      readUser(client, address as Hex),
      cached(`pool:${network}`, 5_000, () => readPool(client)).then((x) => x.value),
    ]);
    return json({ network, user, prices: pool.prices, pool });
  } catch {
    return json({ error: "zincir okunamadı" }, 502);
  }
}
