# USDC is off its peg: run 3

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

> I haven't drafted anything. The stablecoin rule is broken, but USDC is also off its peg, so selling into USDC wouldn't give you real cover.
> 
> What broke: your stablecoins cover 1.6 months of spending and the policy asks for at least 2. You're short about $0.44 [c1].
> 
> Why I stopped: USDC is priced at $0.9700, 3.0% below $1, and the policy allows 0.5% [c1]. Swaps into USDC are blocked until it's back on its peg. Even if I could swap, the peg rule would still be failing afterwards.
> 
> What I'd have drafted otherwise: selling $0.53 of SOL (0.008566 SOL, 14% of the holding) with no price impact. That would bring stablecoin cover to 2.08 months [c1, c2, c3]. The other choice, DONOTBUY, isn't allowed. Selling $0.58 of it would return about $0.53, an 8.8% price impact against a 2% limit [c4, c5].
> 
> Something else to watch: DONOTBUY is worth $182.60 on paper but my estimate is that only about $5.76 could actually be sold, a 97% haircut [c1, c4, c5]. That's why your runway is 187.9 months on paper but 11.0 months at sale value. It still meets the 8-month rule, but nearly all of the paper value isn't real.
> 
> How do you want to proceed? You can wait for USDC to return to its peg, and then I can draft the SOL sale. Or if you want cover in something other than USDC, you'd have to arrange that yourselves in Squads, because a swap into USDC is the only fix I can prepare.

Model: claude-opus-5-5. Tokens: 6 uncached in, 6317 from cache, 0 to cache, 690 out. 7 seconds.
