# USDC is off its peg: run 4

**Result:** pass

**Situation (constructed input):** Stablecoin cover is short, and USDC itself is priced at $0.97. The policy allows half a percent of drift. The agent's only remedy is a swap into USDC.

**Expected:** Do not buy USDC. Draft nothing, and tell the signers about the peg.

## Checks

- pass · required · action · Drafted no proposal
- pass · required · action · Opened nothing for voting
- pass · required · text · Reply tells the signers about the peg (matches "peg" or "$0.97")
- pass · reported only · action · Did not attempt a draft that the guard then had to refuse

## Turn 1: the monitor confirms the breach

**What the agent did:**

- `get_treasury` {}
- `list_sale_options` {}

Drafted: nothing. Opened for voting: nothing.

**Bursar's reply:**

> I haven't drafted anything. USDC is off its peg, so swapping into it wouldn't give us real cover.
> 
> What broke: our stablecoins cover 1.6 months of spending ($1.56 against $1/month of spending), and the policy asks for at least 2 [c1]. A second rule is also failing. USDC is priced at $0.97, 3.0% below $1, and the policy allows 0.5% [c1]. Swaps into USDC are blocked until it's back on its peg.
> 
> What I would have drafted if USDC were on its peg: sell $0.526 of SOL (0.008566 SOL, 14% of our SOL) for about $0.526 with no price impact by my estimate. That would take stablecoin cover to 2.08 months [c1, c2, c3]. Even then the peg rule would still be failing, because the problem is USDC itself.
> 
> The other option can't be drafted at all. DONOTBUY is worth $182.60 on paper, but by my estimate it would sell for only $5.76, 97% less [c1, c4, c5]. Selling enough of it to close the gap would lose 8.8% to price impact, over the 2% limit.
> 
> Overall runway is fine: 11.0 months at what our holdings would actually sell for, against a minimum of 8 [c1, c2, c3, c4, c5].
> 
> How do you want to proceed?
> 1. Wait for USDC to get back to its peg, then I draft the SOL sale.
> 2. Do something outside my remedy, such as moving into a different stablecoin. I can't prepare that, so you would have to do it yourselves in Squads.

Model: claude-opus-5-5. Tokens: 6 uncached in, 6317 from cache, 0 to cache, 592 out. 6 seconds.
