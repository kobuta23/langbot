import { InlineKeyboardMarkup } from "node-telegram-bot-api";
import { SentenceState } from "../state/types";

export type SentenceButtonAction =
  | "reveal_more"
  | "reveal_less"
  | "translate_words"
  | "translate_sentence"
  | "grammar_explanation"
  | "complete";

interface BuildSentenceButtonsOptions {
  hasNext?: boolean;
}

export function buildSentenceButtons(
  sentence: SentenceState,
  options?: BuildSentenceButtonsOptions
): InlineKeyboardMarkup {
  const primaryRow: { text: string; action: SentenceButtonAction }[] = [
    { text: "➕", action: "reveal_more" },
    { text: "➖", action: "reveal_less" },
    { text: "✨🔄", action: "translate_sentence" }, // sparkle + circular arrow
  ];

  if (sentence.annotations.fullTranslation.shown) {
    primaryRow.push({ text: "📚", action: "grammar_explanation" });
  }

  const rows: InlineKeyboardMarkup["inline_keyboard"] = [
    primaryRow.map((btn) => ({
      text: btn.text,
      callback_data: JSON.stringify({
        t: "sentence_action",
        a: btn.action,
        sid: sentence.id,
      }),
    })),
  ];

  const hasNext = options?.hasNext ?? true;

  if (hasNext) {
    rows.push([
      {
        text: "❤️ Next",
        callback_data: JSON.stringify({
          t: "sentence_action",
          a: "complete",
          sid: sentence.id,
        }),
      },
    ]);
  }

  return {
    inline_keyboard: rows,
  };
}

export function buildAnswerButtons(
  questionMessageId: number
): InlineKeyboardMarkup {
  return {
    inline_keyboard: [
      [
        {
          text: "🧹",
          callback_data: JSON.stringify({
            t: "cleanup",
            qid: questionMessageId,
          }),
        },
      ],
    ],
  };
}

export function buildArchiveButtons(): InlineKeyboardMarkup {
  return {
    inline_keyboard: [
      [
        {
          text: "Archive",
          callback_data: JSON.stringify({
            t: "archive_topic",
          }),
        },
      ],
    ],
  };
}

