import { Message } from "node-telegram-bot-api";
import { sendMessage } from "../telegram/client";

export async function handleIdCommand(msg: Message) {
  const userId = msg.from ? String(msg.from.id) : "unknown";
  const chatId = msg.chat ? String(msg.chat.id) : "unknown";
  const chatType = msg.chat?.type ?? "unknown";
  const threadId =
    msg.message_thread_id !== undefined ? String(msg.message_thread_id) : "default";

  const lines = [
    "Here is the metadata for this message:",
    `- userId: ${userId}`,
    `- chatId: ${chatId}`,
    `- chatType: ${chatType}`,
    `- threadId: ${threadId}`,
  ];

  await sendMessage(
    msg.chat.id,
    lines.join("\n"),
    msg.message_thread_id !== undefined
      ? { message_thread_id: msg.message_thread_id }
      : undefined
  );
}


