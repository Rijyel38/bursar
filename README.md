# Bursar

**The treasury agent for Solana multisigs.** Bursar watches a team's Squads treasury, counts only what the holdings could really be sold for, and when the treasury breaks the team's own policy it works out what to sell, drafts the proposal, and revises it when a signer pushes back.

> **Status: work in progress.** This project is being built for the [Long Tail hackathon](https://superteam.fun/earn/hackathon/long-tail) (AI Agents track). Everything here was started on 9 December 2026, and the features below are not finished yet.

## What it will do

1. **Value a treasury two ways:** its paper value, and its exit value, meaning what the holdings could actually be sold for given the liquidity in their pools.
2. **Check a written policy** every few minutes, for example a minimum number of months of runway.
3. **Work out a remedy** when the policy breaks, and draft it as a real Squads proposal.
4. **Negotiate** with the signers in Telegram, and activate only what they agree to.

The agent's key can propose, and execute what humans approved. It is never given the right to vote.

## Setup

Requires Node 22 or later.

```bash
npm install
cp .env.example .env    # then fill in your own keys
npm run check:env       # shows which keys are set (masked) and tests the Solana connection
npm test
```

Never commit `.env` or key files. A pre-commit check blocks common secrets. Enable it once with:

```bash
git config core.hooksPath .githooks
```

## How Coingecko API is used

To be written as the features land.

## How Solana is used

To be written as the features land.

## Disclaimer

Bursar is a hackathon project. Nothing it produces is financial advice.

Market data: Powered by [Coingecko API](https://www.coingecko.com/en/api/).
