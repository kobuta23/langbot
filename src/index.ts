import { logger } from "./logging/logger";
import { onTextMessage, onCallbackQuery } from "./telegram/client";
import { handleStartOrTopicPrompt } from "./flows/startTextFlow";
import { handleSentenceAction } from "./flows/annotationFlow";
import {
  handleMarkDoneCommand,
  handleContinueCommand,
  handleArchiveCallback,
} from "./flows/progressFlow";
import { handleQuestion } from "./flows/questionAnswerFlow";
import { handleCleanup } from "./flows/cleanupFlow";
import { loadTopicState } from "./state/store";
import { loadGroupSettings } from "./state/settings";
import { handleSettingsCommand } from "./flows/settingsFlow";
import { handleIdCommand } from "./flows/idFlow";
import { handleImportedText } from "./flows/importTextFlow";

logger.info("Langbot starting up...");

onTextMessage(async (msg) => {
  const text = msg.text?.trim() ?? "";

  if (text.startsWith("/id")) {
    await handleIdCommand(msg);
    return;
  }

  if (text.startsWith("/done")) {
    await handleMarkDoneCommand(msg);
    return;
  }

  if (text.startsWith("/continue")) {
    await handleContinueCommand(msg);
    return;
  }

  if (text.startsWith("/settings")) {
    await handleSettingsCommand(msg);
    return;
  }

  // Only handle messages in supergroups (with or without topics).
  if (!msg.chat || msg.chat.type !== "supergroup") {
    return;
  }

  const groupChatId = String(msg.chat.id);
  const groupSettings = loadGroupSettings(groupChatId);
  const topicId =
    msg.message_thread_id !== undefined
      ? String(msg.message_thread_id)
      : "default";

  // Ignore messages that are not in a specific topic/thread.
  if (topicId === "default") {
    return;
  }

  const specialKind = groupSettings.specialChannels[topicId];
  if (specialKind) {
    // Special behavior: imported-text thread for this group.
    if (groupChatId === "-1003452140101" && topicId === "228") {
      const state = loadTopicState(groupChatId, topicId);
      logger.info("Handling message in special imported-text channel", {
        groupChatId,
        topicId,
        specialKind,
        hasState: !!state,
        text,
      });

      // If there is no active text yet, treat the message as imported content.
      // Once a text exists, treat further messages as questions about it.
      if (!state) {
        await handleImportedText(msg);
      } else {
        await handleQuestion(msg);
      }
    } else {
      logger.info("Ignoring message in special channel", {
        groupChatId,
        topicId,
        specialKind,
        text,
      });
    }
    return;
  }

  const state = loadTopicState(groupChatId, topicId);
  // Very simple routing:
  // - If this topic has no state yet, treat the message as a topic prompt.
  // - Otherwise, treat it as a question about the existing article (reply or not).

  logger.info("Handling message", { groupChatId, topicId, text });
  if (!state) {
    await handleStartOrTopicPrompt(msg);
  } else {
    await handleQuestion(msg);
  }
});

onCallbackQuery(async (cb) => {
  if (!cb.data) return;

  try {
    const parsed = JSON.parse(cb.data) as { t?: string };
    if (parsed.t === "sentence_action") {
      await handleSentenceAction(cb);
    } else if (parsed.t === "cleanup") {
      await handleCleanup(cb);
    } else if (parsed.t === "archive_topic") {
      await handleArchiveCallback(cb);
    }
  } catch {
    // Ignore unrecognized callback payloads.
  }
});


