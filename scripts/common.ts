import "./env.ts";
import { readFileSync, existsSync } from "node:fs";
import { resolve } from "node:path";
import { Demo, demoConfigFromEnv } from "../web/lib/demo-core.ts";
import { root, valvaAddress, cashAddress } from "./env.ts";

export function demo(): Demo {
  const cfg = demoConfigFromEnv();
  const name = process.env.DEPLOY_NAME || (cfg.backend === "tenderly" ? "demo" : "local");
  cfg.valva = cfg.valva || valvaAddress(name);
  cfg.cash = cfg.cash || cashAddress(name);
  return new Demo(cfg);
}

export type Borrower = { address: `0x${string}`; debt: number; market: string; collateral: number };

export function realBorrowers(): Borrower[] {
  const f = resolve(root, "deployments/borrowers.json");
  if (!existsSync(f)) return [];
  return JSON.parse(readFileSync(f, "utf8")).borrowers;
}

/// Small deterministic PRNG so runs are reproducible.
export function rng(seed = 42) {
  let s = seed >>> 0;
  return () => {
    s = (s * 1664525 + 1013904223) >>> 0;
    return s / 2 ** 32;
  };
}

export const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
