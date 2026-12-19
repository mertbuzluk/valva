// Loads ../.env (if present) without extra dependencies. Keys never leave the machine.
import { existsSync, readFileSync } from "node:fs";
import { resolve } from "node:path";

const file = resolve(import.meta.dirname, "../.env");
if (existsSync(file)) {
  for (const line of readFileSync(file, "utf8").split(/\r?\n/)) {
    const m = line.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*)\s*$/);
    if (m && !process.env[m[1]]) process.env[m[1]] = m[2].replace(/^["']|["']$/g, "");
  }
}

/// Valva address: env first, then deployments/<name>.json written by Deploy.s.sol.
export function valvaAddress(name = process.env.DEPLOY_NAME || "local"): `0x${string}` | undefined {
  if (process.env.VALVA_ADDRESS) return process.env.VALVA_ADDRESS as `0x${string}`;
  const f = resolve(import.meta.dirname, `../deployments/${name}.json`);
  if (existsSync(f)) return JSON.parse(readFileSync(f, "utf8")).valva;
  return undefined;
}

/// ValvaCash address: env first, then the same deployments file.
export function cashAddress(name = process.env.DEPLOY_NAME || "local"): `0x${string}` | undefined {
  if (process.env.CASH_ADDRESS) return process.env.CASH_ADDRESS as `0x${string}`;
  const f = resolve(import.meta.dirname, `../deployments/${name}.json`);
  if (existsSync(f)) return JSON.parse(readFileSync(f, "utf8")).cash;
  return undefined;
}

export const root = resolve(import.meta.dirname, "..");
