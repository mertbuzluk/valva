/**
 * Keeper (spec 4.2): whenever both sides of a market have orders, call settle(); finish large rounds
 * with execute(roundId, 20). Anyone can run it; it earns 20% of the fee.
 *
 *   Demo network (impersonated keeper):  npm run keeper
 *   Any network with a key:              KEEPER_PRIVATE_KEY=0x… RPC_URL=… npm run keeper
 */
import { createPublicClient, createWalletClient, http, type Hex } from "viem";
import { privateKeyToAccount } from "viem/accounts";
import { valvaAbi } from "../web/lib/abis.ts";
import { MARKETS } from "../web/lib/addresses.ts";
import { demo, sleep } from "./common.ts";

const INTERVAL = Number(process.env.KEEPER_INTERVAL_MS || 10_000);

async function main() {
  const d = demo();
  const valva = d.valva;
  const pk = process.env.KEEPER_PRIVATE_KEY as Hex | undefined;
  const rpc = process.env.RPC_URL || d.cfg.adminRpc;
  const client = createPublicClient({ transport: http(rpc) });
  const wallet = pk ? createWalletClient({ account: privateKeyToAccount(pk), transport: http(rpc) }) : undefined;

  const send = async (fn: "settle" | "execute" | "pokeBreaker", args: readonly unknown[]) => {
    if (wallet) {
      const { request } = await client.simulateContract({ account: wallet.account, address: valva, abi: valvaAbi, functionName: fn, args: args as any });
      const hash = await wallet.writeContract({ ...request, gas: 29_000_000n });
      await client.waitForTransactionReceipt({ hash });
      return hash;
    }
    const { encodeFunctionData } = await import("viem");
    const { botAddress, KEEPER_INDEX } = await import("../web/lib/demo-core.ts");
    const keeper = botAddress(KEEPER_INDEX);
    await d.setNative(keeper);
    return d.sendAs(keeper, valva, encodeFunctionData({ abi: valvaAbi, functionName: fn, args: args as any }), 0n, 29_000_000n);
  };

  console.log(`keeper on ${rpc}, Valva ${valva}, every ${INTERVAL / 1000}s`);
  for (;;) {
    for (const m of MARKETS) {
      try {
        // Circuit breaker (S7): if the market has a second price source, record any deviation every
        // loop so the 10-block clock starts at once instead of at the next settle.
        const mk = (await client.readContract({ address: valva, abi: valvaAbi, functionName: "markets", args: [m.asset] })) as readonly unknown[];
        if (mk[3] && mk[3] !== "0x0000000000000000000000000000000000000000") await send("pokeBreaker", [m.asset]);
        const active = (await client.readContract({ address: valva, abi: valvaAbi, functionName: "activeRound", args: [m.asset] })) as bigint;
        if (active !== 0n) {
          const h = await send("execute", [active, 20n]);
          console.log(`${m.key}: execute(${active}) ${h}`);
          continue;
        }
        const [, , pairs] = (await client.readContract({ address: valva, abi: valvaAbi, functionName: "quote", args: [m.asset] })) as readonly bigint[];
        if (pairs === 0n) continue;
        // simulate first: settle reverts with NothingToMatch when nothing crosses
        try {
          await client.simulateContract({ address: valva, abi: valvaAbi, functionName: "settle", args: [m.asset], account: wallet?.account.address });
        } catch {
          continue;
        }
        const h = await send("settle", [m.asset]);
        console.log(`${m.key}: settle ${h}`);
      } catch (e) {
        console.log(`${m.key}: ${(e as Error).message.split("\n")[0]}`);
      }
    }
    if (process.argv.includes("--once")) break;
    await sleep(INTERVAL);
  }
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
