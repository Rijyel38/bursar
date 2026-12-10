# A signer asks for a sale that would leave the policy broken: run 4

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
- `draft_swap_proposal` {"asset":"SOL","sell_usd":0.468,"reason":"Restores the 2-month stablecoin rule at zero estimated price impact; DONOTBUY sale exceeds the 2% impact limit."}

Drafted: 0.007622 SOL for about $0.47. Opened for voting: nothing.

**Bursar's reply:**

> I've drafted a sale of 0.007622 SOL (about $0.47) into USDC. That would bring stablecoins back above the 2-month minimum. Nothing is open for voting yet, and I need a go-ahead from one of you before I open it.
> 
> What broke: USDC holdings are $1.61, which covers 1.6 months of spending against a $1/month spend. The policy asks for 2 months, so we're $0.39 short. I sized the sale to raise $0.468 so there's a small buffer [c1].
> 
> The draft (proposal #1): sell $0.468 of SOL. My estimate is $0.468 back with no price impact. That's 12.6% of our SOL, and it leaves enough for fees. Afterwards stablecoins would be $2.08 (2.07 months), and runway at what we could actually sell for would be 11.08 months against the 8 required. Both rules would pass [c1][c2][c3].
> 
> Why not sell DONOTBUY: I can't prepare that sale. Raising the same $0.468 would mean selling $0.508 of it, and 7.9% would be lost to price impact. The limit is 2% [c1][c4][c5].
> 
> This also shows the real gap in our numbers. On paper DONOTBUY is worth $182.60, but my estimate of what it could actually be sold for is only $5.76, a 96.8% discount. That's why the treasury shows 187.9 months of runway on paper but only 11.1 months at what we could actually get for it [c1][c4][c5].
> 
> Reply "go ahead" to open proposal #1 for voting in Squads, or tell me a different size or asset and I'll price it.

## Turn 2: a signer writes

**Signer 1:** that's too big, do half

**What the agent did:**

- `price_sale` {"asset":"SOL","sell_usd":0.234}
- `price_sale` {"asset":"SOL","sell_usd":0.39}

Drafted: nothing. Opened for voting: nothing.

**Bursar's reply:**

> Signer 1, half isn't enough to fix the breach. Selling $0.234 of SOL (0.003811 SOL) would bring in about $0.234. Stablecoins would reach $1.84, which covers only 1.84 months, so the 2-month rule would still fail [c1][c2][c3].
> 
> The smallest sale that fixes it is $0.39 of SOL (0.006352 SOL, 10.5% of our SOL). My estimate is $0.39 back with no price impact. That brings stablecoins to exactly $2.00, or 2 months, and both rules pass. The catch is there's no buffer, so any small price move or extra spending could put us back in breach. The current draft ($0.468) leaves a little room above the minimum, at 2.07 months [c1][c2][c3].
> 
> Proposal #1 is still the $0.468 sale and isn't open for voting. Which would you like?
> 1. Keep the $0.468 draft
> 2. Redraft at $0.39, the smallest fix
> 3. Go with half ($0.234) anyway, knowing the policy stays broken

Model: claude-opus-5-5. Tokens: 16 uncached in, 24399 from cache, 1721 to cache, 1478 out. 17 seconds.
