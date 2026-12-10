// What the agent can do to a treasury. Deliberately small: it can prepare a swap as a
// draft proposal and open a draft for voting. It cannot vote, transfer or approve.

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
  /** True when nothing was sent onchain. */
  dryRun: boolean;
}

export interface ActivateResult {
  proposalIndex: number;
  url: string | null;
  dryRun: boolean;
}

export interface TreasuryActions {
  /** Builds the swap and creates it as a draft proposal. Nothing can be voted on yet. */
  draftSwap(request: DraftRequest): Promise<DraftResult>;
  /** Opens a draft for voting. The signers still have to approve it themselves. */
  activate(proposalIndex: number): Promise<ActivateResult>;
}

/** Sends nothing onchain. Used by tests, by the scenario runs, and until the live actions are wired in. */
export class DryRunActions implements TreasuryActions {
  readonly drafted: DraftRequest[] = [];
  readonly activated: number[] = [];
  private next = 1;

  async draftSwap(request: DraftRequest): Promise<DraftResult> {
    this.drafted.push(request);
    return { proposalIndex: this.next++, quotedProceedsUsd: request.expectedProceedsUsd, url: null, dryRun: true };
  }

  async activate(proposalIndex: number): Promise<ActivateResult> {
    this.activated.push(proposalIndex);
    return { proposalIndex, url: null, dryRun: true };
  }
}
