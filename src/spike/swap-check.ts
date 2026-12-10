// Read-only: runs every check a draft swap goes through (quote against the estimate,
// allowed programs, simulation from the vault, and what the simulation did to the vault's
// balances) and sends nothing.
//   npm run swap-check -- 0.005
import { Connection, PublicKey } from "@solana/web3.js";
import { loadConfig } from "../config.js";
import { getAggregatedPriceUsd } from "../coingecko/price.js";
import { SOL_MINT } from "../solana/jupiter.js";
import { loadAgentKeypair } from "../solana/keys.js";
import { SquadsActions } from "../solana/squads-actions.js";
import { readState } from "../solana/state.js";

const config = loadConfig();
const multisigAddress = process.env.MULTISIG_ADDRESS || readState().multisig;
if (!multisigAddress || !config.coingeckoApiKey) throw new Error("Needs the multisig address and COINGECKO_API_KEY.");
const sol = Number(process.argv[2] ?? 0.005);
const price = await getAggregatedPriceUsd(config.coingeckoApiKey, "solana");

const actions = new SquadsActions({
  connection: new Connection(config.solanaRpcUrl, "confirmed"),
  agent: loadAgentKeypair(config.agentKeypairPath),
  multisig: new PublicKey(multisigAddress),
  jupiterApiKey: config.jupiterApiKey,
});
const expected = sol * price.usd;
const result = await actions.checkSwap({ inputMint: SOL_MINT, symbol: "SOL", sellAmount: sol, expectedProceedsUsd: expected, memo: "check only" });
console.log(`Selling ${sol} SOL. Estimate from Coingecko's price: $${expected.toFixed(4)}.`);
console.log(`Live quote: $${result.quotedUsd.toFixed(4)} (at least $${result.minimumUsd.toFixed(4)}), route ${result.route}.`);
console.log("All checks passed. Nothing was sent.");
