// The Telegram side of Bursar: tells signers about breaches and answers them.
// Only people on the signer list get anything but a refusal.
import type { Agent } from "../agent/agent.js";
import type { MonitorEvent } from "../monitor/monitor.js";
import type { Report } from "../server/report-service.js";
import type { IncomingMessage, TelegramClient } from "./client.js";
import { ATTRIBUTION, eventText, HELP, NOT_A_SIGNER, statusText } from "./messages.js";
import { findSigner, type Signer } from "./signers.js";

export interface BotOptions {
  telegram: TelegramClient;
  signers: Signer[];
  /** The monitor's latest report, or null before the first check. */
  latestReport: () => Report | null;
  /** Public address of the report page for the monitored treasury. */
  reportUrl?: string;
  /** With an agent, breaches are worked on in conversation; without one, the bot only reports them. */
  agent?: Agent;
  /** The confirmed breach currently open, if any. Used to retry when the agent could not answer. */
  pendingBreach?: () => { key: string; summary: string } | null;
  log?: (entry: { kind: string; message: string; data?: unknown }) => void;
}

export class Bot {
  private stopped = false;

  constructor(private readonly options: BotOptions) {}

  /** Tells every signer about a monitor event. One failed delivery does not block the others. */
  async announce(event: MonitorEvent): Promise<void> {
    let text = eventText(event, this.options.reportUrl);
    const { agent } = this.options;
    if (agent && event.type === "breach-resolved") agent.closeCase();
    if (agent && event.type === "breach-confirmed") {
      try {
        const link = this.options.reportUrl ? `\n\nFull report with sources: ${this.options.reportUrl}` : "";
        text = `${await agent.onBreach(event.breach.key, event.result.summary)}${link}\n\n${ATTRIBUTION}`;
      } catch (error) {
        // The signers still hear about the breach if the model cannot be reached.
        this.options.log?.({ kind: "error", message: `The agent could not respond to the breach: ${String(error)}` });
      }
    }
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
      let answer: string | null = null;
      try {
        answer = (await this.options.agent?.onSignerMessage(signer.label, message.text)) ?? null;
      } catch {
        answer = "I could not work on that just now. Nothing has been changed. Please try again in a minute.";
      }
      reply = answer ?? HELP;
      // Other signers see what was asked and what Bursar answered.
      if (answer) {
        for (const chatId of new Set(this.options.signers.map((s) => s.telegramId))) {
          if (chatId === message.chatId) continue;
          await this.options.telegram
            .sendMessage(chatId, `${signer.label} wrote: ${message.text.slice(0, 500)}\n\nBursar replied:\n${answer}`)
            .catch(() => undefined);
        }
      }
    }
    await this.options.telegram.sendMessage(message.chatId, reply);
    return reply;
  }

  private async tellSigners(text: string): Promise<void> {
    for (const chatId of new Set(this.options.signers.map((s) => s.telegramId))) {
      await this.options.telegram.sendMessage(chatId, text).catch((error) => {
        this.options.log?.({ kind: "error", message: `Could not deliver a message: ${String(error)}` });
      });
    }
  }

  private lastRetryAt = 0;

  /**
   * If a confirmed breach never got the agent's answer (the model could not be reached),
   * try again, at most once every five minutes.
   */
  async retryUnanswered(now = Date.now()): Promise<string | null> {
    const { agent, pendingBreach } = this.options;
    const breach = pendingBreach?.();
    if (!agent || !breach) return null;
    if (agent.hasOpenCase() && !agent.hasUnansweredCase()) return null;
    if (now - this.lastRetryAt < 5 * 60_000) return null;
    this.lastRetryAt = now;
    try {
      const link = this.options.reportUrl ? `\n\nFull report with sources: ${this.options.reportUrl}` : "";
      const text = `${await agent.onBreach(breach.key, breach.summary)}${link}\n\n${ATTRIBUTION}`;
      await this.tellSigners(text);
      return text;
    } catch (error) {
      this.options.log?.({ kind: "error", message: `The agent still could not respond to the breach: ${String(error).slice(0, 200)}` });
      return null;
    }
  }

  /** Checks an open proposal: when the signers have approved it, the agent executes it and says so. */
  async followOnce(): Promise<string | null> {
    await this.retryUnanswered();
    const news = (await this.options.agent?.followProposal()) ?? null;
    if (news) await this.tellSigners(news);
    return news;
  }

  followProposals(intervalMs: number): void {
    const timer = setInterval(() => {
      this.followOnce().catch((error) => console.warn(`follow: ${String(error)}`));
    }, intervalMs);
    timer.unref?.();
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
