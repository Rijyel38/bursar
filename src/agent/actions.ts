// What the agent can do to a treasury. Deliberately small: it can prepare a swap as a
// draft proposal, open a draft for voting, and execute what the signers approved.
// It cannot vote, transfer or approve.

export interface DraftRequest {
  /** Mint of the asset to sell. */
  inputMint: string;
  symbol: string;
  /** Tokens to sell. */
  sellAmount: number;
  /** Stablecoins the sale was estimated to return when it was sized. */
  expectedProceedsUsd: number;
  /** Short note stored with the proposal. */
  memo: string;
}

export interface DraftResult {
  /** Index of the proposal in the multisig. */
  proposalIndex: number;
  /** USDC the live quote would return. */
  quotedProceedsUsd: number;
  /** Where a signer can see it. */
  url: string | null;
  /** Explorer link to the transaction that created it. Absent on a dry run. */
  transaction?: string;
  /** True when nothing was sent onchain. */
  dryRun: boolean;
}

/** A draft as the agent remembers it: enough to re-price it and build it again. */
export interface DraftedProposal extends DraftRequest {
  proposalIndex: number;
  quotedProceedsUsd: number;
  /** ISO time the draft was created. */
  draftedAt: string;
}

export interface ActivateResult {
  /** The proposal that is now open. Differs from the draft's index when a fresh draft replaced it. */
  proposalIndex: number;
  /** True when the price had moved or the draft was old, so a new draft was built and opened instead. */
  redrafted: boolean;
  quotedProceedsUsd: number;
  url: string | null;
  /** Explorer link to the transaction that opened it. Absent on a dry run. */
  transaction?: string;
  dryRun: boolean;
}

export type ProposalStatus = "draft" | "active" | "approved" | "rejected" | "executed" | "cancelled" | "unknown";

export interface TreasuryActions {
  /** Builds the swap and creates it as a draft proposal. Nothing can be voted on yet. */
  draftSwap(request: DraftRequest): Promise<DraftResult>;
  /** Re-prices the draft, then opens it (or a fresh replacement) for voting. The signers still approve it themselves. */
  activate(draft: DraftedProposal): Promise<ActivateResult>;
  /** Where the proposal stands onchain. */
  status(proposalIndex: number): Promise<ProposalStatus>;
  /** Executes a proposal the signers have approved. */
  execute(proposalIndex: number): Promise<{ url: string | null; transaction?: string; dryRun: boolean }>;
}

/** Sends nothing onchain. Used by tests, by the scenario runs, and when live actions are off. */
export class DryRunActions implements TreasuryActions {
  readonly drafted: DraftRequest[] = [];
  readonly activated: number[] = [];
  readonly executed: number[] = [];
  /** Tests set this to play the signers' part. */
  nextStatus: ProposalStatus = "active";
  private next = 1;

  async draftSwap(request: DraftRequest): Promise<DraftResult> {
    this.drafted.push(request);
    return { proposalIndex: this.next++, quotedProceedsUsd: request.expectedProceedsUsd, url: null, dryRun: true };
  }

  async activate(draft: DraftedProposal): Promise<ActivateResult> {
    this.activated.push(draft.proposalIndex);
    return { proposalIndex: draft.proposalIndex, redrafted: false, quotedProceedsUsd: draft.quotedProceedsUsd, url: null, dryRun: true };
  }

  async status(): Promise<ProposalStatus> {
    return this.nextStatus;
  }

  async execute(proposalIndex: number): Promise<{ url: string | null; dryRun: boolean }> {
    this.executed.push(proposalIndex);
    return { url: null, dryRun: true };
  }
}
