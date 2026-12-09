// Creates the disclosed test token for the demo treasury.
//
//   npm run test-token -- simulate    build and simulate; sends nothing
//   npm run test-token -- create      create the token for real
//
// One transaction: create the mint, attach metadata that says it is a test, mint a fixed
// supply to the vault and to the signer who will seed the pool, then give up the mint
// authority for good. There is no freeze authority at any point.
import {
  AuthorityType,
  createAssociatedTokenAccountIdempotentInstruction,
  createInitializeMint2Instruction,
  createMintToInstruction,
  createSetAuthorityInstruction,
  getAssociatedTokenAddressSync,
  MINT_SIZE,
  TOKEN_PROGRAM_ID,
} from "@solana/spl-token";
import {
  Connection,
  Keypair,
  LAMPORTS_PER_SOL,
  PublicKey,
  SystemProgram,
  SYSVAR_RENT_PUBKEY,
  TransactionInstruction,
  TransactionMessage,
  VersionedTransaction,
} from "@solana/web3.js";
import { loadConfig } from "../config.js";
import { TEST_TOKEN } from "../server/app.js";
import { loadKeypair } from "../solana/keys.js";
import { readState, writeState } from "../solana/state.js";

const METADATA_PROGRAM_ID = new PublicKey("metaqbxxUerdq28cj1RbAWkYQm3ybzjb6a8bt518x1s");
const DECIMALS = 6;
/** Whole tokens minted to the vault: the treasury's "own token" holding. */
const VAULT_AMOUNT = 200_000_000n;
/** Whole tokens minted to the signer who creates the pool. The vault holds 20 times this. */
const POOL_AMOUNT = 10_000_000n;

const borshString = (value: string): Buffer => {
  const bytes = Buffer.from(value, "utf8");
  const length = Buffer.alloc(4);
  length.writeUInt32LE(bytes.length);
  return Buffer.concat([length, bytes]);
};

/** Metaplex Token Metadata: CreateMetadataAccountV3, built by hand to avoid a large dependency. */
function createMetadataInstruction(params: {
  mint: PublicKey;
  mintAuthority: PublicKey;
  payer: PublicKey;
  name: string;
  symbol: string;
  uri: string;
}): TransactionInstruction {
  const [metadata] = PublicKey.findProgramAddressSync(
    [Buffer.from("metadata"), METADATA_PROGRAM_ID.toBuffer(), params.mint.toBuffer()],
    METADATA_PROGRAM_ID,
  );
  const data = Buffer.concat([
    Buffer.from([33]), // CreateMetadataAccountV3
    borshString(params.name),
    borshString(params.symbol),
    borshString(params.uri),
    Buffer.from([0, 0]), // seller fee basis points
    Buffer.from([0]), // creators: none
    Buffer.from([0]), // collection: none
    Buffer.from([0]), // uses: none
    Buffer.from([0]), // is mutable: no
    Buffer.from([0]), // collection details: none
  ]);
  return new TransactionInstruction({
    programId: METADATA_PROGRAM_ID,
    keys: [
      { pubkey: metadata, isSigner: false, isWritable: true },
      { pubkey: params.mint, isSigner: false, isWritable: false },
      { pubkey: params.mintAuthority, isSigner: true, isWritable: false },
      { pubkey: params.payer, isSigner: true, isWritable: true },
      { pubkey: params.mintAuthority, isSigner: false, isWritable: false }, // update authority
      { pubkey: SystemProgram.programId, isSigner: false, isWritable: false },
      { pubkey: SYSVAR_RENT_PUBKEY, isSigner: false, isWritable: false },
    ],
    data,
  });
}

const command = process.argv[2];
if (command !== "simulate" && command !== "create") {
  console.error("Usage: npm run test-token -- simulate | create");
  process.exit(1);
}

const config = loadConfig();
const connection = new Connection(config.solanaRpcUrl, "confirmed");
const agent = loadKeypair(config.agentKeypairPath);
const state = readState();
if (!state.vault) throw new Error("No vault yet. Create the multisig first.");
if (state.testTokenMint) throw new Error(`A test token already exists: ${state.testTokenMint}`);

const metadataUrl = process.env.TEST_TOKEN_METADATA_URL;
if (!metadataUrl) throw new Error("Set TEST_TOKEN_METADATA_URL in .env to the public address of /test-token.json");
const published = (await (await fetch(metadataUrl)).json()) as { name?: string; symbol?: string };
if (published.name !== TEST_TOKEN.name || published.symbol !== TEST_TOKEN.symbol) {
  throw new Error(`The metadata at ${metadataUrl} does not match the token. Is the site deployed?`);
}

const vault = new PublicKey(state.vault);
const poolSigner = new PublicKey(process.env.SIGNER_1_ADDRESS as string);
const mint = Keypair.generate();
const vaultAccount = getAssociatedTokenAddressSync(mint.publicKey, vault, true);
const poolSignerAccount = getAssociatedTokenAddressSync(mint.publicKey, poolSigner);
const units = (whole: bigint) => whole * 10n ** BigInt(DECIMALS);

const instructions: TransactionInstruction[] = [
  SystemProgram.createAccount({
    fromPubkey: agent.publicKey,
    newAccountPubkey: mint.publicKey,
    space: MINT_SIZE,
    lamports: await connection.getMinimumBalanceForRentExemption(MINT_SIZE),
    programId: TOKEN_PROGRAM_ID,
  }),
  createInitializeMint2Instruction(mint.publicKey, DECIMALS, agent.publicKey, null), // no freeze authority
  createMetadataInstruction({
    mint: mint.publicKey,
    mintAuthority: agent.publicKey,
    payer: agent.publicKey,
    name: TEST_TOKEN.name,
    symbol: TEST_TOKEN.symbol,
    uri: metadataUrl,
  }),
  createAssociatedTokenAccountIdempotentInstruction(agent.publicKey, vaultAccount, vault, mint.publicKey),
  createAssociatedTokenAccountIdempotentInstruction(agent.publicKey, poolSignerAccount, poolSigner, mint.publicKey),
  createMintToInstruction(mint.publicKey, vaultAccount, agent.publicKey, units(VAULT_AMOUNT)),
  createMintToInstruction(mint.publicKey, poolSignerAccount, agent.publicKey, units(POOL_AMOUNT)),
  // Give up the mint authority: no more can ever be created.
  createSetAuthorityInstruction(mint.publicKey, agent.publicKey, AuthorityType.MintTokens, null),
];

const latest = await connection.getLatestBlockhash();
const tx = new VersionedTransaction(
  new TransactionMessage({ payerKey: agent.publicKey, recentBlockhash: latest.blockhash, instructions }).compileToV0Message(),
);
tx.sign([agent, mint]);
console.log(`Token: ${TEST_TOKEN.name} (${TEST_TOKEN.symbol}), ${DECIMALS} decimals`);
console.log(`Mint address: ${mint.publicKey.toBase58()}`);
console.log(`Supply: ${VAULT_AMOUNT + POOL_AMOUNT} (vault ${VAULT_AMOUNT}, pool signer ${POOL_AMOUNT})`);
console.log(`Transaction size: ${tx.serialize().length} of 1232 bytes`);

const before = await connection.getBalance(agent.publicKey);
const simulation = await connection.simulateTransaction(tx, {
  sigVerify: false,
  accounts: { encoding: "base64", addresses: [agent.publicKey.toBase58()] },
});
if (simulation.value.err) {
  console.error((simulation.value.logs ?? []).slice(-15).join("\n"));
  throw new Error(`Simulation failed, nothing was sent: ${JSON.stringify(simulation.value.err)}`);
}
const after = simulation.value.accounts?.[0]?.lamports;
console.log(
  `Simulation ok (${simulation.value.unitsConsumed} compute units).` +
    (after !== undefined ? ` Cost to the agent: ${((before - after) / LAMPORTS_PER_SOL).toFixed(6)} SOL` : ""),
);

if (command === "simulate") {
  console.log("Nothing was sent. The mint address above is discarded; `create` will generate a new one.");
  process.exit(0);
}

const signature = await connection.sendTransaction(tx);
const result = await connection.confirmTransaction({ signature, ...latest }, "confirmed");
if (result.value.err) throw new Error(`Failed: ${JSON.stringify(result.value.err)} https://solscan.io/tx/${signature}`);
writeState({ testTokenMint: mint.publicKey.toBase58() });
console.log("Created.", `https://solscan.io/tx/${signature}`);
console.log(`Token page: https://solscan.io/token/${mint.publicKey.toBase58()}`);
