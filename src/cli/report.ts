// Prints a treasury report for any Solana address: paper value against exit value.
//
//   npm run report -- <address> [--burn <usd per month>] [--horizon <days>]
import { CoingeckoClient } from "../coingecko/client.js";
import { loadConfig } from "../config.js";
import { DEFAULT_EXIT_OPTIONS } from "../valuation/exit.js";
import { runwayMonths, valueTreasury } from "../valuation/treasury.js";

const args = process.argv.slice(2);
const address = args.find((a) => !a.startsWith("--"));
const flag = (name: string): string | undefined => {
  const i = args.indexOf(`--${name}`);
  return i >= 0 ? args[i + 1] : undefined;
};
if (!address) {
  console.error("Usage: npm run report -- <address> [--burn <usd per month>] [--horizon <days>]");
  process.exit(1);
}

const usd = (n: number) =>
  n >= 1000 ? `$${Math.round(n).toLocaleString("en-US")}` : `$${n.toFixed(n >= 1 ? 2 : 4)}`;
const pct = (n: number) => `${(n * 100).toFixed(1)}%`;

const config = loadConfig();
if (!config.coingeckoApiKey) {
  console.error("COINGECKO_API_KEY is not set. Copy .env.example to .env and add your Coingecko API key (Analyst plan or above).");
  process.exit(1);
}
const client = new CoingeckoClient({ apiKey: config.coingeckoApiKey });
const horizonDays = Number(flag("horizon") ?? DEFAULT_EXIT_OPTIONS.horizonDays);
const valuation = await valueTreasury(client, address, { exit: { ...DEFAULT_EXIT_OPTIONS, horizonDays } });

console.log(`\nTreasury ${valuation.address}`);
console.log(`Valued at ${valuation.valuedAt}, selling over ${horizonDays} days\n`);
console.log(
  ["Asset".padEnd(12), "Paper".padStart(14), "Exit (est.)".padStart(14), "Haircut".padStart(9), "Onchain only".padStart(14), "Pools".padStart(7), " Sources"].join(""),
);
for (const row of valuation.holdings) {
  const note =
    row.kind === "stablecoin" ? "cash" : row.kind === "unpriced" ? "no price" : row.kind === "dust" ? "dust" : row.kind === "not-assessed" ? "n/a" : `${row.poolsCounted}/${row.poolsCounted + row.poolsIgnored}`;
  console.log(
    [
      row.holding.symbol.slice(0, 11).padEnd(12),
      usd(row.paperUsd).padStart(14),
      (row.kind === "not-assessed" ? "not assessed" : usd(row.exitUsd)).padStart(14),
      (row.kind === "not-assessed" || row.paperUsd <= 0 ? "-" : pct(1 - row.exitUsd / row.paperUsd)).padStart(9),
      (row.kind === "not-assessed" ? "" : usd(row.onchainExitUsd ?? row.exitUsd)).padStart(14),
      note.padStart(7),
      ` [${row.sources.join(",")}]${row.priceSource === "pool" ? " (priced from its pool)" : ""}`,
    ].join(""),
  );
}
console.log("".padEnd(70, "-"));
console.log(
  ["Total".padEnd(12), usd(valuation.paperUsd).padStart(14), usd(valuation.exitUsd).padStart(14),
    (valuation.paperUsd > 0 ? pct(1 - valuation.exitUsd / valuation.paperUsd) : "-").padStart(9),
    usd(valuation.onchainExitUsd ?? valuation.exitUsd).padStart(14)].join(""),
);

if (valuation.notAssessedUsd > 0) {
  console.log(`Not assessed (over the lookup limit, counted as zero at exit): ${usd(valuation.notAssessedUsd)}`);
}
console.log(
  "Exit value is the larger of what onchain pools would return and, for coins Coingecko lists, a share of their volume on all venues.\n" +
    '"Onchain only" counts the pools alone: what a multisig can sell without an exchange account.',
);

const burn = Number(flag("burn") ?? 0);
if (burn > 0) {
  console.log(`\nMonthly burn (declared): ${usd(burn)}`);
  console.log(`Runway on paper:        ${runwayMonths(valuation.paperUsd, burn).toFixed(1)} months`);
  console.log(`Runway at exit value:   ${runwayMonths(valuation.exitUsd, burn).toFixed(1)} months`);
}

console.log("\nSources (Coingecko API calls):");
for (const e of client.evidence) console.log(`  [${e.id}] ${e.path}  (${e.fetchedAt})`);
console.log('\n"Exit (est.)" and "Haircut" are Bursar estimates, not Coingecko fields. Not financial advice.');
console.log("Powered by Coingecko API (https://www.coingecko.com/en/api/). On-chain data provided by GeckoTerminal.\n");
