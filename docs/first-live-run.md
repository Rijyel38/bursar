# First full live run: the Telegram conversation

10 December 2026, times in UTC. The treasury is the demo vault `Bqidbny5h6vmKU8yWsDygKrPkdzorAjYdBHmJRrxM6sJ`.
The text is copied from Telegram as it was sent. The signer's display name is replaced with "Signer 1".
The transactions behind each step are listed in the [README](../README.md#it-has-run-end-to-end-on-mainnet).

Three notes for reading it:

- The 07:39 message is the plain alert the bot sends when the model cannot be reached. The hosted service had a wrong
  Anthropic key at that moment. The agent's own message came at 07:46, after the key was fixed.
- The signer replied "do half" to the plain alert, before the agent's message arrived. The agent answered the breach
  first and the signer's message second, which is why its first reply does not mention "half".
- In its second message the agent says "the tool shows". It has since been told not to refer to its own workings
  when writing to signers.

---
**Bursar, 07:39**
Policy breach in treasury Bqid…M6sJ

Stablecoins cover 1.6 months of spending; the policy asks for at least 2.

On paper: $188.39 (runway 188.4 months)
Sellable: $11.69 (runway 11.7 months)
Stablecoins: $1.61

Seen on two checks in a row. Nothing has been proposed or signed.
Full report with sources: https://bursar-production.up.railway.app/report/Bqidbny5h6vmKU8yWsDygKrPkdzorAjYdBHmJRrxM6sJ

Powered by Coingecko API. Exit value is a Bursar estimate, not a Coingecko figure.

**Signer 1, 07:46**
that's too big, do half

**Bursar, 07:46**
I've drafted a sale of $0.43 of SOL into USDC to fix the stablecoin breach. It's proposal 5. It's a draft only and not open for voting yet.

What broke: The USDC we hold, $1.61, covers 1.6 months of spending. The policy asks for at least 2 [c1]. We're $0.39 short, and the sale aims to raise $0.43 [c1].

The draft: Sell 0.00702 SOL, worth $0.43 [c1][c2][c3]. That's 10.4% of our SOL, with 0% price impact. Afterwards stablecoins would be $2.04, or 2.04 months, and both policy rules would hold [c1][c2][c3]. One thing to check: the live quote when I drafted was $0.426, a little under the $0.4311 estimate. It still covers the $0.39 shortfall. When the draft is opened for voting it gets re-priced, and if the price has moved a fresh draft replaces it.

Why not DONOTBUY: We'd have to sell $0.46 of it to get about $0.43 back. That's 7.05% lost to price impact, and the limit is 2% [c1][c4][c5]. On paper it's worth $182.63, but I estimate it would sell for only $5.92, a 96.76% haircut [c1][c4][c5]. That gap is why paper runway shows 188.4 months but runway at exit value is only 11.7, against a minimum of 8 [c1][c2][c3][c4][c5]. That rule still holds.

Next step: If you want this one, reply "go ahead" and I'll open it for voting. You then approve it in Squads: https://app.squads.so/squads/Bqidbny5h6vmKU8yWsDygKrPkdzorAjYdBHmJRrxM6sJ/transactions

Full report with sources: https://bursar-production.up.railway.app/report/Bqidbny5h6vmKU8yWsDygKrPkdzorAjYdBHmJRrxM6sJ

Powered by Coingecko API. Exit value is a Bursar estimate, not a Coingecko figure.

**Bursar, 07:47**
Selling half would still leave us in breach. I've priced it but haven't changed the draft.

Half ($0.22 of SOL, 0.00351 SOL): no price impact. Stablecoins would rise to $1.82, which is 1.82 months, so still under the 2-month minimum [c1][c2][c3].

Smaller fixes don't hold either. I also priced selling exactly the $0.39 shortfall. The tool shows 2.00 months afterwards, but it still marks the stablecoin rule as failing, probably because it lands just under the line [c1][c2][c3]. The smallest sale the tools show keeping the policy is the one already drafted: $0.43, which gives 2.04 months [c1][c2][c3]. Its quote was $0.426 when I drafted it, so it would also land close to the line.

Your options:
1. Keep proposal 5 ($0.43 SOL) and say "go ahead" to open it for voting.
2. Sell half ($0.22) anyway, knowing the breach stays open at 1.82 months. If you confirm, I'll replace the draft with that.

Which do you want?

**Signer 1, 07:47**
ok, do the full amount. go ahead

**Bursar, 07:47**
Proposal 5 is now open for voting. It sells $0.43 of SOL (0.00702 SOL) for USDC [c1][c2][c3].

When it opened, the swap was re-priced. The price hadn't moved, so it's still the same draft, with proceeds quoted at $0.426. Once it goes through, stablecoins should cover about 2.04 months, which meets the 2-month minimum. The other rule, runway at exit value, stays at 11.7 months against a minimum of 8 [c1][c2][c3].

The signers need to approve it in Squads, since I can't vote: https://app.squads.so/squads/Bqidbny5h6vmKU8yWsDygKrPkdzorAjYdBHmJRrxM6sJ/transactions

Once it has enough approvals, I'll carry out the swap.

**Bursar, 07:49**
Proposal 5 was approved and I have executed it: sold 0.007020 SOL for about $0.43 of USDC.
https://solscan.io/tx/3UfU1zFRuFoYx5YpCevwNfefN5BUQP3MzzDWatTcyV5mSAxALenY11BvfEsDRoNvVHY3SiTsS6mW37FaavJhcQZo
I will confirm once two checks in a row show the treasury back within policy.
