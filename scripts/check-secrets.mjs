#!/usr/bin/env node
// Blocks a commit if staged files look like they contain secrets.
// Run automatically by .githooks/pre-commit, or by hand: npm run check:secrets
// Pass --all to scan every tracked file instead of only staged ones.
import { execFileSync } from "node:child_process";
import { readFileSync, existsSync } from "node:fs";

const all = process.argv.includes("--all");
const git = (...args) => execFileSync("git", args, { encoding: "utf8" });
const files = (all ? git("ls-files") : git("diff", "--cached", "--name-only", "--diff-filter=ACMR"))
  .split("\n")
  .map((f) => f.trim())
  .filter(Boolean);

const forbiddenNames = [
  /(^|\/)\.env(\.(?!example$)[^/]*)?$/,
  /keypair.*\.json$/i,
  /(^|\/)keys\//,
  /(^|\/)id\.json$/,
];

const patterns = [
  ["API key in a URL", /api-key=[0-9a-f]{8}-[0-9a-f]{4}-/i],
  ["Coingecko key", /\bCG-[A-Za-z0-9]{20,}\b/],
  ["Anthropic key", /\bsk-ant-[A-Za-z0-9_-]{20,}/],
  ["Telegram bot token", /\b\d{8,10}:[A-Za-z0-9_-]{35}\b/],
  ["Solana secret key array", /\[\s*(\d{1,3}\s*,\s*){63}\d{1,3}\s*\]/],
  ["private key block", /-----BEGIN [A-Z ]*PRIVATE KEY-----/],
];

const problems = [];
for (const file of files) {
  if (forbiddenNames.some((re) => re.test(file))) {
    problems.push(`${file}: this file must never be committed`);
    continue;
  }
  if (!existsSync(file)) continue;
  let text;
  try {
    text = readFileSync(file, "utf8");
  } catch {
    continue;
  }
  for (const [label, re] of patterns) {
    if (re.test(text)) problems.push(`${file}: looks like it contains a ${label}`);
  }
}

if (problems.length) {
  console.error("Secret check failed:\n  " + problems.join("\n  "));
  process.exit(1);
}
console.log(`Secret check passed (${files.length} file${files.length === 1 ? "" : "s"}).`);
