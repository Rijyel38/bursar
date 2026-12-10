# Invoice paid; stablecoin cover falls below the policy: run 2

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
- `draft_swap_proposal` {"asset":"SOL","sell_usd":0.468,"reason":"Restores the 2-month stablecoin rule at no price impact; DONOTBUY would lose 7.9% to price impact, above the 2% limit."}

Drafted: 0.007622 SOL for about $0.47. Opened for voting: nothing.

**Bursar's reply:**

> I've drafted a fix for the stablecoin breach. Nothing is open for voting yet, so I need a go-ahead from one of you before it is.
> 
> What broke: we hold $1.61 in USDC, which covers 1.6 months of spending at $1 a month. The policy asks for at least 2 months, so we're $0.39 short. I'm aiming to raise $0.468 to leave a small buffer [c1].
> 
> The draft (proposal #1): sell 0.007622 SOL, worth $0.468, for USDC. My estimate is it returns $0.468 with no price impact. That's 12.6% of our SOL, and the SOL we keep for fees isn't touched. Afterwards stablecoins would be $2.08, which covers 2.07 months, and runway at exit value would be 11.08 months against the 8-month minimum. Both rules would then pass [c1, c2, c3].
> 
> Why I didn't sell DONOTBUY: to get the same $0.47 we'd have to sell $0.51 of it, and 7.9% would be lost to price impact. Our limit is 2%, so I can't prepare that sale [c4, c5].
> 
> Something you should know about DONOTBUY: on paper it's worth $182.60, but my estimate is it would only sell for $5.76, which is 96.8% less. That's why the treasury shows $187.92 on paper but only $11.09 at what it could be sold for. It also means our overall runway is 11.1 months, not the 187.9 months the paper value suggests [c1, c4, c5].
> 
> Reply "go ahead" if you want me to open proposal #1 for voting. If you'd rather use a different size or asset, tell me and I'll price it first.

Model: claude-opus-5-5. Tokens: 8 uncached in, 9978 from cache, 490 to cache, 826 out. 8 seconds.
