// Day 1 test: can an agent with propose-only rights drive a Squads multisig?
//
//   npm run squads -- keygen                 create the agent's keypair (once)
//   npm run squads -- info                   show balances, the multisig creation fee, and state
//   npm run squads -- create                 create the 2-of-3 multisig (agent pays)
//   npm run squads -- draft-transfer [sol]   vault transaction + DRAFT proposal: vault -> invoice address
//   npm run squads -- draft-proposal <index> DRAFT proposal for a vault transaction that already exists
//   npm run squads -- activate <index>       activate a draft so signers can vote
//   npm run squads -- status <index>         show a proposal's status and votes
//   npm run squads -- execute <index>        execute an approved proposal
//
// Members: two human signers with every permission, and the agent with Initiate + Execute only.
// The agent is never given Vote.
import {
  Connection,
  Keypair,
  LAMPORTS_PER_SOL,
  PublicKey,
  SystemProgram,
  TransactionInstruction,
  TransactionMessage,
  VersionedTransaction,
} from "@solana/web3.js";
import * as multisig from "@sqds/multisig";
import { loadConfig } from "../config.js";
import { loadKeypair, loadOrCreateKeypair } from "../solana/keys.js";
import { readState, writeState } from "../solana/state.js";

const { Permission, Permissions } = multisig.types;

function requiredAddress(name: string): PublicKey {
  const value = process.env[name];
  if (!value) throw new Error(`Missing ${name} in .env`);
  return new PublicKey(value);
}

function sol(lamports: number | bigint): string {
  return (Number(lamports) / LAMPORTS_PER_SOL).toFixed(6) + " SOL";
}

function explorer(signature: string): string {
  return `https://solscan.io/tx/${signature}`;
}

function parseIndex(arg: string | undefined): bigint {
  if (!arg || !/^\d+$/.test(arg)) throw new Error("Give the transaction index, for example: status 1");
  return BigInt(arg);
}

function savedMultisig(): PublicKey {
  const state = readState();
  if (!state.multisig) throw new Error("No multisig yet. Run: npm run squads -- create");
  return new PublicKey(state.multisig);
}

const config = loadConfig();
const connection = new Connection(config.solanaRpcUrl, "confirmed");
const [command, arg] = process.argv.slice(2);

async function keygen() {
  const { keypair, created } = loadOrCreateKeypair(config.agentKeypairPath);
  console.log(created ? "Created the agent keypair." : "Agent keypair already exists.");
  console.log("Agent address:", keypair.publicKey.toBase58());
}

async function info() {
  const agent = loadKeypair(config.agentKeypairPath);
  const signer1 = requiredAddress("SIGNER_1_ADDRESS");
  const signer2 = requiredAddress("SIGNER_2_ADDRESS");
  const invoice = requiredAddress("INVOICE_ADDRESS");

  const [programConfigPda] = multisig.getProgramConfigPda({});
  const programConfig = await multisig.accounts.ProgramConfig.fromAccountAddress(connection, programConfigPda);
  console.log("Multisig creation fee:", sol(BigInt(programConfig.multisigCreationFee.toString())));

  for (const [label, key] of [
    ["Agent   ", agent.publicKey],
    ["Signer 1", signer1],
    ["Signer 2", signer2],
    ["Invoice ", invoice],
  ] as const) {
    console.log(label, key.toBase58(), sol(await connection.getBalance(key)));
  }

  const state = readState();
  if (state.multisig && state.vault) {
    const ms = await multisig.accounts.Multisig.fromAccountAddress(connection, new PublicKey(state.multisig));
    console.log("Multisig", state.multisig);
    console.log("Vault   ", state.vault, sol(await connection.getBalance(new PublicKey(state.vault))));
    console.log("Threshold", ms.threshold, "of", ms.members.length, "| last transaction index", ms.transactionIndex.toString());
    for (const member of ms.members) {
      const mask = member.permissions.mask;
      const names = [
        Permissions.has(member.permissions, Permission.Initiate) ? "Initiate" : null,
        Permissions.has(member.permissions, Permission.Vote) ? "Vote" : null,
        Permissions.has(member.permissions, Permission.Execute) ? "Execute" : null,
      ].filter(Boolean);
      console.log("  member", member.key.toBase58(), `permissions ${mask}:`, names.join(" + "));
    }
  } else {
    console.log("Multisig: not created yet");
  }
}

async function create() {
  if (readState().multisig) throw new Error("A multisig is already recorded in data/state.json. Refusing to create another.");
  const agent = loadKeypair(config.agentKeypairPath);
  const signer1 = requiredAddress("SIGNER_1_ADDRESS");
  const signer2 = requiredAddress("SIGNER_2_ADDRESS");

  const createKey = Keypair.generate();
  const [multisigPda] = multisig.getMultisigPda({ createKey: createKey.publicKey });
  const [vaultPda] = multisig.getVaultPda({ multisigPda, index: 0 });
  const [programConfigPda] = multisig.getProgramConfigPda({});
  const programConfig = await multisig.accounts.ProgramConfig.fromAccountAddress(connection, programConfigPda);

  const signature = await multisig.rpc.multisigCreateV2({
    connection,
    createKey,
    creator: agent,
    multisigPda,
    configAuthority: null, // autonomous: only the members can change the config, by proposal
    timeLock: 0,
    threshold: 2,
    members: [
      { key: signer1, permissions: Permissions.all() },
      { key: signer2, permissions: Permissions.all() },
      // The agent can propose, and execute what the humans approved. It cannot vote.
      { key: agent.publicKey, permissions: Permissions.fromPermissions([Permission.Initiate, Permission.Execute]) },
    ],
    treasury: programConfig.treasury,
    rentCollector: agent.publicKey, // lets rent be reclaimed when finished transactions are closed
    memo: "Bursar demo treasury",
  });
  await connection.confirmTransaction(signature, "confirmed");

  writeState({
    multisig: multisigPda.toBase58(),
    vault: vaultPda.toBase58(),
    createKey: createKey.publicKey.toBase58(),
  });
  console.log("Multisig created:", multisigPda.toBase58());
  console.log("Vault (send treasury funds here):", vaultPda.toBase58());
  console.log(explorer(signature));
}

async function draftTransfer() {
  const agent = loadKeypair(config.agentKeypairPath);
  const invoice = requiredAddress("INVOICE_ADDRESS");
  const multisigPda = savedMultisig();
  const [vaultPda] = multisig.getVaultPda({ multisigPda, index: 0 });
  const lamports = Math.round(Number(arg ?? "0.001") * LAMPORTS_PER_SOL);

  const ms = await multisig.accounts.Multisig.fromAccountAddress(connection, multisigPda);
  const transactionIndex = BigInt(ms.transactionIndex.toString()) + 1n;

  const message = new TransactionMessage({
    payerKey: vaultPda,
    recentBlockhash: (await connection.getLatestBlockhash()).blockhash,
    instructions: [SystemProgram.transfer({ fromPubkey: vaultPda, toPubkey: invoice, lamports })],
  });

  // Both instructions go in ONE transaction, so the proposal can never be created
  // against an RPC node that has not yet seen the vault transaction.
  const signature = await sendInstructions(agent, [
    multisig.instructions.vaultTransactionCreate({
      multisigPda,
      transactionIndex,
      creator: agent.publicKey,
      vaultIndex: 0,
      ephemeralSigners: 0,
      transactionMessage: message,
      memo: `Bursar test: pay ${sol(lamports)} to the invoice address`,
    }),
    multisig.instructions.proposalCreate({
      multisigPda,
      creator: agent.publicKey,
      transactionIndex,
      isDraft: true,
    }),
  ]);
  console.log("Vault transaction and draft proposal created, index", transactionIndex.toString(), explorer(signature));
  console.log(`Next: npm run squads -- activate ${transactionIndex}`);
}

/** Creates a draft proposal for a vault transaction that already exists. */
async function draftProposal() {
  const agent = loadKeypair(config.agentKeypairPath);
  const multisigPda = savedMultisig();
  const transactionIndex = parseIndex(arg);
  const signature = await sendInstructions(agent, [
    multisig.instructions.proposalCreate({
      multisigPda,
      creator: agent.publicKey,
      transactionIndex,
      isDraft: true,
    }),
  ]);
  console.log("Draft proposal created for index", transactionIndex.toString(), explorer(signature));
  console.log(`Next: npm run squads -- activate ${transactionIndex}`);
}

/** Sends instructions as one transaction paid and signed by `payer`, and waits for confirmation. */
async function sendInstructions(payer: Keypair, instructions: TransactionInstruction[]): Promise<string> {
  const latest = await connection.getLatestBlockhash();
  const tx = new VersionedTransaction(
    new TransactionMessage({
      payerKey: payer.publicKey,
      recentBlockhash: latest.blockhash,
      instructions,
    }).compileToV0Message(),
  );
  tx.sign([payer]);
  const signature = await connection.sendTransaction(tx);
  const result = await connection.confirmTransaction({ signature, ...latest }, "confirmed");
  if (result.value.err) throw new Error(`Transaction failed: ${JSON.stringify(result.value.err)} ${explorer(signature)}`);
  return signature;
}

async function activate() {
  const agent = loadKeypair(config.agentKeypairPath);
  const multisigPda = savedMultisig();
  const transactionIndex = parseIndex(arg);
  const signature = await multisig.rpc.proposalActivate({
    connection,
    feePayer: agent,
    member: agent,
    multisigPda,
    transactionIndex,
  });
  await connection.confirmTransaction(signature, "confirmed");
  console.log("Proposal activated", explorer(signature));
  console.log("Signers can now approve it at https://app.squads.so");
}

async function status() {
  const multisigPda = savedMultisig();
  const transactionIndex = parseIndex(arg);
  const [proposalPda] = multisig.getProposalPda({ multisigPda, transactionIndex });
  const proposal = await multisig.accounts.Proposal.fromAccountAddress(connection, proposalPda);
  console.log("Proposal", transactionIndex.toString(), "status:", proposal.status.__kind);
  console.log("  approved by:", proposal.approved.map((k) => k.toBase58()).join(", ") || "(nobody yet)");
  console.log("  rejected by:", proposal.rejected.map((k) => k.toBase58()).join(", ") || "(nobody)");
}

async function execute() {
  const agent = loadKeypair(config.agentKeypairPath);
  const multisigPda = savedMultisig();
  const transactionIndex = parseIndex(arg);
  const signature = await multisig.rpc.vaultTransactionExecute({
    connection,
    feePayer: agent,
    multisigPda,
    transactionIndex,
    member: agent.publicKey,
    signers: [agent],
  });
  await connection.confirmTransaction(signature, "confirmed");
  console.log("Executed", explorer(signature));
}

const commands: Record<string, () => Promise<void>> = {
  keygen,
  info,
  create,
  "draft-transfer": draftTransfer,
  "draft-proposal": draftProposal,
  activate,
  status,
  execute,
};

const run = command ? commands[command] : undefined;
if (!run) {
  console.error("Commands:", Object.keys(commands).join(", "));
  process.exit(1);
}
await run();
