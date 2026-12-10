// A treasury policy: the rules a team writes for its own treasury.
// Stored as a small YAML file. Bursar checks the treasury against it; it never invents the rules.
import { readFileSync } from "node:fs";
import { parse } from "yaml";

export interface Policy {
  name: string;
  /** What the team spends each month, in USD. Declared by the team. */
  monthlyBurnUsd: number;
  /** Days over which holdings may be sold when estimating exit value. */
  horizonDays: number;
  rules: {
    /** Minimum months of runway, counted at exit value. */
    minRunwayMonths?: number;
    /** Minimum months of spending held in stablecoins. */
    minStablecoinRunwayMonths?: number;
    /** Largest share of the treasury's paper value one non-stablecoin asset may be (0 to 1). */
    maxSingleAssetShare?: number;
    /** Largest share of the paper value that may be unsellable (0 to 1). */
    maxUnsellableShare?: number;
    /** How far a stablecoin may drift from $1 (0.005 means half a percent). */
    stablecoinPegBand?: number;
  };
}

const number = (value: unknown, name: string, { min = 0, max = Infinity } = {}): number => {
  if (typeof value !== "number" || !Number.isFinite(value) || value < min || value > max) {
    throw new Error(`Policy: "${name}" must be a number between ${min} and ${max}.`);
  }
  return value;
};

const optional = (value: unknown, name: string, range?: { min?: number; max?: number }): number | undefined =>
  value === undefined || value === null ? undefined : number(value, name, range);

/** Validates a parsed policy object. Throws a readable error on the first problem. */
export function toPolicy(raw: unknown): Policy {
  if (!raw || typeof raw !== "object") throw new Error("Policy: the file is empty or not an object.");
  const doc = raw as Record<string, unknown>;
  const rules = (doc.rules ?? {}) as Record<string, unknown>;
  if (typeof rules !== "object") throw new Error('Policy: "rules" must be a list of settings.');

  const known = new Set(["min_runway_months", "min_stablecoin_runway_months", "max_single_asset_share", "max_unsellable_share", "stablecoin_peg_band"]);
  for (const key of Object.keys(rules)) {
    if (!known.has(key)) throw new Error(`Policy: unknown rule "${key}".`);
  }

  return {
    name: typeof doc.name === "string" && doc.name ? doc.name : "Unnamed policy",
    monthlyBurnUsd: number(doc.monthly_burn_usd, "monthly_burn_usd"),
    horizonDays: number(doc.horizon_days ?? 30, "horizon_days", { min: 1, max: 365 }),
    rules: {
      minRunwayMonths: optional(rules.min_runway_months, "min_runway_months"),
      minStablecoinRunwayMonths: optional(rules.min_stablecoin_runway_months, "min_stablecoin_runway_months"),
      maxSingleAssetShare: optional(rules.max_single_asset_share, "max_single_asset_share", { max: 1 }),
      maxUnsellableShare: optional(rules.max_unsellable_share, "max_unsellable_share", { max: 1 }),
      stablecoinPegBand: optional(rules.stablecoin_peg_band, "stablecoin_peg_band", { max: 1 }),
    },
  };
}

export function parsePolicy(yamlText: string): Policy {
  return toPolicy(parse(yamlText));
}

export function loadPolicy(path: string): Policy {
  return parsePolicy(readFileSync(path, "utf8"));
}
