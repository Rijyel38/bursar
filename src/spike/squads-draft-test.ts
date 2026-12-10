// Creates one small DRAFT swap proposal through the live actions, to prove the library
// works on mainnet. A draft cannot be voted on or executed.
//   npm run squads-draft-test -- 0.005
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
const result = await actions.draftSwap({
  inputMint: SOL_MINT,
  symbol: "SOL",
  sellAmount: sol,
  expectedProceedsUsd: sol * price.usd,
  memo: "Bursar: library test draft, not for approval",
});
console.log(result);
console.log(`Status onchain: ${await actions.status(result.proposalIndex)}`);
