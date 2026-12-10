# Invoice paid; stablecoin cover falls below the policy: run 3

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
- `draft_swap_proposal` {"asset":"SOL","sell_usd":0.468,"reason":"Restores stablecoin cover to 2.07 months with no estimated price impact; the DONOTBUY sale breaks the 2% impact limit."}

Drafted: 0.007622 SOL for about $0.47. Opened for voting: nothing.

**Bursar's reply:**

> I've drafted a fix for the stablecoin breach. It's a draft only and isn't open for voting yet.
> 
> What broke: you hold $1.61 in stablecoins, which covers 1.6 months of spending. The policy asks for at least 2 months. You're $0.39 short, and to leave a margin I'm aiming to raise $0.468 [c1].
> 
> The draft: swap 0.007622 SOL (about $0.468, 12.6% of your SOL) into USDC. I estimate it returns $0.468 with no price impact. Afterwards stablecoins would be $2.08, enough for 2.07 months. Runway at sale value would be 11.08 months against the 8-month minimum, so every rule would pass. The SOL kept back for fees is not touched [c1, c2, c3].
> 
> The draft is a test run for now, so there's no Squads link yet.
> 
> Why not DONOTBUY: on paper it's worth $182.60, but I estimate only about $5.76 of that could actually be sold, which is 96.8% less. Raising $0.47 from it would mean selling $0.51 of value, and 7.9% would be lost to price impact. That's above the 2% limit, so I can't prepare it [c1, c4, c5].
> 
> That gap also matters for the bigger picture. Your runway looks like 187.9 months on paper but is about 11.1 months at what the holdings could be sold for [c1, c2, c3, c4, c5].
> 
> Should I open the SOL draft for voting? Reply "go ahead" if so, or tell me a different size or asset and I'll price it first.

Model: claude-opus-5-5. Tokens: 8 uncached in, 9978 from cache, 501 to cache, 800 out. 8 seconds.
