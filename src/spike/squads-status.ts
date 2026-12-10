// Read-only check of the live actions:  npm run squads-status -- <proposal index>
import { Connection, PublicKey } from "@solana/web3.js";
import { loadConfig } from "../config.js";
import { loadAgentKeypair } from "../solana/keys.js";
import { SquadsActions } from "../solana/squads-actions.js";
import { readState } from "../solana/state.js";

const config = loadConfig();
const multisigAddress = process.env.MULTISIG_ADDRESS || readState().multisig;
if (!multisigAddress) throw new Error("Set MULTISIG_ADDRESS, or create the multisig first.");
const actions = new SquadsActions({
  connection: new Connection(config.solanaRpcUrl, "confirmed"),
  agent: loadAgentKeypair(config.agentKeypairPath),
  multisig: new PublicKey(multisigAddress),
  jupiterApiKey: config.jupiterApiKey,
});
const index = Number(process.argv[2] ?? 1);
console.log(`Proposal ${index}: ${await actions.status(index)}`);
