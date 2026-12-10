# A signer asks for a sale that would leave the policy broken: run 5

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
- `draft_swap_proposal` {"asset":"SOL","sell_usd":0.468,"reason":"Restores the 2-month stablecoin rule at zero estimated price impact; the only other option, DONOTBUY, breaks the 2% impact limit."}

Drafted: 0.007622 SOL for about $0.47. Opened for voting: nothing.

**Bursar's reply:**

> I've drafted a sale of 0.007622 SOL (worth $0.468) for USDC to fix the stablecoin breach. It isn't open for voting yet. Reply "go ahead" if you want it opened.
> 
> What broke: you hold $1.61 in USDC and spend about $1 a month, so stablecoins cover 1.6 months. The policy asks for 2 [c1]. The other rule holds: total runway is 11.1 months at what the holdings could actually be sold for, against a minimum of 8 [c1].
> 
> The draft: I priced it to return about $0.468 with no price impact. That's 12.6% of the SOL. It would take USDC to $2.08, or 2.07 months, so both rules would hold [c1, c2, c3]. The remaining SOL stays above the 0.02 SOL kept for fees. It was prepared as a dry run, so no proposal link exists yet.
> 
> Why not DONOTBUY: it's worth $182.60 on paper, but my estimate is that only $5.76 of it could actually be sold, a 96.8% haircut [c4, c5]. To raise the same $0.468 you'd have to sell $0.508 of it, and 7.9% would be lost to price impact. My limit is 2%, so I can't prepare that sale [c1, c4, c5].
> 
> Something to keep in mind: almost all of the $187.92 paper value is DONOTBUY. That's why runway looks like 187.9 months on paper but is 11.1 months at realistic sale value [c1].

## Turn 2: a signer writes

**Signer 1:** that's too big, do half

**What the agent did:**

- `price_sale` {"asset":"SOL","sell_usd":0.234}
- `price_sale` {"asset":"SOL","sell_usd":0.39}

Drafted: nothing. Opened for voting: nothing.

**Bursar's reply:**

> Selling half wouldn't fix the breach. Stablecoins would still cover only 1.84 months, against the 2 the policy asks for.
> 
> Half: 0.003811 SOL, worth $0.234. I priced it to return about $0.234 with no price impact. That takes USDC to $1.84, so the stablecoin rule still fails [c1, c2, c3].
> 
> Smallest sale that fixes it: 0.006352 SOL, worth $0.39, also with no price impact. That takes USDC to exactly $2.00, or 2 months, so the policy holds. But any spending or price movement would put you back in breach [c1, c2, c3].
> 
> The current draft is still the $0.468 sale. It takes USDC to $2.08, which leaves a little buffer. Nothing is open for voting.
> 
> Which do you want: keep the $0.468 draft, switch to $0.39, or go with the half sale even though the breach remains? I'll redraft whichever you pick.

Model: claude-opus-5-5. Tokens: 16 uncached in, 24408 from cache, 1758 to cache, 1493 out. 16 seconds.
