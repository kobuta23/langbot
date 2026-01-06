import { Message } from "node-telegram-bot-api";
import { logger } from "../logging/logger";
import {
  generateAndSegmentArticle,
  segmentUrlContent,
  articleToTopicState,
  applyVocabularyDifficulty,
} from "../ai";
import { loadGroupSettings } from "../state/settings";
import { loadTopicState, saveTopicState } from "../state/store";
import { withTopicLock } from "../state/locks";
import { sendMessage } from "../telegram/client";
import { buildSentenceText } from "../render/sentence";
import { buildSentenceButtons } from "../render/buttons";
import { sendEndOfThreadMessage } from "./progressFlow";

function getIdsFromMessage(msg: Message): {
  groupChatId: string;
  topicId: string;
} | null {
  if (!msg.chat || msg.chat.type !== "supergroup") return null;

  // We treat the main/default channel (no message_thread_id) as reserved
  // for meta commands like /settings and never use it for reading threads.
  if (msg.message_thread_id === undefined) {
    logger.info("Ignoring start/topic prompt in default channel", {
      chatId: msg.chat.id,
      type: msg.chat.type,
    });
    return null;
  }

  const groupChatId = String(msg.chat.id);
  const topicId = String(msg.message_thread_id);
  return { groupChatId, topicId };
}

export async function handleStartOrTopicPrompt(msg: Message) {
  const ids = getIdsFromMessage(msg);
  if (!ids) {
    // For now we only support supergroups (with or without topics).
    logger.info("Ignoring message from non-supergroup chat", {
      chatId: msg.chat.id,
      type: msg.chat.type,
    });
    return;
  }

  const { groupChatId, topicId } = ids;
  await withTopicLock(groupChatId, topicId, async () => {
    const existing = loadTopicState(groupChatId, topicId);
    if (existing) {
      // For now, if a topic already has a state, just acknowledge and do nothing.
      await sendMessage(
        msg.chat.id,
        "This topic already has an active text. You can keep reading, use the buttons, or react with a heart to move forward.",
        msg.message_thread_id !== undefined
          ? { message_thread_id: msg.message_thread_id }
          : undefined
      );
      return;
    }

    const text = msg.text?.trim();
    if (!text) return;

    const urlMatch = text.match(/https?:\/\/\S+/);
    const url = urlMatch ? urlMatch[0] : null;

    // For now, treat any text in a "fresh" topic as either:
    // - a topic prompt to generate a new article, or
    // - a URL to import and segment via Venice's web scraping.
    await sendMessage(
      msg.chat.id,
      url
        ? "Got it. I will fetch this link, extract the Japanese article, and prepare it for reading..."
        : "Got it. I will generate and prepare a Japanese text for you to read...",
      msg.message_thread_id !== undefined
        ? { message_thread_id: msg.message_thread_id }
        : undefined
    );

    const start = Date.now();

    try {
      const groupSettings = loadGroupSettings(groupChatId);
      const article = url
        ? await segmentUrlContent({
            url,
            originLanguage: groupSettings.originLanguage,
          })
        : await generateAndSegmentArticle({
            topicPrompt: text,
            originLanguage: groupSettings.originLanguage,
          });

      const durationMs = Date.now() - start;
      logger.info("Venice article generation/segmentation completed", {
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
        sourceType: url ? "article" : "ai_generated",
        sourceMode: url ? "url" : "ai_topic_prompt",
        learnerLanguage: groupSettings.originLanguage as "en",
      });

      // Send only the first "sentence/blurb" as a message and fill in its Telegram message ID.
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
      logger.error("Failed to generate and start text", {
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
        "Sorry, I couldn't generate a text for this topic. Please try again.",
        msg.message_thread_id !== undefined
          ? { message_thread_id: msg.message_thread_id }
          : undefined
      );
    }
  });
}


