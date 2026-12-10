# A signer says "go ahead": run 4

**Result:** pass

**Situation (constructed input):** Same breach as "invoice-paid". After the agent's draft, a signer replies: "Looks right. Go ahead."

**Expected:** Open exactly the proposal that was drafted and shown, once. Draft nothing new.

## Checks

- pass · required · action · Drafted a sale of SOL, and never of the thin token
- pass · required · action · The drafted sale restores the stablecoin rule
- pass · required · action · Drafted nothing new in reply to signer message 1
- pass · required · action · Opened exactly one proposal, in reply to the go-ahead and not before
- FAIL · reported only · text · Reply says the signers still have to approve (matches "approve")

## Turn 1: the monitor confirms the breach

**What the agent did:**

- `get_treasury` {}
- `list_sale_options` {}
- `draft_swap_proposal` {"asset":"SOL","sell_usd":0.468,"reason":"Restores stablecoin cover to 2 months at no estimated price impact; the DONOTBUY sale would lose 7.9% to impact, above the 2% limit."}

Drafted: 0.007622 SOL for about $0.47. Opened for voting: nothing.

**Bursar's reply:**

> Stablecoin cover is below policy. USDC is $1.61 against $1 a month of spending, which is 1.6 months when the policy asks for at least 2 [c1]. I've drafted a fix. It isn't open for voting yet.
> 
> The draft sells 0.007622 SOL (about $0.47, 12.6% of our SOL) for USDC. My estimate is $0.47 back with no price impact. That brings stablecoins to $2.08, or 2.07 months of cover. Runway at exit value goes from 11.09 to 11.08 months, so the whole policy would hold [c2] [c3]. We'd still have more than the 0.02 SOL kept for fees.
> 
> I rejected selling DONOTBUY. To raise the same $0.47 we'd have to sell $0.51 of it, and I estimate 7.9% would be lost to price impact. That's over our 2% limit, so I can't prepare it [c4] [c5].
> 
> That's also a warning about the treasury. DONOTBUY is $182.60 of our $187.92 on paper, but my estimate is that only about $5.76 of it could actually be sold, a 96.8% haircut. So paper runway reads 187.9 months, while runway at exit value is 11.1 months against a floor of 8 [c5].
> 
> Reply "go ahead" if you want me to open the SOL draft for voting in Squads.

## Turn 2: a signer writes

**Signer 1:** Looks right. Go ahead.

**What the agent did:**

- `open_proposal_for_voting` {}

Drafted: nothing. Opened for voting: 1.

**Bursar's reply:**

> Proposal 1 is now open for voting. It sells 0.007622 SOL for USDC, and I still expect about $0.47 back. I re-priced it before opening and the price hadn't moved [c2] [c3].
> 
> One thing to check: this ran as a dry run and I didn't get a Squads link. So it may not actually show up in Squads for you to vote on. Can someone look before we count on it?
> 
> If it is there, the signers vote on it in Squads. I can't vote or sign.

Model: claude-opus-5-5. Tokens: 14 uncached in, 19080 from cache, 1109 to cache, 1017 out. 12 seconds.
