import { Message } from "node-telegram-bot-api";
import { logger } from "../logging/logger";
import {
  segmentExistingText,
  segmentUrlContent,
  articleToTopicState,
  applyVocabularyDifficulty,
} from "../ai";
import { loadGroupSettings } from "../state/settings";
import { withTopicLock } from "../state/locks";
import { loadTopicState, saveTopicState } from "../state/store";
import { sendMessage } from "../telegram/client";
import { buildSentenceText } from "../render/sentence";
import { buildSentenceButtons } from "../render/buttons";
import { sendEndOfThreadMessage } from "./progressFlow";

export async function handleImportedText(msg: Message) {
  if (!msg.chat || msg.chat.type !== "supergroup") return;
  if (!msg.text) return;

  const groupChatId = String(msg.chat.id);
  const topicId =
    msg.message_thread_id !== undefined ? String(msg.message_thread_id) : "default";

  if (topicId === "default") {
    // This flow is only intended for a specific thread.
    return;
  }

  const text = msg.text.trim();
  if (!text) return;

  const urlMatch = text.match(/https?:\/\/\S+/);
  const url = urlMatch ? urlMatch[0] : null;

  await withTopicLock(groupChatId, topicId, async () => {
    const existing = loadTopicState(groupChatId, topicId);
    if (existing) {
      await sendMessage(
        msg.chat.id,
        "There is already an active imported text in this thread. Use /done to finish it before importing another.",
        msg.message_thread_id !== undefined
          ? { message_thread_id: msg.message_thread_id }
          : undefined
      );
      return;
    }

    const groupSettings = loadGroupSettings(groupChatId);

    await sendMessage(
      msg.chat.id,
      url
        ? "Got it. I will fetch this link, extract the Japanese article, and prepare it for reading..."
        : "Got it. I will analyze this text and prepare it for reading...",
      msg.message_thread_id !== undefined
        ? { message_thread_id: msg.message_thread_id }
        : undefined
    );

    const start = Date.now();

    try {
      const article = url
        ? await segmentUrlContent({
            url,
            originLanguage: groupSettings.originLanguage,
          })
        : await segmentExistingText({
            text,
            originLanguage: groupSettings.originLanguage,
          });

      const durationMs = Date.now() - start;
      logger.info("Venice import/segmentation completed", {
        groupChatId,
        topicId,
        hasUrl: !!url,
        durationMs,
      });

      // Adapt difficulty using this group's long‑term vocabulary memory.
      applyVocabularyDifficulty(article, groupSettings.vocabulary);

      const topicState = articleToTopicState({
        article,
        groupChatId,
        topicId,
        sourceInput: url ?? text,
        sourceType: "article",
        sourceMode: url ? "url" : "paste",
        learnerLanguage: groupSettings.originLanguage as "en",
      });

      const firstSentence = topicState.sentences[0];
      const hasNext = topicState.sentences.length > 1;
      const buttons = buildSentenceButtons(firstSentence, { hasNext });
      const options: Parameters<typeof sendMessage>[2] =
        msg.message_thread_id !== undefined
          ? {
              message_thread_id: msg.message_thread_id,
              reply_markup: buttons,
              parse_mode: "MarkdownV2",
            }
          : { reply_markup: buttons, parse_mode: "MarkdownV2" };

      const sent = await sendMessage(
        msg.chat.id,
        buildSentenceText(firstSentence),
        options
      );
      firstSentence.telegram.messageId = sent.message_id;

      saveTopicState(groupChatId, topicId, topicState);

      if (!hasNext) {
        await sendEndOfThreadMessage({
          chatId: msg.chat.id,
          threadId: msg.message_thread_id ?? undefined,
        });
      }
    } catch (err) {
      const durationMs = Date.now() - start;
      const e = err as any;
      logger.error("Failed to import and start text", {
        groupChatId,
        topicId,
        hasUrl: !!url,
        durationMs,
        error: {
          name: e?.name,
          message: e?.message,
          stack: e?.stack,
          status: e?.status,
          code: e?.code,
          type: e?.type,
          param: e?.param,
          request_id: e?.request_id,
          headers: e?.headers,
          raw: e?.error,
          cause: e?.cause,
        },
      });
      await sendMessage(
        msg.chat.id,
        "Sorry, I couldn't process this text. Please try again with a different message.",
        msg.message_thread_id !== undefined
          ? { message_thread_id: msg.message_thread_id }
          : undefined
      );
    }
  });
}


