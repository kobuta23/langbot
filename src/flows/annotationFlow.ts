import { CallbackQuery } from "node-telegram-bot-api";
import { logger } from "../logging/logger";
import { loadTopicState, saveTopicState } from "../state/store";
import { withTopicLock } from "../state/locks";
import { editMessageReplyMarkup, editMessageText } from "../telegram/client";
import { buildSentenceText, getScoredTokens } from "../render/sentence";
import { buildSentenceButtons, SentenceButtonAction } from "../render/buttons";
import { SentenceState, TopicState, TokenInfo } from "../state/types";
import { generateFullTranslation, generateGrammarExplanation } from "../ai";
import {
  loadGroupSettings,
  saveGroupSettings,
  updateVocabularyWithTokens,
} from "../state/settings";
import { advanceCurrentSentence } from "./progressFlow";

interface SentenceActionPayload {
  t: "sentence_action";
  a: SentenceButtonAction;
  sid: string;
}

function parsePayload(data: string | undefined): SentenceActionPayload | null {
  if (!data) return null;
  try {
    const parsed = JSON.parse(data) as SentenceActionPayload;
    if (parsed.t === "sentence_action") return parsed;
  } catch {
    return null;
  }
  return null;
}

function findSentenceById(state: TopicState, sid: string): SentenceState | null {
  return state.sentences.find((s) => s.id === sid) ?? null;
}

function revealMore(state: TopicState, sentence: SentenceState) {
  logger.debug("revealMore called", {
    sentenceId: sentence.id,
    currentMaxDifficultyShown:
      sentence.annotations.revealedLevels.maxDifficultyShown,
  });

  const scored = getScoredTokens(sentence);
  const current = sentence.annotations.revealedLevels.maxDifficultyShown;

  let currentlyVisible = 0;
  if (current !== null) {
    currentlyVisible = scored.filter((st) => st.rank >= current).length;
  }

  const targetVisible = Math.min(currentlyVisible + 2, scored.length);
  if (targetVisible <= currentlyVisible) {
    logger.debug("revealMore: no additional tokens to reveal", {
      sentenceId: sentence.id,
      tokenCount: scored.length,
      currentlyVisible,
      currentMaxDifficultyShown: current,
    });
    return;
  }

  const thresholdRank = scored[targetVisible - 1].rank;
  sentence.annotations.revealedLevels.maxDifficultyShown = thresholdRank;

  logger.debug("revealMore updated maxDifficultyShown", {
    sentenceId: sentence.id,
    previousMaxDifficultyShown: current,
    newMaxDifficultyShown: thresholdRank,
    previouslyVisibleCount: currentlyVisible,
    targetVisibleCount: targetVisible,
  });
}

function revealLess(state: TopicState, sentence: SentenceState) {
  const annotations = sentence.annotations;

  // First, step down the "heaviest" helpers.
  // 1) If a grammar explanation is showing, hide it.
  if (annotations.grammarExplanation.shown) {
    annotations.grammarExplanation.shown = false;
    return;
  }

  // 2) Otherwise, if a full-sentence translation is showing, hide it.
  if (annotations.fullTranslation.shown) {
    annotations.fullTranslation.shown = false;
    return;
  }

  // 3) Otherwise, step back through inline word hints by difficulty level
  //    in steps of two tokens at a time.
  const current = annotations.revealedLevels.maxDifficultyShown;
  if (current === null) return;
  const scored = getScoredTokens(sentence);
  let currentlyVisible = scored.filter((st) => st.rank >= current).length;
  if (currentlyVisible <= 0) return;

  const targetVisible = Math.max(currentlyVisible - 2, 0);

  if (targetVisible === 0) {
    annotations.revealedLevels.maxDifficultyShown = null;
    logger.debug("revealLess cleared all inline hints", {
      sentenceId: sentence.id,
      previouslyVisibleCount: currentlyVisible,
    });
    return;
  }

  const thresholdRank = scored[targetVisible - 1].rank;
  annotations.revealedLevels.maxDifficultyShown = thresholdRank;

  logger.debug("revealLess stepped back inline hints", {
    sentenceId: sentence.id,
    previousMaxDifficultyShown: current,
    newMaxDifficultyShown: thresholdRank,
    previouslyVisibleCount: currentlyVisible,
    targetVisibleCount: targetVisible,
  });
}

function getNewlyVisibleTokens(
  sentence: SentenceState,
  previousMax: number | null,
  newMax: number | null
): TokenInfo[] {
  if (newMax === null) return [];

  const scored = getScoredTokens(sentence);

  return scored
    .filter((st) => {
      const rank = st.rank;
      if (previousMax === null) {
        // If there was no previous max, everything now shown is new.
        return rank >= newMax;
      }
      // Tokens that are now visible but were not before.
      return rank < previousMax && rank >= newMax;
    })
    .map((st) => st.token);
}

export async function handleSentenceAction(cb: CallbackQuery) {
  if (!cb.message || !cb.data) return;

  const payload = parsePayload(cb.data);
  if (!payload) return;

  logger.info("handleSentenceAction received payload", {
    rawData: cb.data,
    payload,
    chatId: cb.message.chat.id,
    messageThreadId: cb.message.message_thread_id,
    callbackMessageId: cb.message.message_id,
  });

  const chatId = cb.message.chat.id;
  const groupChatId = String(chatId);
  const topicId =
    cb.message.message_thread_id !== undefined
      ? String(cb.message.message_thread_id)
      : "default";

  // Default channel is reserved (settings / meta only); never run reading logic there.
  if (topicId === "default") {
    logger.info("Ignoring sentence action in default channel", {
      groupChatId,
      topicId,
      payload,
    });
    return;
  }

  await withTopicLock(groupChatId, topicId, async () => {
    const state = loadTopicState(groupChatId, topicId);
    if (!state) {
      logger.warn("No topic state for sentence action", {
        groupChatId,
        topicId,
        payload,
      });
      return;
    }

    const sentence = findSentenceById(state, payload.sid);
    if (!sentence || sentence.telegram.messageId == null) {
      logger.warn("Sentence not found for sentence action", {
        groupChatId,
        topicId,
        sid: payload.sid,
      });
      return;
    }

    if (payload.a === "complete") {
      await advanceCurrentSentence({
        chatId,
        state,
        groupChatId,
        topicId,
        threadId: cb.message?.message_thread_id,
      });
      return;
    }

    let highlightNewTokensConfig:
      | {
          previousMaxDifficultyShown: number | null;
          newMaxDifficultyShown: number | null;
        }
      | undefined;

    const groupSettings = loadGroupSettings(groupChatId);
    let newlyVisibleTokensForVocabulary: TokenInfo[] = [];

    if (payload.a === "reveal_more") {
      const previousMax =
        sentence.annotations.revealedLevels.maxDifficultyShown ?? null;

      logger.info("Sentence action: reveal_more", {
        groupChatId,
        topicId,
        sid: payload.sid,
        previousMaxDifficultyShown: previousMax,
      });

      revealMore(state, sentence);
      const newMax =
        sentence.annotations.revealedLevels.maxDifficultyShown ?? null;

      logger.info("Sentence action: reveal_more after update", {
        groupChatId,
        topicId,
        sid: payload.sid,
        previousMaxDifficultyShown: previousMax,
        newMaxDifficultyShown: newMax,
      });

      highlightNewTokensConfig = {
        previousMaxDifficultyShown: previousMax,
        newMaxDifficultyShown: newMax,
      };
      newlyVisibleTokensForVocabulary = getNewlyVisibleTokens(
        sentence,
        previousMax,
        newMax
      );
    } else if (payload.a === "reveal_less") {
      logger.info("Sentence action: reveal_less", {
        groupChatId,
        topicId,
        sid: payload.sid,
      });
      revealLess(state, sentence);
    } else if (payload.a === "translate_sentence") {
      logger.info("Sentence action: translate_sentence", {
        groupChatId,
        topicId,
        sid: payload.sid,
        alreadyShown: sentence.annotations.fullTranslation.shown,
      });
      if (!sentence.annotations.fullTranslation.shown) {
        const translation = await generateFullTranslation({
          sentence: sentence.raw,
          originLanguage: groupSettings.originLanguage,
        });
        sentence.annotations.fullTranslation.shown = true;
        sentence.annotations.fullTranslation.text = translation;
      }
    } else if (payload.a === "grammar_explanation") {
      logger.info("Sentence action: grammar_explanation", {
        groupChatId,
        topicId,
        sid: payload.sid,
        alreadyShown: sentence.annotations.grammarExplanation.shown,
      });
      if (!sentence.annotations.grammarExplanation.shown) {
        const translation =
          sentence.annotations.fullTranslation.text ??
          (await generateFullTranslation({
            sentence: sentence.raw,
            originLanguage: groupSettings.originLanguage,
          }));
        const explanation = await generateGrammarExplanation({
          sentence: sentence.raw,
          translation,
          originLanguage: groupSettings.originLanguage,
        });
        sentence.annotations.grammarExplanation.shown = true;
        sentence.annotations.grammarExplanation.text = explanation;
      }
    } else if (payload.a === "translate_words") {
      logger.info("Sentence action: translate_words", {
        groupChatId,
        topicId,
        sid: payload.sid,
        wordTranslationsAlreadyShown:
          sentence.annotations.wordTranslationsShown,
        currentMaxDifficultyShown:
          sentence.annotations.revealedLevels.maxDifficultyShown,
      });
      const previousMax =
        sentence.annotations.revealedLevels.maxDifficultyShown ?? null;
      // Ensure at least one difficulty level is revealed.
      if (sentence.annotations.revealedLevels.maxDifficultyShown === null) {
        revealMore(state, sentence);
      }
      const newMax =
        sentence.annotations.revealedLevels.maxDifficultyShown ?? null;
      if (newMax !== previousMax) {
        const newlyVisible = getNewlyVisibleTokens(
          sentence,
          previousMax,
          newMax
        );
        newlyVisibleTokensForVocabulary = [
          ...newlyVisibleTokensForVocabulary,
          ...newlyVisible,
        ];
      }
      // Now upgrade inline hints from "reading only" to "reading + English gloss".
      sentence.annotations.wordTranslationsShown = true;
    }

    if (newlyVisibleTokensForVocabulary.length > 0) {
      updateVocabularyWithTokens(groupSettings, newlyVisibleTokensForVocabulary);
      saveGroupSettings(groupChatId, groupSettings);
    }

    saveTopicState(groupChatId, topicId, state);

    const text = buildSentenceText(
      sentence,
      highlightNewTokensConfig
        ? { highlightNewTokensBetween: highlightNewTokensConfig }
        : undefined
    );
    const hasNext = sentence.index + 1 < state.sentences.length;
    const buttons = buildSentenceButtons(sentence, { hasNext });

    logger.debug("Editing sentence message after action", {
      groupChatId,
      topicId,
      sid: payload.sid,
      messageId: sentence.telegram.messageId,
      textLength: text.length,
      hasHighlightNewTokensConfig: !!highlightNewTokensConfig,
    });

    try {
      await editMessageText(chatId, sentence.telegram.messageId, text, {
        parse_mode: "MarkdownV2",
      });
    } catch (err) {
      logger.error("editMessageText failed for sentence action", {
        err,
        groupChatId,
        topicId,
        sid: payload.sid,
        messageId: sentence.telegram.messageId,
        textPreview: text.slice(0, 200),
      });
      // Re-throw so we see the stack in the dev process as well.
      throw err;
    }

    try {
      await editMessageReplyMarkup(chatId, sentence.telegram.messageId, buttons);
    } catch (err) {
      logger.error("editMessageReplyMarkup failed for sentence action", {
        err,
        groupChatId,
        topicId,
        sid: payload.sid,
        messageId: sentence.telegram.messageId,
        buttonsJSON: JSON.stringify(buttons),
      });
      throw err;
    }

    // NOTE: We intentionally keep "new" underlines persistent for now to avoid
    // race conditions with delayed edits that could interfere with inline keyboards.
  });
}


