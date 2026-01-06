import TelegramBot, {
  CallbackQuery,
  Message,
  SendMessageOptions,
  EditMessageTextOptions,
  EditMessageReplyMarkupOptions,
  InlineKeyboardMarkup,
} from "node-telegram-bot-api";
import { config } from "../config/env";
import { logger } from "../logging/logger";

export const bot = new TelegramBot(config.telegramBotToken, {
  polling: true,
});

bot.on("polling_error", (err) => {
  logger.error("Telegram polling error", { err });
});

function isNotModifiedError(err: unknown): boolean {
  if (!err || typeof err !== "object") return false;
  const anyErr = err as { code?: string; message?: string; response?: any };
  if (anyErr.code !== "ETELEGRAM") return false;

  const msg = anyErr.message ?? anyErr.response?.body?.description;
  if (typeof msg !== "string") return false;

  return msg.includes("message is not modified");
}

export function sendMessage(
  chatId: number | string,
  text: string,
  options?: SendMessageOptions
) {
  return bot.sendMessage(chatId, text, {
    ...options,
  });
}

export async function editMessageText(
  chatId: number | string,
  messageId: number,
  text: string,
  options?: EditMessageTextOptions
) {
  try {
    return await bot.editMessageText(text, {
      chat_id: chatId,
      message_id: messageId,
      ...options,
    });
  } catch (err) {
    if (isNotModifiedError(err)) {
      logger.debug("Ignoring Telegram 'message is not modified' error for text", {
        chatId,
        messageId,
      });
      return;
    }
    throw err;
  }
}

export async function editMessageReplyMarkup(
  chatId: number | string,
  messageId: number,
  replyMarkup: InlineKeyboardMarkup,
  options?: EditMessageReplyMarkupOptions
) {
  try {
    return await bot.editMessageReplyMarkup(replyMarkup, {
      chat_id: chatId,
      message_id: messageId,
      ...options,
    });
  } catch (err) {
    if (isNotModifiedError(err)) {
      logger.debug(
        "Ignoring Telegram 'message is not modified' error for reply markup",
        { chatId, messageId }
      );
      return;
    }
    throw err;
  }
}

export function deleteMessage(chatId: number | string, messageId: number) {
  return bot.deleteMessage(chatId, messageId);
}

export function clearMessageReplyMarkup(
  chatId: number | string,
  messageId: number,
  options?: EditMessageReplyMarkupOptions
) {
  // Passing an empty inline_keyboard removes existing inline keyboard.
  return bot.editMessageReplyMarkup(
    { inline_keyboard: [] },
    {
      chat_id: chatId,
      message_id: messageId,
      ...options,
    }
  );
}

export type TextMessageHandler = (msg: Message) => void | Promise<void>;
export type CallbackQueryHandler = (cb: CallbackQuery) => void | Promise<void>;

export function onTextMessage(handler: TextMessageHandler) {
  bot.on("message", (msg) => {
    // Ignore non-text messages for now.
    if (!msg.text) return;
    void handler(msg);
  });
}

export function onCallbackQuery(handler: CallbackQueryHandler) {
  bot.on("callback_query", (cb) => {
    void handler(cb);
  });
}


