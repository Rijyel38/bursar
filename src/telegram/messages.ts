// The words Bursar sends. Plain text, numbers from the report, nothing invented here.
import type { MonitorEvent } from "../monitor/monitor.js";
import type { Report } from "../server/report-service.js";

const usd = (n: number) => `$${n.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
const months = (n: number) => (Number.isFinite(n) ? `${n.toFixed(1)} months` : "unlimited");
const short = (address: string) => `${address.slice(0, 4)}…${address.slice(-4)}`;

export const ATTRIBUTION = "Powered by Coingecko API. Exit value is a Bursar estimate, not a Coingecko figure.";

export function statusText(report: Report, reportUrl?: string): string {
  const { valuation, check } = report;
  const failed = check.results.filter((r) => !r.passed);
  return [
    `Treasury ${short(valuation.address)}: ${check.passed ? "within policy" : "outside policy"}.`,
    "",
    `On paper: ${usd(valuation.paperUsd)} (runway ${months(check.paperRunwayMonths)})`,
    `Sellable: ${usd(valuation.exitUsd)} (runway ${months(check.exitRunwayMonths)})`,
    `Stablecoins: ${usd(valuation.stablecoinUsd)}`,
    ...(failed.length ? ["", ...failed.map((r) => `• ${r.summary}`)] : []),
    ...(reportUrl ? ["", `Full report with sources: ${reportUrl}`] : []),
    "",
    ATTRIBUTION,
  ].join("\n");
}

export function eventText(event: MonitorEvent, reportUrl?: string): string {
  const { valuation, check } = event.report;
  if (event.type === "breach-resolved") {
    return [`Back within policy: ${event.breach.summary}`, "", `Checked twice in a row. Treasury ${short(valuation.address)}.`].join("\n");
  }
  return [
    `Policy breach in treasury ${short(valuation.address)}`,
    "",
    event.result.summary,
    "",
    `On paper: ${usd(valuation.paperUsd)} (runway ${months(check.paperRunwayMonths)})`,
    `Sellable: ${usd(valuation.exitUsd)} (runway ${months(check.exitRunwayMonths)})`,
    `Stablecoins: ${usd(valuation.stablecoinUsd)}`,
    "",
    "Seen on two checks in a row. Nothing has been proposed or signed.",
    ...(reportUrl ? [`Full report with sources: ${reportUrl}`] : []),
    "",
    ATTRIBUTION,
  ].join("\n");
}

export const NOT_A_SIGNER = "I only take instructions from this treasury's signers. You can still read any treasury's report on the website.";
export const HELP = "The treasury has no open policy breach to discuss. Send /status for its current position. I will message you here if it goes outside its policy.";
