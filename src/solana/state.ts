// Small local record of the addresses this deployment created (multisig, vault).
// Stored in data/, which git ignores. Addresses are public; this is only for convenience.
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";

const STATE_PATH = "./data/state.json";

export interface LocalState {
  multisig?: string;
  vault?: string;
  createKey?: string;
  testTokenMint?: string;
}

export function readState(): LocalState {
  if (!existsSync(STATE_PATH)) return {};
  return JSON.parse(readFileSync(STATE_PATH, "utf8")) as LocalState;
}

export function writeState(patch: LocalState): LocalState {
  const next = { ...readState(), ...patch };
  mkdirSync("./data", { recursive: true });
  writeFileSync(STATE_PATH, JSON.stringify(next, null, 2));
  return next;
}
