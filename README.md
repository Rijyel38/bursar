# Bursar

**A treasury agent for Solana multisigs.** Bursar watches a team's Squads treasury against the team's own written policy. It values each holding at what it could really be sold for, using pool data from the Coingecko API. When the policy breaks, it works out what to sell, drafts the swap as a Squads proposal, negotiates the size with the signers in Telegram, and executes once they approve. It can never vote.

- **Live:** https://bursar-production.up.railway.app
- **The agent's decision log:** https://bursar-production.up.railway.app/agent
- **Value any Solana address:** https://bursar-production.up.railway.app/report/AVPKzX2QZ8E23SWR728yhMTnnqr9UjAZdgemfaE3qHg5

Built for the [Long Tail hackathon](https://superteam.fun/earn/listing/long-tail-ai-agents-with-coingecko-data), AI Agents track. Started on 9 December 2026.

The demo treasury is a real 2-of-3 Squads multisig on mainnet holding about $6 of SOL and USDC, plus a test token we created and disclose below.

## It has run end to end on mainnet

On 10 December 2026 the hosted agent took one breach from detection to an executed swap. Times are UTC.

| Time | What happened | Transaction |
|---|---|---|
| 07:31 | The signers paid a $1.50 USDC invoice from the vault, in the Squads app. Stablecoins fell to 1.6 months of spending; the policy asks for 2. | [5nxZ…cQAf](https://solscan.io/tx/5nxZDxKLxEYqhPM7P9kKW8oaCXZUtqJwsGRdE1a4c8UNmdSJECysPL4454QsBmUFpjfDmZ51w476ZHUkCzkRcQAf) |
| 07:34, 07:39 | The monitor saw the breach, then confirmed it on a second check. | [decision log](https://bursar-production.up.railway.app/agent) |
| 07:46 | The agent drafted proposal 5: sell 0.00702 SOL for USDC. It rejected selling the test token, which would have lost 7% to price impact against a 2% limit. | [4V6g…CQxN](https://solscan.io/tx/4V6gFRQ7iUU4XXrtgLnTgEqAP3N1qthZ8GuijHJ8aVoeWq3PGNejRkMHKZXppiRs2NroNMJ7C4AiKYG9x2yWCQxN) |
| 07:47 | A signer asked for half. The agent priced half, said it would leave 1.82 months against the 2 required, and kept its draft. On the signer's go-ahead it re-priced the swap and opened the proposal for voting. | [3vHp…eL2x](https://solscan.io/tx/3vHpXgbPHoJ1Z7So8SZfVymd92gfLkJyxbKcZPGUPAFooHSuTLRpdF1mKbJ5ozoYGvKJa9GBxCpQYpPFv4HeL2x) |
| 07:49 | Both signers approved in Squads. The agent executed the swap. Stablecoins: 2.03 months. | [3UfU…cQZo](https://solscan.io/tx/3UfU1zFRuFoYx5YpCevwNfefN5BUQP3MzzDWatTcyV5mSAxALenY11BvfEsDRoNvVHY3SiTsS6mW37FaavJhcQZo) |

The full Telegram conversation is in [docs/first-live-run.md](docs/first-live-run.md).

Two things went wrong in that run, and both are still visible in the decision log. The hosted service had a wrong Anthropic key, so the agent's first attempt failed; the signers still received a plain alert, and the agent answered once the key was fixed. And the swap landed the treasury at 2.03 months, closer to the limit than intended, so the safety margin on sale sizes was raised from 10% to 20% afterwards.

## Why exit value

A dashboard values a treasury at market price times balance. For a thinly traded token, that number cannot be realised: selling moves the price. The demo vault shows the gap. Its test token is worth about $183 at its pool price, and about $6 if it were actually sold into that pool. A treasury that counts the $183 towards its runway is wrong about how long it can keep paying people.

Bursar's exit value is the estimate of what a holding would return if sold. It is what the policy is checked against, and it is what decides which asset the agent proposes to sell.

## How it works

1. **Monitor** (code). Every 5 minutes it values the treasury and checks each policy rule. A rule must fail on two checks in a row before the breach is confirmed, and pass twice before it is resolved. A failed data fetch changes nothing.
2. **Options** (code). For each holding it sizes the sale that would restore the policy, prices it through that holding's pools, applies the limits, and re-checks the policy on the treasury the sale would leave.
3. **Decision** (Claude). The model sees those options, chooses one, drafts it, and explains to the signers what broke and why it rejected the alternatives. It never does the arithmetic.
4. **Negotiation** (Claude and code). A signer can push back in Telegram. The agent prices exactly what was asked, states the consequence, and lets the signer choose.
5. **Onchain** (code). The draft becomes a real Squads proposal. On a signer's go-ahead the agent re-prices it and opens it for voting. After the signers approve in Squads, the agent executes.

The policy is a small YAML file the team writes. See [policies/demo-vault.yaml](policies/demo-vault.yaml) and [policies/example.yaml](policies/example.yaml).

## How this differs from the Builder Kit recipes

The four recipes in the hackathon's Builder Kit read data and report on it: a cited market report, a scored screener, a wallet view, an analytics page. Bursar uses the same kind of data to prepare a transaction.

- **It acts.** It creates vault transactions and proposals in a live multisig, and executes them after human approval.
- **The data changes the action.** Pool composition from the Coingecko API decides which asset is sold and how much, and stops the agent from proposing a sale into a pool that cannot absorb it.
- **It negotiates.** A signer's counter-request is priced and answered with its consequence, and the agent holds its position when the request would leave the policy broken.

## Try it

**With no keys.** Open the [live site](https://bursar-production.up.railway.app), paste any Solana address, and compare its paper value with its exit value. Then read the [decision log](https://bursar-production.up.railway.app/agent).

**With a Coingecko API key** (Analyst plan or above):

```bash
npm ci
cp .env.example .env          # set COINGECKO_API_KEY
npm run report -- AVPKzX2QZ8E23SWR728yhMTnnqr9UjAZdgemfaE3qHg5 --burn 50000
npm run serve                 # the report site on http://localhost:8787
```

**With an Anthropic key as well**, watch the real agent work through a breach without sending anything onchain:

```bash
# also set ANTHROPIC_API_KEY in .env
npm run agent-dryrun -- "that's too big, do half" "ok, keep your draft and go ahead"
```

This values the demo vault live, removes $1 of stablecoins from the input to simulate an invoice (the output says so), and prints the agent's messages and its decision log. Each quoted argument is one message from a signer, so you can try your own.

**Tests** need no keys or network:

```bash
npm test
npm run typecheck
```

Running your own agent against your own multisig is described under [Setup](#setup).

## How Coingecko API is used

Every number the agent uses comes from three Coingecko API endpoints. Each one drives a decision.

| Endpoint | What Bursar reads | What it decides |
|---|---|---|
| `GET /onchain/wallets/{address}/balances` | Each holding's balance, price and value. It works for a multisig vault address. | The paper value, the stablecoin total, and whether the stablecoin rule holds. |
| `GET /onchain/networks/solana/tokens/{mint}/pools` | Each holding's most-traded pools: DEX, 24-hour volume, the tokens on each side, and the pool's own price. | Which pools count. Only pools paired with USDC, USDT or SOL do, because a seller must receive something sound. Also the price for tokens the wallet data cannot price yet. |
| `GET /onchain/networks/solana/pools/multi/{addresses}?include_composition=true` | How much of each token each pool holds, in USD. | The exit value of each holding, the price impact of any proposed sale, and so which asset the agent sells and which it refuses to. |

A fourth, `GET /simple/price`, is used by the stand-alone swap script (`npm run squads -- simulate-swap`) to compare a Jupiter quote with Coingecko's aggregated SOL price.

**Exit value is Bursar's own estimate. It is not a Coingecko field,** and the site, the API and every Telegram message say so. It is computed like this ([src/valuation/exit.ts](src/valuation/exit.ts)):

- **Constant-product pools:** proceeds follow from the pool's balances. Selling `s` into a pool holding `own` of the token and `counter` of the other asset returns `counter × s / (own + s)`.
- **Concentrated-liquidity pools:** balances do not describe depth, so capacity is taken as 10% of 24-hour volume for each day of the policy's selling period (30 days by default).
- A holding is sold first through concentrated capacity, and the rest through constant-product pools. The result never exceeds the paper value.
- Pool type is not in the API, so Bursar maps it from the DEX identifier. An unknown DEX is treated as concentrated, which never assumes depth it cannot verify.

**Every figure carries its source.** The client ([src/coingecko/client.ts](src/coingecko/client.ts)) records each call's path and time under an id such as `c3`. Those ids appear beside the numbers on the report page and in the agent's messages.

**Use of the allowance.** A check of the demo vault makes about five calls, so the monitor uses roughly 1,500 calls a day. The public report page caches each address for 5 minutes, limits each visitor to 8 new reports per 10 minutes, and looks up at most 25 holdings per report.

Attribution appears on every page and in every Telegram message: Powered by [Coingecko API](https://www.coingecko.com/en/api/). On-chain data provided by GeckoTerminal.

## How Solana is used

Bursar is a member of a Squads v4 multisig on mainnet (program `SQDS4ep65T869zMMBKyuUq6aD6EgTu8psMjkvj52pCf`), through `@sqds/multisig`.

- **The multisig** has two human signers with every permission and the agent with **Initiate and Execute only**. The threshold is 2, so nothing moves without both humans. The agent has no Vote permission, and the Squads program itself rejects a vote from its key.
- **Drafting.** The agent builds a swap with Jupiter's build API, with the vault as the seller, and wraps it in `vaultTransactionCreate` plus `proposalCreate` with `isDraft: true`, sent as one transaction. A draft cannot be voted on.
- **Opening.** On a signer's go-ahead it calls `proposalActivate`. If the draft is more than 5 minutes old or the price has slipped below what the draft's swap accepts, it builds a fresh draft and opens that one.
- **Executing.** Once the proposal is approved it sends `vaultTransactionExecute` with the swap's address lookup tables and a compute-budget instruction, after simulating it.
- **Before anything is sent** the swap is simulated with the vault as payer, and the live quote is compared with the estimate made from Coingecko data. A quote more than 2% below the estimate stops the draft.

Code: [src/solana/squads-actions.ts](src/solana/squads-actions.ts). The multisig was created by [src/spike/squads.ts](src/spike/squads.ts).

| Account | Address |
|---|---|
| Multisig | `GLw26x2XpcMg7x8WHcYy6rop34JVGpzfvZxxrJBEZ8DA` |
| Vault (the treasury) | `Bqidbny5h6vmKU8yWsDygKrPkdzorAjYdBHmJRrxM6sJ` |
| Agent (Initiate + Execute) | `Fz9XYiUQzgi9YqgYDnurdi1NCCHv3nNMk6jK4if9G3KC` |
| Test token mint | `JDjEMAZy2c7UfaBqjfwAE9Lm1MSzNZpU96jvKqPVuMdb` |
| Test token pool (Raydium) | `HdWAbjy3E5PZiqFH2KsoWNU7hwkuSVH7ZF7oWVkT1g4B` |

## Safety design

The model decides and explains. Everything that could cost money is enforced in code, and holds whatever the model or a signer says ([src/agent/agent.ts](src/agent/agent.ts), tested in [src/agent/agent.test.ts](src/agent/agent.test.ts) with a scripted model).

- **No tool can vote, approve or transfer.** The agent's only write actions are drafting a swap into USDC, opening a draft, and executing an approved proposal.
- **No sale outside the limits:** at most 2% lost to price impact, and 0.02 SOL always left in the vault for fees.
- **No sale that leaves the policy broken,** unless a signer asked for it in that conversation.
- **No proposal is opened for voting** except in reply to a signer.
- **Only listed signers are heard.** Signers are recognised by Telegram user id from a list set in the deployment's settings. Anyone else is refused and told nothing about the treasury. Group chats are ignored.
- **The model does no arithmetic.** Sale sizes, proceeds and runway come from code ([src/agent/remedy.ts](src/agent/remedy.ts)).
- **A turn is capped at 8 steps,** and one turn runs at a time.

The agent runs on Claude Opus 5.5 through the Anthropic API.

## Reliability

- **Tests:** 75 automated tests cover the valuation, the policy check, sale sizing, the monitor's breach tracking, the agent's guards and the web pages. `npm test`.
- **A public decision log:** every check, lookup, draft, message and error is stored and shown at [/agent](https://bursar-production.up.railway.app/agent), and as JSON at `/api/monitor`. Errors are not removed.
- **It resumes.** Checks, breaches, conversations and proposals are kept in SQLite, so a restart continues the same case. If the model cannot be reached when a breach is confirmed, the signers get a plain alert and the agent retries every 5 minutes.

## Setup

Requires Node 22.13 or later (developed on Node 26).

```bash
npm ci
cp .env.example .env
git config core.hooksPath .githooks   # optional: blocks committing secrets
```

| Setting | Needed for |
|---|---|
| `COINGECKO_API_KEY` | Everything. Analyst plan or above, for the onchain wallet and pool endpoints. |
| `ANTHROPIC_API_KEY` | The agent. |
| `MONITOR_ADDRESS`, `MONITOR_POLICY_PATH` | The monitor: the treasury to watch and its policy file. |
| `TELEGRAM_BOT_TOKEN`, `TELEGRAM_SIGNERS` | The Telegram bot and the list of signers it listens to. |
| `SOLANA_RPC_URL`, `JUPITER_API_KEY`, `MULTISIG_ADDRESS`, `AGENT_ACTIONS=live` | Real proposals. Without `AGENT_ACTIONS=live` the agent runs as a dry run and sends nothing onchain. |
| `AGENT_KEYPAIR_PATH` or `AGENT_KEYPAIR` | The agent's key, as a file or as a host secret. |

[.env.example](.env.example) lists every setting with a comment.

To run your own agent: create its key with `npm run agent:keygen`, add it to your Squads multisig as a member with Initiate and Execute permissions only, write a policy file, set the values above, and start it with `npm start`.

## Project layout

```
src/coingecko/   API client with evidence capture; wallet and pool lookups
src/valuation/   paper value and exit value
src/policy/      the policy file and the rule checks
src/monitor/     scheduled checks, breach tracking, SQLite store
src/agent/       sale sizing, the agent and its guards
src/solana/      Squads proposals and Jupiter swaps
src/telegram/    the bot and the signer list
src/server/      the report site, the agent page and the JSON API
src/cli/         the report command
src/spike/       one-off scripts: multisig creation, test token, dry run
policies/        example policies
```

## Limits and disclosures

- **The test token.** The demo vault holds 200,000,000 `DONOTBUY`, a token we created, named "TEST-DO-NOT-BUY (Bursar demo)". It has no value and is not for sale. Its pool was seeded with 0.1 SOL so that the vault holds a position that looks large on paper and cannot be sold. Its mint authority was given up at creation. We do not trade it. Trading bots bought and sold small amounts within minutes of the pool opening; none of that volume is ours. The liquidity will be removed after the hackathon's results.
- **One kind of fix so far.** The agent proposes sales into USDC to restore the stablecoin rule. For other rules it reports the breach and asks the signers.
- **Onchain liquidity only.** Exit value ignores centralised exchanges, so a token that trades there may be easier to sell than shown.
- **Estimates.** Exit value, haircut, price impact and runway are Bursar's estimates, not Coingecko data. Swap fees are not modelled.
- **One treasury per deployment.**
- This is a hackathon project. Nothing it produces is financial advice.

Powered by [Coingecko API](https://www.coingecko.com/en/api/). On-chain data provided by [GeckoTerminal](https://www.geckoterminal.com).

MIT licence.
