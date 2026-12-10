// The agent's real hands: Squads proposals on Solana mainnet.
//
// The agent's key is a multisig member with Initiate and Execute only. It can create a
// vault transaction and a proposal, open a draft for voting, and execute what the
// signers approved. The Squads program itself refuses a vote from this key.
import { getAssociatedTokenAddressSync } from "@solana/spl-token";
import {
  ComputeBudgetProgram,
  Connection,
  Keypair,
  PublicKey,
  TransactionInstruction,
  TransactionMessage,
  VersionedTransaction,
} from "@solana/web3.js";
import * as multisig from "@sqds/multisig";
import type { ActivateResult, DraftedProposal, DraftRequest, DraftResult, ProposalStatus, TreasuryActions } from "../agent/actions.js";
import { buildSwap, SOL_MINT, USDC_MINT, type SwapBuild } from "./jupiter.js";

const MAX_TRANSACTION_BYTES = 1232;
/** A quote this far below what the sale was sized to return is refused. */
const MAX_QUOTE_SHORTFALL = 0.02;
/** A draft older than this, or whose price has slipped, is rebuilt before it is opened. */
const DRAFT_MAX_AGE_MS = 5 * 60_000;
const SLIPPAGE_BPS = 150;
/** SOL the vault may spend on top of the sale itself: transaction fee and rent for token accounts. */
const MAX_EXTRA_LAMPORTS = 5_000_000n;

/** The only programs a swap's own instructions may call. Checked on mainnet swaps built for the vault on 10 December 2026. */
const ALLOWED_SWAP_PROGRAMS = new Set([
  "JUP6LkbZbjS1jKKwapdHNy74zcZ3tLUZoi5QNyVTaV4", // Jupiter aggregator
  "ATokenGPvbdGVxr1b2hvZbsiqW5xWH25efTNsLJA8knL", // associated token accounts
  "TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA", // SPL Token
  "TokenzQdBNbLqP5VEhdkAS6EPFLC1PHnBqCXEpPxuEb", // Token-2022
  "11111111111111111111111111111111", // System (wrapping SOL)
]);

/** The amount field of a token account returned by a simulation; zero when the account is absent. */
function tokenAmount(data: unknown): bigint {
  const encoded = Array.isArray(data) && typeof data[0] === "string" ? data[0] : null;
  if (!encoded) return 0n;
  const bytes = Buffer.from(encoded, "base64");
  return bytes.length >= 72 ? bytes.readBigUInt64LE(64) : 0n;
}

export interface SquadsActionsOptions {
  connection: Connection;
  agent: Keypair;
  multisig: PublicKey;
  jupiterApiKey: string | undefined;
  now?: () => Date;
}

const explorer = (signature: string) => `https://solscan.io/tx/${signature}`;

export class SquadsActions implements TreasuryActions {
  private readonly vault: PublicKey;
  private readonly now: () => Date;
  /** Smallest acceptable output of each draft's swap, kept to judge whether a draft has gone stale. */
  private readonly minOut = new Map<number, bigint>();

  constructor(private readonly options: SquadsActionsOptions) {
    [this.vault] = multisig.getVaultPda({ multisigPda: options.multisig, index: 0 });
    this.now = options.now ?? (() => new Date());
  }

  /** Where signers see and approve proposals. */
  private squadsUrl(): string {
    return `https://app.squads.so/squads/${this.vault.toBase58()}/transactions`;
  }

  /** A mint's decimals and the token program that owns it. */
  private async mintInfo(mint: string): Promise<{ decimals: number; tokenProgram: PublicKey }> {
    const info = await this.options.connection.getParsedAccountInfo(new PublicKey(mint));
    const data = info.value?.data;
    const decimals = data && "parsed" in data ? (data.parsed as { info?: { decimals?: number } }).info?.decimals : undefined;
    if (typeof decimals !== "number" || !info.value) throw new Error("Could not read the token's decimals.");
    return { decimals, tokenProgram: info.value.owner };
  }

  /** A token account's balance in its smallest unit; zero if the account does not exist yet. */
  private async tokenBalance(account: PublicKey): Promise<bigint> {
    try {
      return BigInt((await this.options.connection.getTokenAccountBalance(account)).value.amount);
    } catch {
      return 0n;
    }
  }

  /** Quotes the swap and proves it works from the vault, without sending anything. */
  private async prepare(request: DraftRequest): Promise<{ swap: SwapBuild; quotedUsd: number }> {
    const { connection } = this.options;
    const mint = await this.mintInfo(request.inputMint);
    const amount = BigInt(Math.floor(request.sellAmount * 10 ** mint.decimals));
    if (amount <= 0n) throw new Error("The amount to sell rounds to zero.");

    const swap = await buildSwap({
      apiKey: this.options.jupiterApiKey,
      inputMint: request.inputMint,
      outputMint: USDC_MINT,
      amount,
      taker: this.vault,
      slippageBps: SLIPPAGE_BPS,
      maxAccounts: 20,
    });
    const quotedUsd = Number(swap.outAmount) / 1e6;
    // The sale was sized from Coingecko data. A live quote well below that means the
    // market is not what we thought, so stop instead of proposing a bad trade.
    if (quotedUsd < request.expectedProceedsUsd * (1 - MAX_QUOTE_SHORTFALL)) {
      throw new Error(
        `The live quote ($${quotedUsd.toFixed(4)}) is more than ${MAX_QUOTE_SHORTFALL * 100}% below the estimate ($${request.expectedProceedsUsd.toFixed(4)}). Not drafted.`,
      );
    }

    // The instructions come from an outside service and will run with the vault's authority.
    // Anything but a swap through known programs is refused.
    const unexpected = swap.instructions.map((i) => i.programId.toBase58()).find((program) => !ALLOWED_SWAP_PROGRAMS.has(program));
    if (unexpected) throw new Error(`The swap would call a program Bursar does not expect (${unexpected}). Not drafted.`);

    // Simulate the bare swap with the vault as payer. Signatures are not checked, so this
    // shows the instructions work from the vault before anyone is asked to approve.
    const isSol = request.inputMint === SOL_MINT;
    const usdcAccount = getAssociatedTokenAddressSync(new PublicKey(USDC_MINT), this.vault, true);
    const inputAccount = isSol ? null : getAssociatedTokenAddressSync(new PublicKey(request.inputMint), this.vault, true, mint.tokenProgram);
    const before = {
      usdc: await this.tokenBalance(usdcAccount),
      lamports: BigInt(await connection.getBalance(this.vault)),
      input: inputAccount ? await this.tokenBalance(inputAccount) : 0n,
    };
    const simulated = new VersionedTransaction(
      new TransactionMessage({
        payerKey: this.vault,
        recentBlockhash: (await connection.getLatestBlockhash()).blockhash,
        instructions: [ComputeBudgetProgram.setComputeUnitLimit({ units: 1_000_000 }), ...swap.instructions],
      }).compileToV0Message(swap.lookupTables),
    );
    const simulation = await connection.simulateTransaction(simulated, {
      sigVerify: false,
      replaceRecentBlockhash: true,
      accounts: { encoding: "base64", addresses: [usdcAccount, this.vault, ...(inputAccount ? [inputAccount] : [])].map((a) => a.toBase58()) },
    });
    if (simulation.value.err) throw new Error(`The swap failed in simulation, so nothing was drafted: ${JSON.stringify(simulation.value.err)}`);

    // "It did not fail" is not enough. Read what the simulation did to the vault: it must
    // gain at least the USDC the swap promises, and lose no more than what is being sold.
    const [usdcAfter, vaultAfter, inputAfter] = simulation.value.accounts ?? [];
    const gained = tokenAmount(usdcAfter?.data) - before.usdc;
    if (gained < swap.minOutAmount) {
      throw new Error(`In simulation the vault gained ${Number(gained) / 1e6} USDC, less than the ${Number(swap.minOutAmount) / 1e6} the swap promises. Not drafted.`);
    }
    const lamportsSpent = before.lamports - BigInt(vaultAfter?.lamports ?? 0);
    if (lamportsSpent > (isSol ? amount : 0n) + MAX_EXTRA_LAMPORTS) {
      throw new Error(`In simulation the vault lost ${Number(lamportsSpent) / 1e9} SOL, more than the sale and its account costs. Not drafted.`);
    }
    if (inputAccount && before.input - tokenAmount(inputAfter?.data) > amount) {
      throw new Error("In simulation the vault lost more of the token than is being sold. Not drafted.");
    }
    return { swap, quotedUsd };
  }

  private async send(instructions: TransactionInstruction[]): Promise<string> {
    const { connection, agent } = this.options;
    const latest = await connection.getLatestBlockhash();
    const tx = new VersionedTransaction(
      new TransactionMessage({ payerKey: agent.publicKey, recentBlockhash: latest.blockhash, instructions }).compileToV0Message(),
    );
    tx.sign([agent]);
    const signature = await connection.sendTransaction(tx);
    const result = await connection.confirmTransaction({ signature, ...latest }, "confirmed");
    if (result.value.err) throw new Error(`Transaction failed: ${JSON.stringify(result.value.err)} ${explorer(signature)}`);
    return signature;
  }

  private fits(instructions: TransactionInstruction[]): boolean {
    try {
      const tx = new VersionedTransaction(
        new TransactionMessage({
          payerKey: this.options.agent.publicKey,
          recentBlockhash: PublicKey.default.toBase58(),
          instructions,
        }).compileToV0Message(),
      );
      return tx.serialize().length <= MAX_TRANSACTION_BYTES;
    } catch {
      return false;
    }
  }

  private async nextIndex(): Promise<bigint> {
    const account = await multisig.accounts.Multisig.fromAccountAddress(this.options.connection, this.options.multisig);
    return BigInt(account.transactionIndex.toString()) + 1n;
  }

  /** Runs every check a draft would go through, and sends nothing. */
  async checkSwap(request: DraftRequest): Promise<{ quotedUsd: number; minimumUsd: number; route: string }> {
    const { swap, quotedUsd } = await this.prepare(request);
    return { quotedUsd, minimumUsd: Number(swap.minOutAmount) / 1e6, route: swap.route };
  }

  async draftSwap(request: DraftRequest): Promise<DraftResult> {
    const { connection, agent } = this.options;
    const multisigPda = this.options.multisig;
    const { swap, quotedUsd } = await this.prepare(request);
    const transactionIndex = await this.nextIndex();

    const createVaultTransaction = multisig.instructions.vaultTransactionCreate({
      multisigPda,
      transactionIndex,
      creator: agent.publicKey,
      vaultIndex: 0,
      ephemeralSigners: 0,
      transactionMessage: new TransactionMessage({
        payerKey: this.vault,
        recentBlockhash: (await connection.getLatestBlockhash()).blockhash,
        instructions: swap.instructions,
      }),
      addressLookupTableAccounts: swap.lookupTables,
      memo: request.memo.slice(0, 160),
    });
    const createDraft = multisig.instructions.proposalCreate({ multisigPda, creator: agent.publicKey, transactionIndex, isDraft: true });

    // One transaction when it fits, so the proposal can never be created against an RPC
    // node that has not yet seen the vault transaction.
    let signature: string;
    if (this.fits([createVaultTransaction, createDraft])) {
      signature = await this.send([createVaultTransaction, createDraft]);
    } else {
      if (!this.fits([createVaultTransaction])) throw new Error("The swap is too large for a vault transaction.");
      await this.send([createVaultTransaction]);
      for (let attempt = 0; (await this.nextIndex()) <= transactionIndex; attempt++) {
        if (attempt >= 20) throw new Error("Timed out waiting for the vault transaction to be visible.");
        await new Promise((resolve) => setTimeout(resolve, 1500));
      }
      signature = await this.send([createDraft]);
    }

    const proposalIndex = Number(transactionIndex);
    this.minOut.set(proposalIndex, swap.minOutAmount);
    return { proposalIndex, quotedProceedsUsd: quotedUsd, url: this.squadsUrl(), transaction: explorer(signature), dryRun: false };
  }

  async activate(draft: DraftedProposal): Promise<ActivateResult> {
    const { connection, agent } = this.options;
    // A swap is built for one price. If the draft is old, or the price has slipped below
    // what the draft's swap accepts, executing it would fail: build a fresh one instead.
    let target = draft.proposalIndex;
    let quotedUsd = draft.quotedProceedsUsd;
    let redrafted = false;
    const age = this.now().getTime() - new Date(draft.draftedAt).getTime();
    const floor = this.minOut.get(draft.proposalIndex);
    const fresh = await this.prepare(draft);
    if (age > DRAFT_MAX_AGE_MS || floor === undefined || fresh.swap.outAmount < floor) {
      const replacement = await this.draftSwap(draft);
      target = replacement.proposalIndex;
      quotedUsd = replacement.quotedProceedsUsd;
      redrafted = true;
    }

    const signature = await multisig.rpc.proposalActivate({
      connection,
      feePayer: agent,
      member: agent,
      multisigPda: this.options.multisig,
      transactionIndex: BigInt(target),
    });
    await connection.confirmTransaction(signature, "confirmed");
    return { proposalIndex: target, redrafted, quotedProceedsUsd: quotedUsd, url: this.squadsUrl(), transaction: explorer(signature), dryRun: false };
  }

  async status(proposalIndex: number): Promise<ProposalStatus> {
    const [proposalPda] = multisig.getProposalPda({ multisigPda: this.options.multisig, transactionIndex: BigInt(proposalIndex) });
    const proposal = await multisig.accounts.Proposal.fromAccountAddress(this.options.connection, proposalPda);
    const kind = proposal.status.__kind.toLowerCase();
    const known: ProposalStatus[] = ["draft", "active", "approved", "rejected", "executed", "cancelled"];
    return known.find((status) => status === kind) ?? "unknown";
  }

  async execute(proposalIndex: number): Promise<{ url: string | null; transaction?: string; dryRun: boolean }> {
    const { connection, agent } = this.options;
    const { instruction, lookupTableAccounts } = await multisig.instructions.vaultTransactionExecute({
      connection,
      multisigPda: this.options.multisig,
      transactionIndex: BigInt(proposalIndex),
      member: agent.publicKey,
    });
    const latest = await connection.getLatestBlockhash();
    const tx = new VersionedTransaction(
      new TransactionMessage({
        payerKey: agent.publicKey,
        recentBlockhash: latest.blockhash,
        // A swap needs more compute than the default allowance.
        instructions: [
          ComputeBudgetProgram.setComputeUnitLimit({ units: 1_000_000 }),
          ComputeBudgetProgram.setComputeUnitPrice({ microLamports: 10_000 }),
          instruction,
        ],
      }).compileToV0Message(lookupTableAccounts),
    );
    tx.sign([agent]);
    const simulation = await connection.simulateTransaction(tx, { sigVerify: false });
    if (simulation.value.err) throw new Error(`Execution would fail, so nothing was sent: ${JSON.stringify(simulation.value.err)}`);
    const signature = await connection.sendTransaction(tx);
    const result = await connection.confirmTransaction({ signature, ...latest }, "confirmed");
    if (result.value.err) throw new Error(`Execution failed: ${JSON.stringify(result.value.err)}`);
    return { url: explorer(signature), transaction: explorer(signature), dryRun: false };
  }
}
