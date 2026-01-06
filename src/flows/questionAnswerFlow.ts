import { Message } from "node-telegram-bot-api";
import { logger } from "../logging/logger";
import { loadTopicState } from "../state/store";
import { answerQuestion } from "../ai";
import { loadGroupSettings } from "../state/settings";
import { sendMessage } from "../telegram/client";
import { buildAnswerButtons } from "../render/buttons";

export async function handleQuestion(msg: Message) {
  if (!msg.chat || msg.chat.type !== "supergroup") return;
  if (!msg.text) return;

  const groupChatId = String(msg.chat.id);
  const topicId =
    msg.message_thread_id !== undefined
      ? String(msg.message_thread_id)
      : "default";

  const state = loadTopicState(groupChatId, topicId);
  if (!state) {
    logger.warn("No topic state for question", { groupChatId, topicId });
    return;
  }

  // Use the last few sentences as context for now.
  const contextWindow = 5;
  const start =
    state.sentences.length > contextWindow
      ? state.sentences.length - contextWindow
      : 0;
  const paragraphText = state.sentences
    .slice(start)
    .map((s) => s.raw)
    .join(" ");

  const replyTo = msg.reply_to_message;
  const highlightedSentence =
    replyTo?.text && replyTo.text !== ""
      ? replyTo.text
      : undefined;

  const answer = await answerQuestion({
    originalText: state.originalText,
    paragraph: paragraphText,
    highlightedSentence,
    question: msg.text,
    originLanguage: state.metadata.learnerLanguage,
  });

  const sent = await sendMessage(
    msg.chat.id,
    answer,
    msg.message_thread_id !== undefined
      ? {
          message_thread_id: msg.message_thread_id,
          reply_markup: buildAnswerButtons(msg.message_id),
        }
      : { reply_markup: buildAnswerButtons(msg.message_id) }
  );

  logger.debug("Sent answer message", { messageId: sent.message_id });
}


