import { demoConfigFromEnv } from "@/lib/demo-core";
import { json } from "@/lib/server";

export const dynamic = "force-dynamic";

/// Public, non-secret runtime config for the browser.
export async function GET() {
  const c = demoConfigFromEnv();
  const hasAdmin = Boolean(process.env.TENDERLY_ADMIN_RPC || process.env.DEMO_ADMIN_RPC);
  return json({
    demoRpc: c.publicRpc,
    valva: c.valva || null,
    cash: c.cash || null,
    backend: c.backend,
    interactive: Boolean(c.valva && hasAdmin),
    explorer: process.env.NEXT_PUBLIC_DEMO_EXPLORER || null,
    forkBlock: process.env.NEXT_PUBLIC_FORK_BLOCK || null,
    mainnetValva: process.env.NEXT_PUBLIC_MAINNET_VALVA_ADDRESS || null,
  });
}
