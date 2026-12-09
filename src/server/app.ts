// The public web app: a home page, a report page for any address, and a JSON API.
import { Hono } from "hono";
import { CoingeckoError } from "../coingecko/client.js";
import { renderHome, renderMessage, renderReport, type Preset } from "./render.js";
import { BusyError, InvalidAddressError, isSolanaAddress, RateLimiter, type ReportService } from "./report-service.js";

export interface AppOptions {
  reports: ReportService;
  presets?: Preset[];
  /** New (uncached) reports allowed per visitor in each window. */
  rateLimit?: { limit: number; windowMs: number };
  startedAt?: Date;
}

export function createApp(options: AppOptions): Hono {
  const app = new Hono();
  const presets = options.presets ?? [];
  const limiter = new RateLimiter(options.rateLimit?.limit ?? 8, options.rateLimit?.windowMs ?? 10 * 60_000);
  const startedAt = options.startedAt ?? new Date();

  const visitor = (headers: Headers): string =>
    headers.get("x-forwarded-for")?.split(",")[0]?.trim() || headers.get("x-real-ip") || "local";

  app.get("/health", (c) => c.json({ ok: true, startedAt: startedAt.toISOString() }));

  app.get("/", (c) => c.html(renderHome({ presets })));

  // The form posts here; redirect to a shareable URL.
  app.get("/report", (c) => {
    const address = (c.req.query("address") ?? "").trim();
    if (!isSolanaAddress(address)) {
      return c.html(renderHome({ presets, error: "That does not look like a Solana address. Paste the full address.", address }), 400);
    }
    return c.redirect(`/report/${address}`);
  });

  async function load(address: string, headers: Headers) {
    if (!isSolanaAddress(address)) throw new InvalidAddressError("That is not a Solana address.");
    const cached = options.reports.isCached(address);
    if (!cached && !limiter.allow(visitor(headers))) {
      throw new BusyError("You have asked for several new reports in a short time. Please wait a few minutes.");
    }
    return { report: await options.reports.get(address), cached };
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
      const { report, cached } = await load(c.req.param("address"), c.req.raw.headers);
      return c.html(renderReport(report, cached));
    } catch (error) {
      const { status, message } = describe(error);
      return c.html(renderMessage("Could not value this address", message), status);
    }
  });

  app.get("/api/report/:address", async (c) => {
    try {
      const { report, cached } = await load(c.req.param("address"), c.req.raw.headers);
      return c.json({
        cached,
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
