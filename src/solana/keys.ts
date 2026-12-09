// Loads (or creates) the agent's keypair. The file lives in keys/, which git ignores.
import { Keypair } from "@solana/web3.js";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";

export function loadKeypair(path: string): Keypair {
  if (!existsSync(path)) {
    throw new Error(`No keypair at ${path}. Run: npm run agent:keygen`);
  }
  const secret = Uint8Array.from(JSON.parse(readFileSync(path, "utf8")) as number[]);
  return Keypair.fromSecretKey(secret);
}

/** Creates the keypair file if it does not exist yet. Never overwrites an existing one. */
export function loadOrCreateKeypair(path: string): { keypair: Keypair; created: boolean } {
  if (existsSync(path)) return { keypair: loadKeypair(path), created: false };
  const keypair = Keypair.generate();
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, JSON.stringify(Array.from(keypair.secretKey)), { mode: 0o600 });
  return { keypair, created: true };
}
