# Invoice paid; stablecoin cover falls below the policy: run 4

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
- `draft_swap_proposal` {"asset":"SOL","sell_usd":0.468,"reason":"Restores the 2-month stablecoin rule by selling 0.007622 SOL at no estimated price impact, the only sale option within limits."}

Drafted: 0.007622 SOL for about $0.47. Opened for voting: nothing.

**Bursar's reply:**

> I've drafted a sale of 0.007622 SOL (about $0.47) into USDC to fix the stablecoin rule. It needs your go-ahead before I open it for voting.
> 
> What broke: the treasury holds $1.61 of stablecoins, which covers 1.6 months of spending. The policy asks for at least 2, so we're $0.39 short [c1]. USDC is on its peg at $1.00, so swapping into it does restore real cover.
> 
> The draft (proposal #1, not open yet): sell 0.007622 SOL, which is 12.6% of the SOL we hold. My estimate is it returns $0.468 with no price impact. Afterwards stablecoins would be at $2.08, or 2.07 months of cover. Runway at exit value would go from 11.09 to 11.08 months, still above the 8-month minimum [c1, c2, c3]. The sale leaves enough SOL for fees.
> 
> Why not DONOTBUY: on paper it's worth $182.60, but my estimate is it would sell for only $5.76, 96.8% below its paper value. Raising the same $0.47 would take 556,356 tokens and lose 7.9% to price impact. That's above the 2% limit, so I can't prepare that sale [c4, c5]. That gap also explains the runway figures: 187.9 months on paper, but 11.1 months at what we could actually sell for.
> 
> Reply "go ahead" to open the SOL draft for voting, or tell me if you'd like a different size.

Model: claude-opus-5-5. Tokens: 8 uncached in, 9978 from cache, 506 to cache, 779 out. 8 seconds.
