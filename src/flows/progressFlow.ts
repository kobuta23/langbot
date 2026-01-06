import { CallbackQuery, Message } from "node-telegram-bot-api";
import { logger } from "../logging/logger";
import {
  loadTopicState,
  saveTopicState,
  getCurrentSentenceRef,
  setCurrentSentenceRef,
  archiveTopicState,
} from "../state/store";
import { withTopicLock } from "../state/locks";
import {
  editMessageReplyMarkup,
  clearMessageReplyMarkup,
  sendMessage,
} from "../telegram/client";
import { buildArchiveButtons, buildSentenceButtons } from "../render/buttons";
import { buildSentenceText } from "../render/sentence";
import { TopicState } from "../state/types";

// NOTE: For now we drive "next sentence" via either:
// - The /done command, or
// - An inline "Next" button on the active sentence.
//
export async function sendEndOfThreadMessage(params: {
  chatId: number | string;
  threadId?: number;
}) {
  const { chatId, threadId } = params;

  const options: Parameters<typeof sendMessage>[2] =
    threadId !== undefined
      ? {
          message_thread_id: threadId,
          reply_markup: buildArchiveButtons(),
        }
      : { reply_markup: buildArchiveButtons() };

  await sendMessage(chatId, "this is the end of the thread", options);
}

export async function advanceCurrentSentence(params: {
  chatId: number | string;
  state: TopicState;
  groupChatId: string;
  topicId: string;
  threadId?: number;
}) {
  const { chatId, state, groupChatId, topicId, threadId } = params;
  const ref = getCurrentSentenceRef(state);
  const sentence = state.sentences[ref.sentenceIndex];
  if (!sentence.telegram.messageId) return;

  sentence.progress.completed = true;

  // Move to next sentence.
  let nextRef = { ...ref };
  if (ref.sentenceIndex + 1 < state.sentences.length) {
    nextRef.sentenceIndex += 1;
  } else {
    // End of article: keep the same ref; there is no "next" sentence.
    nextRef = ref;
  }

  const newState = setCurrentSentenceRef(state, nextRef);

  // Hide buttons on old sentence.
  await clearMessageReplyMarkup(chatId, sentence.telegram.messageId);

  // Ensure the new active sentence is visible and has buttons.
  const active = newState.sentences[nextRef.sentenceIndex];
  const hasNext = active.index + 1 < newState.sentences.length;
  const buttons = buildSentenceButtons(active, { hasNext });

  if (active.telegram.messageId == null) {
    const options: Parameters<typeof sendMessage>[2] =
      threadId !== undefined
        ? {
            message_thread_id: threadId,
            reply_markup: buttons,
            parse_mode: "MarkdownV2",
          }
        : { reply_markup: buttons, parse_mode: "MarkdownV2" };

    const sent = await sendMessage(
      chatId,
      buildSentenceText(active),
      options
    );
    active.telegram.messageId = sent.message_id;
  } else {
    await editMessageReplyMarkup(chatId, active.telegram.messageId, buttons);
  }

  saveTopicState(groupChatId, topicId, newState);

  if (!hasNext) {
    await sendEndOfThreadMessage({ chatId, threadId });
  }
}

export async function handleMarkDoneCommand(msg: Message) {
  if (!msg.chat || msg.chat.type !== "supergroup") return;

  const groupChatId = String(msg.chat.id);
  const topicId =
    msg.message_thread_id !== undefined ? String(msg.message_thread_id) : "default";

  // Default channel is reserved; /done should operate only inside a topic/thread.
  if (topicId === "default") {
    await sendMessage(
      msg.chat.id,
      "Please use /done inside a specific topic/thread, not in the main channel.",
      msg.message_thread_id !== undefined
        ? { message_thread_id: msg.message_thread_id }
        : undefined
    );
    return;
  }

  await withTopicLock(groupChatId, topicId, async () => {
    // Archive instead of deleting.
    archiveTopicState(groupChatId, topicId);

    await sendMessage(
      msg.chat.id,
      "Marked this text as done. Send me a new topic in this thread when you're ready for the next one.",
      msg.message_thread_id !== undefined
        ? { message_thread_id: msg.message_thread_id }
        : undefined
    );
  });
}

export async function handleContinueCommand(msg: Message) {
  if (!msg.chat || msg.chat.type !== "supergroup") return;

  const groupChatId = String(msg.chat.id);
  const topicId =
    msg.message_thread_id !== undefined ? String(msg.message_thread_id) : "default";

  // Default channel is reserved; /continue should operate only inside a topic/thread.
  if (topicId === "default") {
    await sendMessage(
      msg.chat.id,
      "Please use /continue inside a specific topic/thread, not in the main channel.",
      msg.message_thread_id !== undefined
        ? { message_thread_id: msg.message_thread_id }
        : undefined
    );
    return;
  }

  await withTopicLock(groupChatId, topicId, async () => {
    const state = loadTopicState(groupChatId, topicId);
    if (!state) {
      logger.warn("No topic state for /continue command", {
        groupChatId,
        topicId,
      });
      await sendMessage(
        msg.chat.id,
        "There is no active text in this thread yet. Send me a topic to start one.",
        msg.message_thread_id !== undefined
          ? { message_thread_id: msg.message_thread_id }
          : undefined
      );
      return;
    }

    // Move to the next sentence and send it, regardless of current sentence.
    const currentIndex = state.readingState.activeSentenceIndex;
    if (currentIndex + 1 >= state.sentences.length) {
      await sendMessage(
        msg.chat.id,
        "You have already reached the end of this text.",
        msg.message_thread_id !== undefined
          ? { message_thread_id: msg.message_thread_id }
          : undefined
      );
      return;
    }

    const previousRef = getCurrentSentenceRef(state);
    const previousSentence = state.sentences[previousRef.sentenceIndex];

    // Hide buttons on the previous active sentence, if any.
    if (previousSentence.telegram.messageId != null) {
      await clearMessageReplyMarkup(
        msg.chat.id,
        previousSentence.telegram.messageId
      );
    }

    // Update reading state to the next sentence.
    const newState = setCurrentSentenceRef(state, {
      sentenceIndex: currentIndex + 1,
    });

    const active =
      newState.sentences[newState.readingState.activeSentenceIndex];
    const hasNext = active.index + 1 < newState.sentences.length;
    const buttons = buildSentenceButtons(active, { hasNext });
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
      buildSentenceText(active),
      options
    );
    active.telegram.messageId = sent.message_id;

    saveTopicState(groupChatId, topicId, newState);

    if (!hasNext) {
      await sendEndOfThreadMessage({
        chatId: msg.chat.id,
        threadId: msg.message_thread_id ?? undefined,
      });
    }
  });
}

export async function handleArchiveCallback(cb: CallbackQuery) {
  if (!cb.message) return;

  const chatId = cb.message.chat.id;
  const groupChatId = String(chatId);
  const topicId =
    cb.message.message_thread_id !== undefined
      ? String(cb.message.message_thread_id)
      : "default";

  // Default channel is reserved; archive buttons should only affect real topics.
  if (topicId === "default") {
    logger.info("Ignoring archive callback in default channel", {
      groupChatId,
      topicId,
      callbackMessageId: cb.message.message_id,
    });
    return;
  }

  await withTopicLock(groupChatId, topicId, async () => {
    // NOTE: We intentionally do NOT clear reply markup on every sentence anymore,
    // because doing so requires one Telegram API call per message and can make
    // the archive action feel very slow. Leaving old buttons in place is safe;
    // callbacks will simply see that the topic state is gone and no-op.
    try {
      await clearMessageReplyMarkup(chatId, cb.message.message_id);
    } catch (err) {
      logger.error("Failed to clear reply markup on archive message", {
        err,
        groupChatId,
        topicId,
        messageId: cb.message.message_id,
      });
    }

    archiveTopicState(groupChatId, topicId);

    await sendMessage(
      chatId,
      "This text has been archived. Send me a new topic in this thread when you're ready for the next one.",
      cb.message.message_thread_id !== undefined
        ? { message_thread_id: cb.message.message_thread_id }
        : undefined
    );
  });
}


