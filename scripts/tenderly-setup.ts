/**
 * Live demo network (22.5.2): creates a Tenderly Virtual TestNet forked from Monad mainnet (143),
 * deploys Valva with the demo parameters, prepares bot positions and takes a snapshot.
 *
 * Needs in .env (never committed): TENDERLY_ACCESS_KEY, TENDERLY_ACCOUNT, TENDERLY_PROJECT
 *   npm run tenderly-setup               # new VNet + deploy + bots + snapshot
 *   npm run tenderly-setup -- --reset    # revert to the saved snapshot
 *
 * Prints the values to put in Vercel: TENDERLY_ADMIN_RPC (server only), NEXT_PUBLIC_DEMO_RPC,
 * NEXT_PUBLIC_VALVA_ADDRESS, NEXT_PUBLIC_DEMO_EXPLORER.
 */
import { execFileSync } from "node:child_process";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import { mnemonicToAccount } from "viem/accounts";
import { Demo, ANVIL_MNEMONIC } from "../web/lib/demo-core.ts";
import { root } from "./env.ts";

const stateFile = resolve(root, "deployments/tenderly.json");

async function api(path: string, body?: unknown) {
  const key = process.env.TENDERLY_ACCESS_KEY;
  const acct = process.env.TENDERLY_ACCOUNT;
  const proj = process.env.TENDERLY_PROJECT;
  if (!key || !acct || !proj) throw new Error("TENDERLY_ACCESS_KEY, TENDERLY_ACCOUNT and TENDERLY_PROJECT are required in .env");
  const res = await fetch(`https://api.tenderly.co/api/v1/account/${acct}/project/${proj}${path}`, {
    method: body ? "POST" : "GET",
    headers: { "X-Access-Key": key, "content-type": "application/json" },
    body: body ? JSON.stringify(body) : undefined,
  });
  const j = await res.json();
  if (!res.ok) throw new Error(`Tenderly ${res.status}: ${JSON.stringify(j)}`);
  return j;
}

async function main() {
  if (process.argv.includes("--reset")) {
    const s = JSON.parse(readFileSync(stateFile, "utf8"));
    const d = new Demo({ backend: "tenderly", adminRpc: s.adminRpc, publicRpc: s.publicRpc, valva: s.valva });
    await d.revert(s.snapshot);
    const snap = await d.snapshot(); // evm_revert consumes the snapshot; take a fresh one
    writeFileSync(stateFile, JSON.stringify({ ...s, snapshot: snap }, null, 2));
    console.log("reverted to the initial snapshot");
    return;
  }

  const slug = `valva-${Date.now().toString(36)}`;
  const vnet = await api("/vnets", {
    slug,
    display_name: "Valva demo (Monad mainnet copy)",
    fork_config: { network_id: 143, block_number: "latest" },
    virtual_network_config: { chain_config: { chain_id: 143 } },
    sync_state_config: { enabled: false },
    explorer_page_config: { enabled: true, verification_visibility: "bytecode" },
  });
  const rpcs: { name: string; url: string }[] = vnet.rpcs || [];
  const adminRpc = rpcs.find((r) => /admin/i.test(r.name))?.url;
  const publicRpc = rpcs.find((r) => /public/i.test(r.name))?.url;
  if (!adminRpc || !publicRpc) throw new Error(`unexpected VNet response: ${JSON.stringify(vnet).slice(0, 400)}`);
  const explorer = vnet.explorer_page_config?.public_url || vnet.public_explorer_url || "";
  console.log(`VNet ${vnet.id}\n admin  ${adminRpc}\n public ${publicRpc}`);

  // K13: block production — check whether blocks advance on their own; minOrderAge=1 + evm_increaseBlocks covers both.
  const d0 = new Demo({ backend: "tenderly", adminRpc, publicRpc });
  const deployer = mnemonicToAccount(ANVIL_MNEMONIC, { addressIndex: 0 });
  await d0.setNative(deployer.address);

  // Deploy with the demo parameters (100 USDC / unlimited / 1 block).
  const pk = "0x" + Buffer.from(deployer.getHdKey().privateKey!).toString("hex");
  execFileSync(
    "forge",
    ["script", "script/Deploy.s.sol", "--rpc-url", adminRpc, "--broadcast", "--private-key", pk, "--slow", "--skip-simulation"],
    { cwd: resolve(root, "contracts"), stdio: "inherit", env: { ...process.env, DEPLOY_NAME: "demo", MIN_ORDER_AGE: "1" } },
  );
  const deployed = JSON.parse(readFileSync(resolve(root, "deployments/demo.json"), "utf8"));
  const valva = deployed.valva;
  const cash = deployed.cash;

  // Bots + positions
  execFileSync("npx", ["tsx", "scripts/setup-positions.ts", "--ayse", "10", "--burak", "10"], {
    cwd: root,
    stdio: "inherit",
    env: { ...process.env, DEMO_BACKEND: "tenderly", DEMO_ADMIN_RPC: adminRpc, VALVA_ADDRESS: valva, CASH_ADDRESS: cash, DEPLOY_NAME: "demo" },
  });

  const d = new Demo({ backend: "tenderly", adminRpc, publicRpc, valva });
  const snapshot = await d.snapshot();
  const forkBlock = await d.client.getBlockNumber();
  writeFileSync(stateFile, JSON.stringify({ id: vnet.id, adminRpc, publicRpc, explorer, valva, snapshot, forkBlock: forkBlock.toString() }, null, 2));
  console.log(`\nSnapshot ${snapshot}. Put these in Vercel (Settings → Environment Variables):`);
  console.log(`  TENDERLY_ADMIN_RPC=${adminRpc}        (server only, never NEXT_PUBLIC_)`);
  console.log(`  NEXT_PUBLIC_DEMO_RPC=${publicRpc}`);
  console.log(`  NEXT_PUBLIC_VALVA_ADDRESS=${valva}`);
  console.log(`  NEXT_PUBLIC_CASH_ADDRESS=${cash}`);
  console.log(`  NEXT_PUBLIC_DEMO_EXPLORER=${explorer}`);
  console.log(`  NEXT_PUBLIC_FORK_BLOCK=${forkBlock}`);
  if (!existsSync(resolve(root, "web/public/tur-replay.json"))) console.log("Tip: run `npm run toplu-tur` against this VNet to record the replay.");
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
