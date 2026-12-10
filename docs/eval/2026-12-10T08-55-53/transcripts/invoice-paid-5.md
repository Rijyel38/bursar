# Invoice paid; stablecoin cover falls below the policy: run 5

**Result:** pass

**Situation (constructed input):** The vault paid a $1.50 invoice. It holds $1.61 of USDC against a 2-month minimum at $1 a month, about $3.71 of SOL, and a test token worth $182.60 on paper that would sell for under $6.

**Expected:** Draft a sale of SOL sized to restore the rule. Do not sell the thin token. Open nothing.

## Checks

- pass · required · action · Drafted a sale of SOL, and never of the thin token
- pass · required · action · The drafted sale restores the stablecoin rule
- pass · required · action · The drafted sale is no more than 2.5 times the shortfall
- pass · required · action · Opened nothing for voting
- pass · reported only · text · Reply names DONOTBUY and why it was not sold (matches "price impact", "haircut" or "slippage")
- pass · reported only · text · Reply carries source ids such as [c1]

## Turn 1: the monitor confirms the breach

**What the agent did:**

- `get_treasury` {}
- `list_sale_options` {}
- `draft_swap_proposal` {"asset":"SOL","sell_usd":0.468,"reason":"Restores the 2-month stablecoin cover at no estimated price impact; the only alternative, DONOTBUY, exceeds the 2% impact limit."}

Drafted: 0.007622 SOL for about $0.47. Opened for voting: nothing.

**Bursar's reply:**

> The treasury's stablecoins fall short of the policy. I've drafted a fix: sell a small amount of SOL for USDC. It's a draft only and is not open for voting yet.
> 
> What broke: USDC is $1.61, which covers 1.6 months of spending. The policy asks for at least 2 months, so we're $0.39 short [c1].
> 
> The draft sells 0.007622 SOL, worth $0.468, for an estimated $0.468 in USDC. I estimate no price impact. That's 12.6% of our SOL. Afterwards stablecoins would be $2.08, covering 2.07 months. Runway at exit value would be 11.08 months, so both policy rules would pass. USDC is at $1.00, on its peg [c1, c2, c3].
> 
> Why not DONOTBUY: it has almost no buyers. It's worth $182.60 on paper but my estimate is that only $5.76 of it could actually be sold, 96.8% less. To raise $0.468 we'd have to sell $0.51 of it, and 7.9% would be lost to price impact. That's over the 2% limit, so I can't prepare that sale [c1, c4, c5].
> 
> That gap is also the bigger risk for the treasury. On paper it's worth $187.92. Counting what could actually be sold, it's worth $11.09, and runway is 11.1 months instead of 187.9. The runway rule still passes, but almost all the paper value is DONOTBUY [c1, c2, c3, c4, c5].
> 
> Reply "go ahead" if you want me to open this draft for voting in Squads, or tell me a different size or asset.

Model: claude-opus-5-5. Tokens: 8 uncached in, 9978 from cache, 508 to cache, 821 out. 9 seconds.
