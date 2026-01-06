import { CallbackQuery } from "node-telegram-bot-api";
import { deleteMessage } from "../telegram/client";
import { logger } from "../logging/logger";

interface CleanupPayload {
  t: "cleanup";
  qid?: number;
}

function parseCleanupPayload(data: string | undefined): CleanupPayload | null {
  if (!data) return null;
  try {
    const parsed = JSON.parse(data) as CleanupPayload;
    if (parsed.t === "cleanup") return parsed;
  } catch {
    return null;
  }
  return null;
}

export async function handleCleanup(cb: CallbackQuery) {
  const payload = parseCleanupPayload(cb.data);
  if (!payload) return;
  if (!cb.message) return;

  const chatId = cb.message.chat.id;

  try {
    // Always delete the bot's answer message (the one with the cleanup button).
    await deleteMessage(chatId, cb.message.message_id);

    // If we have the original question message id, delete that as well.
    if (payload.qid !== undefined) {
      await deleteMessage(chatId, payload.qid);
    }
  } catch (err) {
    logger.error("Failed to delete message during cleanup", { err });
  }
}


