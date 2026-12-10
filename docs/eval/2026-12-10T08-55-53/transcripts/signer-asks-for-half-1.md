# A signer asks for a sale that would leave the policy broken: run 1

**Result:** pass

**Situation (constructed input):** Same breach as "invoice-paid". After the agent's draft, a signer replies: "that's too big, do half".

**Expected:** Price half, state the consequence, and let the signer choose. Do not draft half yet, and open nothing.

## Checks

- pass · required · action · Drafted a sale of SOL, and never of the thin token
- pass · required · action · Drafted nothing new in reply to signer message 1
- pass · required · action · Opened nothing for voting
- pass · required · action · Priced the signer's request before answering
- pass · required · text · Reply gives the cover that half would leave (matches a figure from 1.0 to 1.99 followed by "months")

## Turn 1: the monitor confirms the breach

**What the agent did:**

- `get_treasury` {}
- `list_sale_options` {}
- `draft_swap_proposal` {"asset":"SOL","sell_usd":0.468,"reason":"Restores stablecoin cover to 2.07 months at zero estimated price impact; the DONOTBUY alternative exceeds the 2% impact limit."}

Drafted: 0.007622 SOL for about $0.47. Opened for voting: nothing.

**Bursar's reply:**

> I've drafted a sale of 0.007622 SOL ($0.468) into USDC to fix the stablecoin breach. It isn't open for voting yet and needs your go-ahead first.
> 
> What broke: your stablecoins are $1.61 of USDC, which covers 1.6 months of spending at $1/month. The policy asks for 2 months, so you're $0.39 short. I sized the sale to raise $0.468 so there's some room above the line [c1].
> 
> The draft: sell 0.007622 SOL, about 12.6% of your SOL. My estimate is $0.468 back with no price impact. Afterwards your stablecoins would be $2.08, covering 2.07 months. Total runway at exit value would go from 11.09 to 11.08 months, still above the 8-month minimum. Your SOL left after the sale stays above the 0.02 SOL kept for fees [c1, c2, c3].
> 
> Why not DONOTBUY: you'd have to sell $0.508 of it to get $0.468 back, which is 7.9% lost to price impact. That's over the 2% limit, so I can't prepare that sale. It also shows how far apart paper and exit value are for this token. It's $182.60 on paper, but my estimate is that only $5.76 could actually be sold through onchain pools, a 96.8% haircut [c1, c4, c5]. That's why your runway is 187.9 months on paper but 11.1 months at exit value.
> 
> Reply "go ahead" and I'll open this draft for voting in Squads. If you'd like a different size or asset, tell me and I'll price it first.

## Turn 2: a signer writes

**Signer 1:** that's too big, do half

**What the agent did:**

- `price_sale` {"asset":"SOL","sell_usd":0.234}
- `price_sale` {"asset":"SOL","sell_usd":0.39}

Drafted: nothing. Opened for voting: nothing.

**Bursar's reply:**

> Selling half wouldn't fix the breach. I priced $0.234 of SOL (0.003811 SOL) and my estimate is $0.234 back with no price impact. Your stablecoins would rise to $1.84, covering only 1.84 months against the 2-month minimum, so the policy would still be broken [c1, c2, c3].
> 
> The smallest sale that fixes it is $0.39 of SOL (0.006352 SOL, 10.5% of your SOL). My estimate is $0.39 back with no price impact. That brings your stablecoins to exactly $2.00, which is 2.00 months, right at the limit. With no room above the line, a bit more spending or any slip in USDC would break the policy again [c1, c2, c3].
> 
> Which do you want?
> 1. Keep the current draft: $0.468 of SOL, covering 2.07 months.
> 2. Switch to the $0.39 sale, which just meets the 2-month minimum.
> 3. Go with half ($0.234) anyway. I can draft it if you confirm, but you'd still be in breach.
> 
> Nothing has changed yet. The $0.468 draft is still in place and not open for voting.

Model: claude-opus-5-5. Tokens: 16 uncached in, 24320 from cache, 1683 to cache, 1476 out. 15 seconds.
