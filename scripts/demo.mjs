#!/usr/bin/env node
// Cross-platform one-command local demo (same steps as `make demo`, no make/bash needed — works in
// Windows PowerShell/cmd, macOS and Linux). Needs Foundry (forge, anvil) and Node.js 20+.
// No secrets: public Monad RPC + anvil's public test key #0 (never holds real funds).
import { spawn, spawnSync } from "node:child_process";
import { existsSync, mkdirSync, openSync, readFileSync, copyFileSync } from "node:fs";
import { resolve, dirname, join, delimiter } from "node:path";
import { homedir } from "node:os";
import { fileURLToPath } from "node:url";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const FORK_RPC = "http://127.0.0.1:8545";
const ANVIL_PK = "0xac0974bec39a17e36ba4a6b4d238ff944bacb478cbed5efcae784d7bf4f2ff80";

if (!existsSync(resolve(root, ".env"))) copyFileSync(resolve(root, ".env.example"), resolve(root, ".env"));
const envFile = readFileSync(resolve(root, ".env"), "utf8");
const MONAD_RPC = (envFile.match(/^MONAD_RPC=(.+)$/m)?.[1] || "").trim() || "https://rpc.monad.xyz";

const demoEnv = { DEMO_BACKEND: "anvil", DEMO_ADMIN_RPC: FORK_RPC, DEPLOY_NAME: "local", MONAD_RPC };
const total = 6;
let started = Date.now();
function step(n, title) {
  started = Date.now();
  console.log(`\n[${n}/${total}] ${title}`);
}
function done() {
  console.log(`      ok (${Math.round((Date.now() - started) / 1000)} sn)`);
}
const WIN = process.platform === "win32";
// On Windows npm/npx are .cmd files and need a shell; pass one command string (no args array -> no DEP0190 warning).
const q = (a) => (/[\s"]/.test(a) ? `"${a.replace(/"/g, '\\"')}"` : a);
function sh(cmd, args, opts) {
  return WIN ? [[cmd, ...args].map(q).join(" "), { ...opts, shell: true }] : [cmd, args, opts];
}
function run(cmd, args, opts = {}) {
  const r = spawnSync(...sh(cmd, args, { cwd: opts.cwd ?? root, stdio: "inherit", env: { ...process.env, ...(opts.env ?? {}) } }));
  if (r.status !== 0) {
    console.error(`\nHATA: "${cmd} ${args.join(" ")}" başarısız oldu (çıkış kodu ${r.status}).`);
    cleanup();
    process.exit(1);
  }
}
function have(cmd) {
  return spawnSync(cmd, ["--version"], { stdio: "ignore" }).status === 0; // forge/anvil are real .exe files
}
async function forkUp() {
  try {
    const res = await fetch(FORK_RPC, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "eth_chainId", params: [] }) });
    return res.ok;
  } catch {
    return false;
  }
}

let anvil;
function cleanup() {
  if (!anvil || anvil.exitCode !== null) return;
  if (WIN) spawnSync("taskkill", ["/pid", String(anvil.pid), "/T", "/F"], { stdio: "ignore" });
  else anvil.kill();
}
process.on("exit", cleanup);
process.on("SIGINT", () => { cleanup(); process.exit(0); });

// foundryup on Windows adds ~/.foundry/bin only to Git Bash's .bashrc; PowerShell/cmd don't see it.
const foundryBin = join(homedir(), ".foundry", "bin");
if (existsSync(foundryBin)) process.env.PATH = foundryBin + delimiter + process.env.PATH;

for (const c of ["forge", "anvil"]) {
  if (!have(c)) {
    console.error(`HATA: "${c}" bulunamadı. Foundry'yi kurun: https://getfoundry.sh. Kuruluysa forge'un bulunduğu klasörü PATH'e ekleyin.`);
    process.exit(1);
  }
}

step(1, "Bağımlılıklar kuruluyor (git submodule + npm install)");
run("git", ["submodule", "update", "--init", "--recursive"]);
run("npm", ["install", "--no-audit", "--no-fund", "--loglevel=error"]);
done();

step(2, "Kontrat derleniyor (ilk seferde ~1 dk)");
run("forge", ["build", "--sizes"], { cwd: resolve(root, "contracts") });
run("node", ["tools/gen-abi.mjs"]);
done();

step(3, `Monad ana ağının yerel kopyası açılıyor (anvil, ${MONAD_RPC})`);
if (await forkUp()) {
  console.log("      zaten açık: " + FORK_RPC);
} else {
  const log = openSync(resolve(root, ".anvil.log"), "w");
  anvil = spawn("anvil", ["--fork-url", MONAD_RPC, "--chain-id", "143", "--port", "8545", "--block-time", "1", "--code-size-limit", "131072", "--silent"], { cwd: root, stdio: ["ignore", log, log] }); // no shell: anvil.exe is resolved from PATH and killed directly
  let ok = false;
  for (let i = 0; i < 90 && !ok; i++) {
    await new Promise((r) => setTimeout(r, 1000));
    ok = await forkUp();
  }
  if (!ok) {
    console.error("HATA: anvil 90 sn içinde açılmadı. Ayrıntı: .anvil.log");
    cleanup();
    process.exit(1);
  }
}
done();

step(4, "Valva kopyaya kuruluyor");
mkdirSync(resolve(root, "deployments"), { recursive: true });
run("forge", ["script", "script/Deploy.s.sol", "--rpc-url", FORK_RPC, "--broadcast", "--private-key", ANVIL_PK, "-q"], { cwd: resolve(root, "contracts"), env: { DEPLOY_NAME: "local", MIN_ORDER_AGE: "1" } });
const dep = JSON.parse(readFileSync(resolve(root, "deployments/local.json"), "utf8"));
const valva = dep.valva;
const cash = dep.cash;
console.log("      Valva: " + valva + "   ValvaCash (nakit kapısı): " + cash);
Object.assign(demoEnv, { VALVA_ADDRESS: valva, CASH_ADDRESS: cash });
done();

step(5, "Demo Ayşe ve Burak pozisyonları ile teklifleri hazırlanıyor (5–6 dk sürer, takılmadı)");
run("npx", ["tsx", "scripts/setup-positions.ts", "--ayse", "6", "--burak", "6"], { env: demoEnv });
done();

step(6, "Site başlatılıyor");
console.log("\n  ➜  RADAR: http://localhost:3000/radar   (kapatmak için Ctrl+C)\n");
const web = spawn(...sh("npx", ["next", "dev"], {
  cwd: resolve(root, "web"),
  stdio: "inherit",
  env: { ...process.env, ...demoEnv, NEXT_PUBLIC_DEMO_RPC: FORK_RPC, NEXT_PUBLIC_VALVA_ADDRESS: valva, NEXT_PUBLIC_CASH_ADDRESS: cash },
}));
web.on("exit", (code) => { cleanup(); process.exit(code ?? 0); });
