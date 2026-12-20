#!/usr/bin/env node
// Boots the hosted demo network: anvil fork -> deploy -> demo positions, with the RPC proxy up from
// the first second (it answers 503 on /rpc and /admin until the network is ready).
import { spawn, spawnSync } from "node:child_process";
import { createServer } from "node:http";
import { existsSync, mkdirSync, readFileSync } from "node:fs";

const PORT = Number(process.env.PORT || 8080);
const TOKEN = process.env.ADMIN_TOKEN || "";
const MONAD_RPC = process.env.MONAD_RPC || "https://rpc.monad.xyz";
const ANVIL = "http://127.0.0.1:8545";
const ANVIL_PK = "0xac0974bec39a17e36ba4a6b4d238ff944bacb478cbed5efcae784d7bf4f2ff80"; // public anvil key #0
if (TOKEN.length < 24) {
  console.error("ADMIN_TOKEN (>= 24 chars) is required");
  process.exit(1);
}

let ready = false;
let status = "starting";
let addresses = {};

// Methods the public endpoint allows: reads, gas, receipts, and signed transactions.
const PUBLIC = /^(eth_(chainId|blockNumber|call|estimateGas|gasPrice|maxPriorityFeePerGas|feeHistory|getBalance|getCode|getStorageAt|getTransactionCount|getBlockByNumber|getBlockByHash|getTransactionByHash|getTransactionReceipt|getLogs|sendRawTransaction)|net_version|web3_clientVersion)$/;

async function forward(body) {
  const r = await fetch(ANVIL, { method: "POST", headers: { "content-type": "application/json" }, body });
  return { status: r.status, text: await r.text() };
}

createServer((req, res) => {
  const cors = { "access-control-allow-origin": "*", "access-control-allow-headers": "content-type", "access-control-allow-methods": "POST, GET, OPTIONS" };
  if (req.method === "OPTIONS") return res.writeHead(204, cors).end();
  if (req.method === "GET") {
    const body = req.url === "/addresses" ? { ready, ...addresses } : { ready, status };
    return res.writeHead(200, { ...cors, "content-type": "application/json" }).end(JSON.stringify(body));
  }
  const admin = req.url === `/admin/${TOKEN}`;
  if (req.url !== "/rpc" && !admin) return res.writeHead(404, cors).end();
  if (!ready) return res.writeHead(503, cors).end(JSON.stringify({ error: status }));
  let raw = "";
  req.on("data", (c) => {
    raw += c;
    if (raw.length > 1_000_000) req.destroy();
  });
  req.on("end", async () => {
    try {
      if (!admin) {
        const msg = JSON.parse(raw);
        const calls = Array.isArray(msg) ? msg : [msg];
        if (calls.some((c) => !PUBLIC.test(String(c.method)))) {
          return res.writeHead(403, { ...cors, "content-type": "application/json" }).end(JSON.stringify({ jsonrpc: "2.0", id: calls[0]?.id ?? null, error: { code: -32601, message: "method not allowed on the public endpoint" } }));
        }
      }
      const out = await forward(raw);
      res.writeHead(out.status, { ...cors, "content-type": "application/json" }).end(out.text);
    } catch (e) {
      res.writeHead(400, cors).end(JSON.stringify({ error: String(e?.message || e) }));
    }
  });
}).listen(PORT, () => console.log(`proxy on :${PORT}`));

function run(cmd, args, opts = {}) {
  const r = spawnSync(cmd, args, { stdio: "inherit", ...opts, env: { ...process.env, ...(opts.env || {}) } });
  if (r.status !== 0) throw new Error(`${cmd} ${args.join(" ")} failed (${r.status})`);
}

async function boot() {
  status = "starting anvil";
  const anvil = spawn("anvil", ["--fork-url", MONAD_RPC, "--chain-id", "143", "--host", "127.0.0.1", "--port", "8545", "--block-time", "1", "--code-size-limit", "131072", "--silent"], { stdio: "inherit" });
  anvil.on("exit", (c) => {
    console.error(`anvil exited (${c})`);
    process.exit(1);
  });
  for (let i = 0; i < 120; i++) {
    try {
      const r = await forward(JSON.stringify({ jsonrpc: "2.0", id: 1, method: "eth_chainId", params: [] }));
      if (r.status === 200) break;
    } catch {}
    await new Promise((r) => setTimeout(r, 1000));
  }
  status = "deploying Valva";
  mkdirSync("deployments", { recursive: true });
  run("forge", ["script", "script/Deploy.s.sol", "--rpc-url", ANVIL, "--broadcast", "--private-key", ANVIL_PK, "-q"], { cwd: "contracts", env: { DEPLOY_NAME: "hosted", MIN_ORDER_AGE: "1" } });
  const dep = JSON.parse(readFileSync("deployments/hosted.json", "utf8"));
  addresses = { valva: dep.valva, cash: dep.cash };
  console.log("deployed", addresses);
  status = "preparing demo positions";
  const env = { DEMO_BACKEND: "anvil", DEMO_ADMIN_RPC: ANVIL, DEPLOY_NAME: "hosted", CASH_ADDRESS: dep.cash };
  run("npx", ["tsx", "scripts/setup-positions.ts", "--ayse", "6", "--burak", "6"], { env });
  if (existsSync("web/public/tur-replay.json")) console.log("recorded round present");
  ready = true;
  status = "ready";
  console.log("hosted demo network ready");
}

boot().catch((e) => {
  console.error(e);
  status = `boot failed: ${e.message}`;
});
