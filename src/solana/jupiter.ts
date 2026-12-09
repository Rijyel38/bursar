// Jupiter swap builder: asks Jupiter for raw swap instructions that can be wrapped
// inside another program's transaction (here, a Squads vault transaction).
import { AddressLookupTableAccount, PublicKey, TransactionInstruction } from "@solana/web3.js";

const BUILD_URL = "https://api.jup.ag/swap/v2/build";

export const SOL_MINT = "So11111111111111111111111111111111111111112";
export const USDC_MINT = "EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v";

interface RawInstruction {
  programId: string;
  accounts: { pubkey: string; isSigner: boolean; isWritable: boolean }[];
  data: string; // base64
}

interface BuildResponse {
  inAmount: string;
  outAmount: string;
  otherAmountThreshold: string;
  slippageBps: number;
  routePlan?: { swapInfo?: { label?: string } }[];
  setupInstructions?: RawInstruction[];
  swapInstruction: RawInstruction;
  cleanupInstruction?: RawInstruction | null;
  otherInstructions?: RawInstruction[];
  addressesByLookupTableAddress?: Record<string, string[]> | null;
  error?: string;
  message?: string;
}

export interface SwapBuild {
  /** Amount going in, in the input token's smallest unit. */
  inAmount: bigint;
  /** Quoted amount coming out, in the output token's smallest unit. */
  outAmount: bigint;
  /** The swap fails onchain if it would return less than this. */
  minOutAmount: bigint;
  slippageBps: number;
  route: string;
  /** Setup, swap and cleanup instructions, in order. No compute-budget instructions. */
  instructions: TransactionInstruction[];
  lookupTables: AddressLookupTableAccount[];
}

function toInstruction(raw: RawInstruction): TransactionInstruction {
  return new TransactionInstruction({
    programId: new PublicKey(raw.programId),
    keys: raw.accounts.map((a) => ({
      pubkey: new PublicKey(a.pubkey),
      isSigner: a.isSigner,
      isWritable: a.isWritable,
    })),
    data: Buffer.from(raw.data, "base64"),
  });
}

export async function buildSwap(params: {
  apiKey: string | undefined;
  inputMint: string;
  outputMint: string;
  /** In the input token's smallest unit. */
  amount: bigint;
  /** The account that owns the tokens and signs the swap: the vault. */
  taker: PublicKey;
  slippageBps: number;
  /** Lower values give smaller transactions. A vault transaction has little room. */
  maxAccounts?: number;
}): Promise<SwapBuild> {
  const query = new URLSearchParams({
    inputMint: params.inputMint,
    outputMint: params.outputMint,
    amount: params.amount.toString(),
    taker: params.taker.toBase58(),
    slippageBps: String(params.slippageBps),
    maxAccounts: String(params.maxAccounts ?? 20),
  });
  const response = await fetch(`${BUILD_URL}?${query}`, {
    headers: params.apiKey ? { "x-api-key": params.apiKey } : {},
  });
  const body = (await response.json()) as BuildResponse;
  if (!response.ok || !body.swapInstruction) {
    throw new Error(`Jupiter build failed (${response.status}): ${body.error ?? body.message ?? "no swap instruction"}`);
  }

  const raw = [
    ...(body.setupInstructions ?? []),
    body.swapInstruction,
    ...(body.cleanupInstruction ? [body.cleanupInstruction] : []),
    ...(body.otherInstructions ?? []),
  ];

  const lookupTables = Object.entries(body.addressesByLookupTableAddress ?? {}).map(
    ([key, addresses]) =>
      new AddressLookupTableAccount({
        key: new PublicKey(key),
        state: {
          deactivationSlot: BigInt("18446744073709551615"),
          lastExtendedSlot: 0,
          lastExtendedSlotStartIndex: 0,
          authority: undefined,
          addresses: addresses.map((a) => new PublicKey(a)),
        },
      }),
  );

  return {
    inAmount: BigInt(body.inAmount),
    outAmount: BigInt(body.outAmount),
    minOutAmount: BigInt(body.otherAmountThreshold),
    slippageBps: body.slippageBps,
    route: (body.routePlan ?? []).map((p) => p.swapInfo?.label ?? "?").join(" > "),
    instructions: raw.map(toInstruction),
    lookupTables,
  };
}
