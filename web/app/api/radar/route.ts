import { readPool } from "@/lib/aave";
import { demoConfigFromEnv } from "@/lib/demo-core";
import { cached, demoPublicClient, json, mainnetClient } from "@/lib/server";
import { readBooks, readRecentRounds } from "@/lib/valva-read";

export const dynamic = "force-dynamic";

/// RADAR (spec §13): pool data live from Monad mainnet (read-only), Valva book from the demo network.
export async function GET() {
  const out: Record<string, unknown> = {};
  try {
    const p = await cached("radar:mainnet", 5_000, () => readPool(mainnetClient));
    out.mainnet = { ...p.value, source: "canlı: Monad mainnet", ageSec: Math.round(p.ageSec), stale: p.stale };
  } catch (e) {
    out.mainnet = { error: "Monad RPC şu an yanıt vermiyor" };
  }
  const demo = demoPublicClient();
  const valva = demoConfigFromEnv().valva;
  if (demo && valva) {
    try {
      const d = await cached("radar:demo", 5_000, async () => {
        const [pool, books, rounds] = await Promise.all([readPool(demo), readBooks(demo, valva), readRecentRounds(demo, valva)]);
        return { pool, books, rounds };
      });
      out.demo = { ...d.value, valva, source: "demo ağı", ageSec: Math.round(d.ageSec), stale: d.stale };
    } catch {
      out.demo = { error: "demo ağına ulaşılamıyor" };
    }
  } else out.demo = { error: "Bu yayında demo ağı bağlı değil. Canlı Valva defteri ve turlar yerel demoda görünür (npm run demo); 50+50 tur kaydı Toplu Tur sayfasında." };
  return json(out);
}
