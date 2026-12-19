import "server-only";
import { createPublicClient, http, type PublicClient } from "viem";
import { Demo, demoConfigFromEnv } from "./demo-core";
import { MAINNET_RPC } from "./networks";

export const mainnetClient = createPublicClient({ transport: http(MAINNET_RPC, { timeout: 15_000, retryCount: 2 }), batch: { multicall: true } }) as PublicClient;

/// Demo helper with the admin RPC. Server only: the admin RPC can mint test balances.
export function demoServer(): Demo | null {
  const cfg = demoConfigFromEnv();
  if (!cfg.valva) return null;
  if (!process.env.TENDERLY_ADMIN_RPC && !process.env.DEMO_ADMIN_RPC) return null;
  return new Demo(cfg);
}

export function demoPublicClient(): PublicClient | null {
  const cfg = demoConfigFromEnv();
  if (!cfg.valva) return null;
  return createPublicClient({ transport: http(cfg.publicRpc, { timeout: 15_000 }) }) as PublicClient;
}

/// Tiny TTL cache (per server instance) so many visitors don't hit the public RPC (22.5.1).
const cache = new Map<string, { at: number; value: unknown }>();
export async function cached<T>(key: string, ttlMs: number, fn: () => Promise<T>): Promise<{ value: T; ageSec: number; stale: boolean }> {
  const hit = cache.get(key);
  if (hit && Date.now() - hit.at < ttlMs) return { value: hit.value as T, ageSec: (Date.now() - hit.at) / 1000, stale: false };
  try {
    const value = await fn();
    cache.set(key, { at: Date.now(), value });
    return { value, ageSec: 0, stale: false };
  } catch (e) {
    if (hit) return { value: hit.value as T, ageSec: (Date.now() - hit.at) / 1000, stale: true };
    throw e;
  }
}

/// Sliding-window rate limit per key (IP, wallet). Per instance; good enough to stop spam bursts (T44).
const hits = new Map<string, number[]>();
export function rateLimit(key: string, limit: number, windowMs: number): boolean {
  const now = Date.now();
  const arr = (hits.get(key) || []).filter((t) => now - t < windowMs);
  if (arr.length >= limit) {
    hits.set(key, arr);
    return false;
  }
  arr.push(now);
  hits.set(key, arr);
  return true;
}

export function clientIp(req: Request): string {
  return req.headers.get("x-forwarded-for")?.split(",")[0].trim() || req.headers.get("x-real-ip") || "local";
}

export const json = (data: unknown, status = 200) =>
  new Response(JSON.stringify(data, (_k, v) => (typeof v === "bigint" ? v.toString() : v)), {
    status,
    headers: { "content-type": "application/json", "cache-control": "no-store" },
  });
