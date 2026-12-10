// The Telegram side of Bursar: tells signers about breaches and answers them.
// Only people on the signer list get anything but a refusal.
import type { MonitorEvent } from "../monitor/monitor.js";
import type { Report } from "../server/report-service.js";
import type { IncomingMessage, TelegramClient } from "./client.js";
import { eventText, HELP, NOT_A_SIGNER, statusText } from "./messages.js";
import { findSigner, type Signer } from "./signers.js";

export interface BotOptions {
  telegram: TelegramClient;
  signers: Signer[];
  /** The monitor's latest report, or null before the first check. */
  latestReport: () => Report | null;
  /** Public address of the report page for the monitored treasury. */
  reportUrl?: string;
  log?: (entry: { kind: string; message: string; data?: unknown }) => void;
}

export class Bot {
  private stopped = false;

  constructor(private readonly options: BotOptions) {}

  /** Tells every signer about a monitor event. One failed delivery does not block the others. */
  async announce(event: MonitorEvent): Promise<void> {
    const text = eventText(event, this.options.reportUrl);
    // Two signer roles can belong to one person; message each chat once.
    for (const chatId of new Set(this.options.signers.map((s) => s.telegramId))) {
      try {
        await this.options.telegram.sendMessage(chatId, text);
        this.options.log?.({ kind: "alert-sent", message: `Told a signer: ${event.type} ${event.breach.key}.` });
      } catch (error) {
        this.options.log?.({ kind: "error", message: `Could not deliver an alert: ${String(error)}` });
      }
    }
  }

  /** Answers one message. Returns the reply, which is also sent. */
  async handle(message: IncomingMessage): Promise<string | null> {
    // Group chats are ignored: instructions are taken one to one, from a known person.
    if (!message.isPrivateChat) return null;
    const signer = findSigner(this.options.signers, message.fromId);
    let reply: string;
    if (!signer) {
      reply = NOT_A_SIGNER;
      this.options.log?.({ kind: "refused", message: "A message from someone who is not a signer was refused." });
    } else if (/^\/status\b/i.test(message.text.trim())) {
      const report = this.options.latestReport();
      reply = report ? statusText(report, this.options.reportUrl) : "The first check has not finished yet. Try again in a minute.";
    } else {
      reply = HELP;
    }
    await this.options.telegram.sendMessage(message.chatId, reply);
    return reply;
  }

  /** Listens until stopped. Errors are retried after a pause; the loop never throws. */
  async listen(): Promise<void> {
    while (!this.stopped) {
      try {
        for (const message of await this.options.telegram.nextMessages()) {
          try {
            await this.handle(message);
          } catch (error) {
            console.warn(`telegram: could not answer a message: ${String(error)}`);
          }
        }
      } catch (error) {
        console.warn(`telegram: ${String(error)}; retrying in 5 seconds`);
        await new Promise((resolve) => setTimeout(resolve, 5000));
      }
    }
  }

  stop(): void {
    this.stopped = true;
  }
}
