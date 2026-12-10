// Who may instruct Bursar. The list is set by hand in the deployment's settings:
// a Telegram user id, a label, and the signer's Solana address. Nobody can add
// themselves by talking to the bot.
import { isSolanaAddress } from "../server/report-service.js";

export interface Signer {
  telegramId: number;
  label: string;
  address: string;
}

/** Parses "telegramId|label|address;telegramId|label|address". Throws on any malformed entry. */
export function parseSigners(setting: string): Signer[] {
  const signers: Signer[] = [];
  for (const entry of setting.split(";").map((e) => e.trim()).filter(Boolean)) {
    const [id, label, address] = entry.split("|").map((part) => part.trim());
    const telegramId = Number(id);
    if (!id || !Number.isSafeInteger(telegramId) || telegramId <= 0) {
      throw new Error("TELEGRAM_SIGNERS: each entry must start with a numeric Telegram user id.");
    }
    if (!label) throw new Error("TELEGRAM_SIGNERS: each entry needs a label.");
    if (!address || !isSolanaAddress(address)) throw new Error(`TELEGRAM_SIGNERS: "${label}" needs a valid Solana address.`);
    signers.push({ telegramId, label, address });
  }
  return signers;
}

export const findSigner = (signers: Signer[], telegramId: number): Signer | undefined =>
  signers.find((s) => s.telegramId === telegramId);
