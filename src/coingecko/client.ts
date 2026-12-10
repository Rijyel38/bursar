// Thin Coingecko Pro API client.
//
// Every call is recorded as a piece of evidence (an id, the endpoint path and the time),
// so any number Bursar shows can be traced back to the call it came from.
//
// The client can also record responses to disk and replay them later. Replay is what
// lets the scenario table and the no-keys demo run without touching the network.
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";

const BASE_URL = "https://pro-api.coingecko.com/api/v3";

export type QueryParams = Record<string, string | number | boolean | undefined>;

export interface Evidence {
  /** Short id such as "c4", cited next to the numbers that came from this call. */
  id: string;
  /** Endpoint path with its query string. Never contains the API key. */
  path: string;
  status: number;
  fetchedAt: string;
  /** True when the response was read from a recording instead of the network. */
  replayed: boolean;
}

export interface CallResult<T> {
  id: string;
  data: T;
}

export type ClientMode = "live" | "record" | "replay";

export interface ClientOptions {
  apiKey?: string;
  mode?: ClientMode;
  /** Folder for recordings. Required for "record" and "replay". */
  recordingDir?: string;
  /** Minimum gap between network calls, in milliseconds. */
  minIntervalMs?: number;
  fetchImpl?: typeof fetch;
}

export class CoingeckoError extends Error {
  constructor(
    readonly status: number,
    readonly path: string,
    message: string,
  ) {
    super(message);
  }
}

interface Recording {
  path: string;
  status: number;
  recordedAt: string;
  body: unknown;
}

export function buildPath(path: string, params: QueryParams = {}): string {
  const entries = Object.entries(params)
    .filter(([, value]) => value !== undefined && value !== "")
    .sort(([a], [b]) => a.localeCompare(b));
  if (!entries.length) return path;
  const query = entries.map(([k, v]) => `${encodeURIComponent(k)}=${encodeURIComponent(String(v))}`).join("&");
  return `${path}?${query}`;
}

export class CoingeckoClient {
  readonly evidence: Evidence[] = [];
  private readonly mode: ClientMode;
  private readonly apiKey: string | undefined;
  private readonly recordingDir: string | undefined;
  private readonly minIntervalMs: number;
  private readonly fetchImpl: typeof fetch;
  private lastCallAt = 0;
  private counter = 0;

  constructor(options: ClientOptions = {}) {
    this.mode = options.mode ?? "live";
    this.apiKey = options.apiKey;
    this.recordingDir = options.recordingDir;
    this.minIntervalMs = options.minIntervalMs ?? 150;
    this.fetchImpl = options.fetchImpl ?? fetch;
    if (this.mode !== "live" && !this.recordingDir) throw new Error(`recordingDir is required in ${this.mode} mode`);
    if (this.mode !== "replay" && !this.apiKey) throw new Error("A Coingecko API key is required unless replaying");
  }

  async get<T>(path: string, params: QueryParams = {}): Promise<CallResult<T>> {
    const fullPath = buildPath(path, params);
    const id = `c${++this.counter}`;

    if (this.mode === "replay") {
      const recording = this.readRecording(fullPath);
      this.evidence.push({ id, path: fullPath, status: recording.status, fetchedAt: recording.recordedAt, replayed: true });
      if (recording.status >= 400) throw new CoingeckoError(recording.status, fullPath, `Coingecko ${recording.status} for ${fullPath}`);
      return { id, data: recording.body as T };
    }

    const { status, body } = await this.fetchWithRetry(fullPath);
    const fetchedAt = new Date().toISOString();
    this.evidence.push({ id, path: fullPath, status, fetchedAt, replayed: false });
    if (this.mode === "record") this.writeRecording({ path: fullPath, status, recordedAt: fetchedAt, body });
    // Status 0 means the call never got an answer (timeouts or dropped connections on every attempt).
    if (status >= 400 || status === 0) throw new CoingeckoError(status, fullPath, `Coingecko ${status || "no answer"} for ${fullPath}`);
    return { id, data: body as T };
  }

  private async fetchWithRetry(fullPath: string): Promise<{ status: number; body: unknown }> {
    let lastStatus = 0;
    for (let attempt = 0; attempt < 4; attempt++) {
      const wait = this.lastCallAt + this.minIntervalMs - Date.now();
      if (wait > 0) await new Promise((resolve) => setTimeout(resolve, wait));
      this.lastCallAt = Date.now();

      let response: Response;
      try {
        response = await this.fetchImpl(BASE_URL + fullPath, {
          headers: { accept: "application/json", "x-cg-pro-api-key": this.apiKey ?? "" },
          // A call that hangs must not hang a whole treasury check with it.
          signal: AbortSignal.timeout(20_000),
        });
      } catch {
        // A timeout or a dropped connection: try again, and report status 0 if it never works.
        lastStatus = 0;
        await new Promise((resolve) => setTimeout(resolve, 500 * 2 ** attempt));
        continue;
      }
      lastStatus = response.status;
      // Retry rate limits and server errors; anything else is final.
      if (response.status === 429 || response.status >= 500) {
        await new Promise((resolve) => setTimeout(resolve, 500 * 2 ** attempt));
        continue;
      }
      const text = await response.text();
      let body: unknown;
      try {
        body = JSON.parse(text);
      } catch {
        body = { raw: text.slice(0, 500) };
      }
      return { status: response.status, body };
    }
    return { status: lastStatus, body: { error: "gave up after retries" } };
  }

  private recordingFile(fullPath: string): string {
    const hash = createHash("sha256").update(fullPath).digest("hex").slice(0, 16);
    return join(this.recordingDir as string, `${hash}.json`);
  }

  private readRecording(fullPath: string): Recording {
    const file = this.recordingFile(fullPath);
    if (!existsSync(file)) throw new Error(`No recording for ${fullPath}. Record it first.`);
    return JSON.parse(readFileSync(file, "utf8")) as Recording;
  }

  private writeRecording(recording: Recording): void {
    mkdirSync(this.recordingDir as string, { recursive: true });
    writeFileSync(this.recordingFile(recording.path), JSON.stringify(recording, null, 1));
  }
}
