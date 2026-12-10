// The public web app: a home page, a report page for any address, and a JSON API.
import { Hono } from "hono";
import { CoingeckoError } from "../coingecko/client.js";
import { TEST_TOKEN, TEST_TOKEN_DISCLOSURE } from "../demo.js";
import { checkPolicy } from "../policy/check.js";
import type { Policy } from "../policy/policy.js";
import { renderHome, renderMessage, renderReport, type HomeAgent, type Preset } from "./render.js";
import { latestCaseLine, renderAgentPage, verdictOf, type AgentPageData } from "./render-agent.js";
import { BusyError, InvalidAddressError, isSolanaAddress, RateLimiter, type ReportService } from "./report-service.js";

export { TEST_TOKEN } from "../demo.js";

const TEST_TOKEN_SVG =
  '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 256 256"><rect width="256" height="256" rx="48" fill="#b3261e"/>' +
  '<text x="128" y="112" font-family="Arial,Helvetica,sans-serif" font-size="56" font-weight="700" fill="#fff" text-anchor="middle">TEST</text>' +
  '<text x="128" y="168" font-family="Arial,Helvetica,sans-serif" font-size="30" font-weight="700" fill="#fff" text-anchor="middle">DO NOT BUY</text></svg>';

export interface AppOptions {
  reports: ReportService;
  presets?: Preset[];
  /** New (uncached) reports allowed per visitor in each window. */
  rateLimit?: { limit: number; windowMs: number };
  startedAt?: Date;
  /** State of the treasury monitor, when one is running. */
  monitorStatus?: () => unknown;
  /** Treasuries that have their own written policy, by address. Their reports are checked against it. */
  ownPolicies?: Record<string, Policy>;
}

/** The largest monthly spending a visitor may enter on the report page. */
const MAX_BURN_USD = 1_000_000_000;

export function createApp(options: AppOptions): Hono {
  const app = new Hono();
  const presets = options.presets ?? [];
  const limiter = new RateLimiter(options.rateLimit?.limit ?? 8, options.rateLimit?.windowMs ?? 10 * 60_000);
  const startedAt = options.startedAt ?? new Date();

  // The host's proxy sets X-Real-IP itself. X-Forwarded-For can carry values the visitor
  // sent, so it is only a fallback.
  const visitor = (headers: Headers): string =>
    headers.get("x-real-ip")?.trim() || headers.get("x-forwarded-for")?.split(",").at(-1)?.trim() || "local";

  app.get("/health", (c) => c.json({ ok: true, startedAt: startedAt.toISOString() }));

  // What the home page says about the running agent, if there is one.
  const homeAgent = (): HomeAgent | undefined => {
    if (!options.monitorStatus) return undefined;
    const status = options.monitorStatus() as AgentPageData;
    return { address: status.address, intervalMinutes: status.intervalMinutes, verdict: verdictOf(status), latestCaseHtml: latestCaseLine(status) };
  };

  app.get("/", (c) => c.html(renderHome({ presets, agent: homeAgent() })));

  // What the monitor has seen lately: checks, breaches and its decision log.
  app.get("/agent", (c) =>
    options.monitorStatus
      ? c.html(renderAgentPage(options.monitorStatus() as AgentPageData))
      : c.html(renderMessage("No agent here", "This deployment only serves reports."), 404),
  );

  app.get("/api/monitor", (c) =>
    options.monitorStatus ? c.json(options.monitorStatus()) : c.json({ error: "No monitor is running on this deployment." }, 404),
  );

  // Metadata for the disclosed test token used in the demo treasury. Wallets and
  // explorers read this file, so the warning travels with the token.
  app.get("/test-token.json", (c) => {
    // Behind the host's proxy the request arrives as http; the public address is https.
    const proto = c.req.header("x-forwarded-proto") ?? new URL(c.req.url).protocol.replace(":", "");
    const origin = `${proto}://${c.req.header("host") ?? new URL(c.req.url).host}`;
    return c.json({
      name: TEST_TOKEN.name,
      symbol: TEST_TOKEN.symbol,
      description: TEST_TOKEN.description,
      image: `${origin}/test-token.svg`,
      external_url: `${origin}/`,
    });
  });

  app.get("/test-token.svg", (c) =>
    c.body(TEST_TOKEN_SVG, 200, { "content-type": "image/svg+xml", "cache-control": "public, max-age=86400" }),
  );

  // The form posts here; redirect to a shareable URL.
  app.get("/report", (c) => {
    const address = (c.req.query("address") ?? "").trim();
    if (!isSolanaAddress(address)) {
      return c.html(renderHome({ presets, agent: homeAgent(), error: "That does not look like a Solana address. Paste the full address.", address }), 400);
    }
    return c.redirect(`/report/${address}`);
  });

  async function load(address: string, headers: Headers, burn?: string) {
    if (!isSolanaAddress(address)) throw new InvalidAddressError("That is not a Solana address.");
    const cached = options.reports.isCached(address);
    if (!cached && !limiter.allow(visitor(headers))) {
      throw new BusyError("You have asked for several new reports in a short time. Please wait a few minutes.");
    }
    const report = await options.reports.get(address);

    // The valuation does not depend on the policy, so the check is applied here. A treasury
    // with its own policy is checked against that; any other address against the example,
    // with the visitor's own monthly spending if they gave one.
    const own = options.ownPolicies?.[address];
    const asked = Number(burn);
    const burnUsd = burn !== undefined && burn !== "" && Number.isFinite(asked) && asked > 0 && asked <= MAX_BURN_USD ? asked : null;
    const policy = own ?? (burnUsd === null ? report.policy : { ...report.policy, monthlyBurnUsd: burnUsd });
    return {
      report: { ...report, policy, check: checkPolicy(report.valuation, policy) },
      cached,
      ownPolicy: !!own,
      holdsTestToken: report.valuation.holdings.some((h) => h.holding.mint === TEST_TOKEN.mint),
    };
  }

  function describe(error: unknown): { status: 400 | 429 | 502 | 500; message: string } {
    if (error instanceof InvalidAddressError) return { status: 400, message: error.message };
    if (error instanceof BusyError) return { status: 429, message: error.message };
    if (error instanceof CoingeckoError) {
      return { status: 502, message: `The data provider returned an error (${error.status}). Please try again shortly.` };
    }
    console.error("report failed:", error);
    return { status: 500, message: "Something went wrong while valuing this address." };
  }

  app.get("/report/:address", async (c) => {
    try {
      const loaded = await load(c.req.param("address"), c.req.raw.headers, c.req.query("burn"));
      return c.html(renderReport(loaded.report, loaded.cached, { ownPolicy: loaded.ownPolicy, holdsTestToken: loaded.holdsTestToken }));
    } catch (error) {
      const { status, message } = describe(error);
      return c.html(renderMessage("Could not value this address", message), status);
    }
  });

  app.get("/api/report/:address", async (c) => {
    try {
      const { report, cached, holdsTestToken } = await load(c.req.param("address"), c.req.raw.headers, c.req.query("burn"));
      return c.json({
        cached,
        ...(holdsTestToken ? { disclosure: TEST_TOKEN_DISCLOSURE } : {}),
        attribution: "Powered by Coingecko API (https://www.coingecko.com/en/api/). Exit value and policy results are Bursar estimates.",
        ...report,
      });
    } catch (error) {
      const { status, message } = describe(error);
      return c.json({ error: message }, status);
    }
  });

  app.notFound((c) => c.html(renderMessage("Page not found", "There is nothing at this address."), 404));

  return app;
}
