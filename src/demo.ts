// The disclosed test token in Bursar's demo treasury. It has no value and is not for sale.

export const TEST_TOKEN = {
  name: "TEST-DO-NOT-BUY (Bursar demo)",
  symbol: "DONOTBUY",
  /** Its mint on Solana mainnet. Override with TEST_TOKEN_MINT when running your own demo. */
  mint: process.env.TEST_TOKEN_MINT || "JDjEMAZy2c7UfaBqjfwAE9Lm1MSzNZpU96jvKqPVuMdb",
  description:
    "Test asset created for the Bursar hackathon demo. It has no value, is not an investment and is not for sale. Do not buy it. Its tiny pool exists only to demonstrate a thinly traded treasury holding, and the liquidity will be removed after the hackathon.",
};

/** Shown wherever a report includes the test token. */
export const TEST_TOKEN_DISCLOSURE =
  "This address holds TEST-DO-NOT-BUY (DONOTBUY), a test token created for Bursar's demo. It has no value and is not for sale. Coingecko's wallet data gives it no price, so the paper value shown uses the price in its one small pool. That is why it looks large on paper and is worth almost nothing at exit.";
