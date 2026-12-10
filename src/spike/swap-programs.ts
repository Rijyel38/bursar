// Read-only: shows which programs a Jupiter swap built for the vault would call.
//   npm run swap-programs -- 0.005
import { PublicKey } from "@solana/web3.js";
import * as multisig from "@sqds/multisig";
import { loadConfig } from "../config.js";
import { buildSwap, SOL_MINT, USDC_MINT } from "../solana/jupiter.js";
import { readState } from "../solana/state.js";

const config = loadConfig();
const multisigAddress = process.env.MULTISIG_ADDRESS || readState().multisig;
if (!multisigAddress) throw new Error("Set MULTISIG_ADDRESS, or create the multisig first.");
const [vault] = multisig.getVaultPda({ multisigPda: new PublicKey(multisigAddress), index: 0 });
const sol = Number(process.argv[2] ?? 0.005);

const swap = await buildSwap({
  apiKey: config.jupiterApiKey,
  inputMint: SOL_MINT,
  outputMint: USDC_MINT,
  amount: BigInt(Math.round(sol * 1e9)),
  taker: vault,
  slippageBps: 150,
  maxAccounts: 20,
});
console.log(`Route: ${swap.route}. Quote: ${Number(swap.outAmount) / 1e6} USDC (min ${Number(swap.minOutAmount) / 1e6}).`);
for (const [index, instruction] of swap.instructions.entries()) {
  console.log(`${index + 1}. ${instruction.programId.toBase58()}  (${instruction.keys.length} accounts, ${instruction.data.length} bytes)`);
}
