// A small Telegram Bot API client: send a message, and long-poll for new ones.
// Plain fetch, so there is no bot framework to audit.

export interface IncomingMessage {
  updateId: number;
  chatId: number;
  /** Telegram user id of the sender. Signers are recognised by this number, never by name. */
  fromId: number;
  fromName: string;
  isPrivateChat: boolean;
  text: string;
}

interface RawUpdate {
  update_id: number;
  message?: {
    from?: { id: number; is_bot: boolean; first_name?: string };
    chat: { id: number; type: string };
    text?: string;
  };
}

export class TelegramError extends Error {
  constructor(
    readonly status: number,
    description: string,
  ) {
    super(`Telegram ${status}: ${description}`);
  }
}

export class TelegramClient {
  private offset = 0;

  constructor(
    private readonly token: string,
    private readonly fetchImpl: typeof fetch = fetch,
  ) {}

  private async call<T>(method: string, body: Record<string, unknown>, timeoutMs = 15_000): Promise<T> {
    let response: Response;
    try {
      response = await this.fetchImpl(`https://api.telegram.org/bot${this.token}/${method}`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(body),
        signal: AbortSignal.timeout(timeoutMs),
      });
    } catch (error) {
      // Never let the URL, which contains the token, reach a log.
      throw new TelegramError(0, error instanceof Error ? error.name : "network error");
    }
    const json = (await response.json().catch(() => ({}))) as { ok?: boolean; result?: T; description?: string };
    if (!response.ok || !json.ok) throw new TelegramError(response.status, json.description ?? "request failed");
    return json.result as T;
  }

  /** Sends plain text. Telegram's limit is 4096 characters; longer text is cut. */
  async sendMessage(chatId: number, text: string): Promise<void> {
    const body = text.length > 4000 ? `${text.slice(0, 3990)}…` : text;
    await this.call("sendMessage", { chat_id: chatId, text: body, link_preview_options: { is_disabled: true } });
  }

  /** Waits up to `waitSeconds` for new text messages. Each message is returned once. */
  async nextMessages(waitSeconds = 25): Promise<IncomingMessage[]> {
    const updates = await this.call<RawUpdate[]>(
      "getUpdates",
      { offset: this.offset, timeout: waitSeconds, allowed_updates: ["message"] },
      (waitSeconds + 10) * 1000,
    );
    const messages: IncomingMessage[] = [];
    for (const update of updates) {
      this.offset = Math.max(this.offset, update.update_id + 1);
      const message = update.message;
      if (!message?.from || message.from.is_bot || typeof message.text !== "string") continue;
      messages.push({
        updateId: update.update_id,
        chatId: message.chat.id,
        fromId: message.from.id,
        fromName: message.from.first_name ?? "",
        isPrivateChat: message.chat.type === "private",
        text: message.text,
      });
    }
    return messages;
  }
}
