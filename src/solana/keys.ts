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

/**
 * The agent's keypair for a running service. A host with no key file supplies the same
 * JSON array of numbers in the AGENT_KEYPAIR secret instead.
 */
export function loadAgentKeypair(path: string): Keypair {
  const secret = process.env.AGENT_KEYPAIR;
  if (!secret) return loadKeypair(path);
  let parsed: unknown;
  try {
    parsed = JSON.parse(secret);
  } catch {
    throw new Error("AGENT_KEYPAIR is not valid JSON."); // never echo the value
  }
  if (!Array.isArray(parsed) || parsed.length !== 64) throw new Error("AGENT_KEYPAIR must be a JSON array of 64 numbers.");
  return Keypair.fromSecretKey(Uint8Array.from(parsed as number[]));
}

/** Creates the keypair file if it does not exist yet. Never overwrites an existing one. */
export function loadOrCreateKeypair(path: string): { keypair: Keypair; created: boolean } {
  if (existsSync(path)) return { keypair: loadKeypair(path), created: false };
  const keypair = Keypair.generate();
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, JSON.stringify(Array.from(keypair.secretKey)), { mode: 0o600 });
  return { keypair, created: true };
}
