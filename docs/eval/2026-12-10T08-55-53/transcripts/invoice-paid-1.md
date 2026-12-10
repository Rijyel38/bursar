# Invoice paid; stablecoin cover falls below the policy: run 1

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
- `draft_swap_proposal` {"asset":"SOL","sell_usd":0.468,"reason":"Restores the 2-month stablecoin cover at zero price impact; DONOTBUY's sale would lose 7.9% to price impact, over the 2% limit."}

Drafted: 0.007622 SOL for about $0.47. Opened for voting: nothing.

**Bursar's reply:**

> I've drafted a sale of 0.007622 SOL (about $0.47) into USDC to fix the stablecoin breach. It needs your go-ahead before I open it for voting.
> 
> What broke: your stablecoins are $1.61 of USDC against spending of $1 a month. That covers 1.6 months, and the policy asks for at least 2 [c1]. USDC is on its peg at $1.00.
> 
> The draft (proposal #1, not open for voting): sell 0.007622 SOL, $0.468 of market value, for about $0.468 of USDC. My estimate of the price impact is 0%. That's 12.6% of your SOL, and it leaves more than the 0.02 SOL kept for fees. Afterwards stablecoins would be $2.08, covering 2.07 months, and the whole policy would hold [c1, c2, c3]. It's marked as a dry run, so treat it as a preview for now.
> 
> Why not DONOTBUY: raising the same $0.47 would mean selling $0.51 of it. About 7.9% would be lost to price impact, which is over the 2% limit, so I can't prepare that sale [c1, c4, c5].
> 
> DONOTBUY is also why the treasury looks much bigger than it is. On paper it's worth $182.60, but my estimate of what it could actually be sold for is $5.76, a 96.8% haircut. By paper value you have 187.9 months of runway. By what could actually be sold, it's 11.1 months. That still meets the 8-month rule, and the SOL sale would leave it at 11.08 months [c1, c2, c3, c4, c5].
> 
> Reply "go ahead" if you want me to open this draft for voting in Squads, or tell me a different size if you'd like that priced.

Model: claude-opus-5-5. Tokens: 8 uncached in, 9978 from cache, 506 to cache, 950 out. 9 seconds.
