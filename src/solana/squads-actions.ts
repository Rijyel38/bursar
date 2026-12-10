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
import { buildSwap, USDC_MINT, type SwapBuild } from "./jupiter.js";

const MAX_TRANSACTION_BYTES = 1232;
/** A quote this far below what the sale was sized to return is refused. */
const MAX_QUOTE_SHORTFALL = 0.02;
/** A draft older than this, or whose price has slipped, is rebuilt before it is opened. */
const DRAFT_MAX_AGE_MS = 5 * 60_000;
const SLIPPAGE_BPS = 150;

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

  private async decimals(mint: string): Promise<number> {
    const info = await this.options.connection.getParsedAccountInfo(new PublicKey(mint));
    const data = info.value?.data;
    const decimals = data && "parsed" in data ? (data.parsed as { info?: { decimals?: number } }).info?.decimals : undefined;
    if (typeof decimals !== "number") throw new Error("Could not read the token's decimals.");
    return decimals;
  }

  /** Quotes the swap and proves it works from the vault, without sending anything. */
  private async prepare(request: DraftRequest): Promise<{ swap: SwapBuild; quotedUsd: number }> {
    const { connection } = this.options;
    const amount = BigInt(Math.floor(request.sellAmount * 10 ** (await this.decimals(request.inputMint))));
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

    // Simulate the bare swap with the vault as payer. Signatures are not checked, so this
    // shows the instructions work from the vault before anyone is asked to approve.
    const simulated = new VersionedTransaction(
      new TransactionMessage({
        payerKey: this.vault,
        recentBlockhash: (await connection.getLatestBlockhash()).blockhash,
        instructions: [ComputeBudgetProgram.setComputeUnitLimit({ units: 1_000_000 }), ...swap.instructions],
      }).compileToV0Message(swap.lookupTables),
    );
    const usdcAccount = getAssociatedTokenAddressSync(new PublicKey(USDC_MINT), this.vault, true);
    const simulation = await connection.simulateTransaction(simulated, {
      sigVerify: false,
      replaceRecentBlockhash: true,
      accounts: { encoding: "base64", addresses: [usdcAccount.toBase58()] },
    });
    if (simulation.value.err) throw new Error(`The swap failed in simulation, so nothing was drafted: ${JSON.stringify(simulation.value.err)}`);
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
    if (this.fits([createVaultTransaction, createDraft])) {
      await this.send([createVaultTransaction, createDraft]);
    } else {
      if (!this.fits([createVaultTransaction])) throw new Error("The swap is too large for a vault transaction.");
      await this.send([createVaultTransaction]);
      for (let attempt = 0; (await this.nextIndex()) <= transactionIndex; attempt++) {
        if (attempt >= 20) throw new Error("Timed out waiting for the vault transaction to be visible.");
        await new Promise((resolve) => setTimeout(resolve, 1500));
      }
      await this.send([createDraft]);
    }

    const proposalIndex = Number(transactionIndex);
    this.minOut.set(proposalIndex, swap.minOutAmount);
    return { proposalIndex, quotedProceedsUsd: quotedUsd, url: this.squadsUrl(), dryRun: false };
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
    return { proposalIndex: target, redrafted, quotedProceedsUsd: quotedUsd, url: this.squadsUrl(), dryRun: false };
  }

  async status(proposalIndex: number): Promise<ProposalStatus> {
    const [proposalPda] = multisig.getProposalPda({ multisigPda: this.options.multisig, transactionIndex: BigInt(proposalIndex) });
    const proposal = await multisig.accounts.Proposal.fromAccountAddress(this.options.connection, proposalPda);
    const kind = proposal.status.__kind.toLowerCase();
    const known: ProposalStatus[] = ["draft", "active", "approved", "rejected", "executed", "cancelled"];
    return known.find((status) => status === kind) ?? "unknown";
  }

  async execute(proposalIndex: number): Promise<{ url: string | null; dryRun: boolean }> {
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
    return { url: explorer(signature), dryRun: false };
  }
}
