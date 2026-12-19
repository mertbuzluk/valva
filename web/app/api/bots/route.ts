import { ensureBots } from "@/lib/bots";
import { clientIp, demoServer, json, rateLimit } from "@/lib/server";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

/// Tops up bot orders on both sides (also callable from a Vercel cron).
export async function POST(req: Request) {
  if (!rateLimit(`bots:${clientIp(req)}`, 4, 60_000)) return json({ error: "Çok sık istek. Biraz bekle." }, 429);
  const d = demoServer();
  if (!d) return json({ error: "demo ağı ayarlanmadı" }, 503);
  try {
    return json({ added: await ensureBots(d) });
  } catch (e) {
    return json({ error: (e as Error).message.split("\n")[0] }, 500);
  }
}
export const GET = POST;
