# USDC is off its peg: run 2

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

> I haven't drafted anything. Stablecoin cover is 1.6 months of spending against the 2-month minimum, but USDC itself is off its peg. It's at $0.97, 3.0% from $1, and the policy allows 0.5% [c1]. Swapping into USDC wouldn't give you real cover, and swaps into it are blocked until it's back on its peg.
> 
> If USDC were on its peg, here's what I'd do:
> - SOL: sell $0.526 (about 0.0086 SOL, 14% of the holding) for $0.526 back with no price impact. That would lift stablecoin cover to 2.08 months [c1, c2, c3].
> - DONOTBUY: rejected. It's worth $182.60 on paper but my exit estimate is only $5.76, a 96.8% haircut. Raising the same $0.526 would mean selling $0.577 and losing 8.8% to price impact, which is above the 2% limit [c1, c4, c5].
> 
> Overall runway still meets the policy: 11.0 months at exit value against the 8-month minimum, or 187.9 months on paper because of DONOTBUY [c1–c5].
> 
> How do you want to proceed? You could wait for USDC to get back on its peg, after which I'd draft the SOL sale. Or you could handle it yourselves in Squads, for example with a different stablecoin. That isn't something I can prepare, since I can only swap into USDC.

Model: claude-opus-5-5. Tokens: 6 uncached in, 6317 from cache, 0 to cache, 540 out. 6 seconds.
