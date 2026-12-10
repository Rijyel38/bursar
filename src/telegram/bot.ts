// The Telegram side of Bursar: tells signers about breaches and answers them.
// Only people on the signer list get anything but a refusal.
import { TurnFailedError, type Agent } from "../agent/agent.js";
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
  /** Values the treasury now. Used to answer /status before the monitor's first check. */
  freshReport?: () => Promise<Report>;
  /** Public address of the report page for the monitored treasury. */
  reportUrl?: string;
  /** With an agent, breaches are worked on in conversation; without one, the bot only reports them. */
  agent?: Agent;
  /** The confirmed breach currently open, if any. Used to retry when the agent could not answer. */
  pendingBreach?: () => { key: string; summary: string } | null;
  log?: (entry: { kind: string; message: string; data?: unknown }) => void;
}

/** Every message that carries figures names where they came from. */
const withAttribution = (text: string) => (text.includes(ATTRIBUTION) ? text : `${text}\n\n${ATTRIBUTION}`);

export class Bot {
  private stopped = false;
  private lastRetryAt = 0;

  constructor(private readonly options: BotOptions) {}

  private signerChats(): number[] {
    // Two signer roles can belong to one person; message each chat once.
    return [...new Set(this.options.signers.map((s) => s.telegramId))];
  }

  private async tellSigners(text: string, logAs?: string): Promise<void> {
    for (const chatId of this.signerChats()) {
      try {
        await this.options.telegram.sendMessage(chatId, text);
        if (logAs) this.options.log?.({ kind: "alert-sent", message: logAs });
      } catch (error) {
        // One signer who cannot be reached must not stop the others hearing.
        this.options.log?.({ kind: "error", message: `Could not deliver a message: ${String(error)}` });
      }
    }
  }

  private agentBreachText(answer: string): string {
    const link = this.options.reportUrl ? `\n\nFull report with sources: ${this.options.reportUrl}` : "";
    return withAttribution(`${answer}${link}`);
  }

  /** Tells every signer about a monitor event. */
  async announce(event: MonitorEvent): Promise<void> {
    let text = eventText(event, this.options.reportUrl);
    const { agent } = this.options;
    if (agent && event.type === "breach-resolved") {
      // If a proposal was still open, the signers need to know it is no longer wanted.
      const leftOpen = agent.closeCase();
      if (leftOpen) text = `${text}\n\n${leftOpen}`;
    }
    if (agent && event.type === "breach-confirmed") {
      try {
        text = this.agentBreachText(await agent.onBreach(event.breach.key, event.result.summary));
      } catch (error) {
        // The signers still hear about the breach if the model cannot be reached.
        this.options.log?.({ kind: "error", message: `The agent could not respond to the breach: ${String(error).slice(0, 300)}` });
      }
    }
    await this.tellSigners(text, `Told a signer: ${event.type} ${event.breach.key}.`);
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
      const report = this.options.latestReport() ?? (await this.options.freshReport?.().catch(() => null)) ?? null;
      reply = report ? statusText(report, this.options.reportUrl) : "I could not value the treasury just now. Please try again in a minute.";
    } else {
      let answer: string | null = null;
      try {
        answer = (await this.options.agent?.onSignerMessage(signer.label, message.text, message.sentAt)) ?? null;
      } catch (error) {
        // Say what the failed turn had already done. "Nothing changed" would be a guess otherwise.
        const done = error instanceof TurnFailedError && error.changes.length ? `Before it failed, I had ${error.changes.join(" and ")}.` : "";
        answer =
          error instanceof TurnFailedError
            ? `I could not finish working on that. ${done || "Nothing was changed."} Please send your message again in a minute.`
            : "I could not work on that just now. Send /status to see where things stand, then try again.";
      }
      reply = answer ? withAttribution(answer) : HELP;
      // Other signers see what was asked and what Bursar answered.
      if (answer) {
        for (const chatId of this.signerChats()) {
          if (chatId === message.chatId) continue;
          await this.options.telegram
            .sendMessage(chatId, withAttribution(`${signer.label} wrote: ${message.text.slice(0, 500)}\n\nBursar replied:\n${answer}`))
            .catch(() => undefined);
        }
      }
    }
    await this.options.telegram.sendMessage(message.chatId, reply);
    return reply;
  }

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
      const text = this.agentBreachText(await agent.onBreach(breach.key, breach.summary));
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
    if (news) await this.tellSigners(withAttribution(news));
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
