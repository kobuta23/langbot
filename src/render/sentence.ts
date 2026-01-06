import { SentenceState, TokenInfo } from "../state/types";

// Telegram MarkdownV2 escaping helper.
// See: https://core.telegram.org/bots/api#markdownv2-style
const MDV2_SPECIAL_CHARS = /[_*[\]()~`>#+\-=|{}.!]/g;

export function escapeMarkdownV2(text: string): string {
  return text.replace(MDV2_SPECIAL_CHARS, (match) => `\\${match}`);
}

const CIRCLED_DIGITS = [
  "①",
  "②",
  "③",
  "④",
  "⑤",
  "⑥",
  "⑦",
  "⑧",
  "⑨",
  "⑩",
  "⑪",
  "⑫",
  "⑬",
  "⑭",
  "⑮",
  "⑯",
  "⑰",
  "⑱",
  "⑲",
  "⑳",
];

// Within our logic we distinguish between:
// - The raw difficultyRank coming from the AI
// - A normalized rank that enforces constraints (e.g., katakana is always easy)
// - An "effective" rank which adds a tiny tie‑breaker so no two tokens share the same value.

function isKatakana(text: string): boolean {
  // Includes prolonged sound mark ー.
  return /^[\u30A0-\u30FFー]+$/.test(text);
}

function getNormalizedDifficultyRank(token: TokenInfo): number {
  let rank = token.difficultyRank;

  // Katakana words should always be very easy, regardless of concept difficulty.
  if (isKatakana(token.surface)) {
    rank = Math.min(rank, 0.2);
  }

  // Clamp to [0, 1] just in case the model drifts.
  if (rank < 0) rank = 0;
  if (rank > 1) rank = 1;
  return rank;
}

export interface ScoredToken {
  token: TokenInfo;
  rank: number;
}

export function getScoredTokens(sentence: SentenceState): ScoredToken[] {
  const n = sentence.tokens.length;

  return sentence.tokens
    .map((t, idx) => {
      const base = getNormalizedDifficultyRank(t);
      // Tiny jitter so tokens never share an exact rank.
      const jitter = (n - idx) * 1e-4;
      return {
        token: t,
        rank: base + jitter,
      };
    })
    .sort((a, b) => b.rank - a.rank);
}

interface HighlightNewTokensOptions {
  previousMaxDifficultyShown: number | null;
  newMaxDifficultyShown: number | null;
}

function formatToken(
  token: TokenInfo,
  index: number,
  underlineSurface: boolean = false
): string {
  const n =
    index < CIRCLED_DIGITS.length
      ? CIRCLED_DIGITS[index]
      : `${index + 1}.`; // Fallback for many tokens.

  const surface = escapeMarkdownV2(token.surface);
  const reading = escapeMarkdownV2(token.reading);
  const gloss = escapeMarkdownV2(token.gloss);

  // Keep explanations visually lighter:
  // - No bold; only the main sentence uses bold for highlighted words.
  // - Still include marker, reading, and gloss.
  //
  // Underlining should only apply to the surface form, not reading or gloss.
  // Example: ① __成功__ 「せいこう」 \(success\)
  const surfacePart = underlineSurface ? `__${surface}__` : surface;

  const readingPart = `「${reading}」`;
  const glossPart = `\\(${gloss}\\)`;

  return `${n} ${surfacePart} ${readingPart} ${glossPart}`;
}

function annotateBaseSentence(
  sentence: SentenceState,
  tokensToRender: TokenInfo[],
  newlyRevealed?: Set<TokenInfo>
): string {
  const raw = sentence.raw;
  let result = "";
  let cursor = 0;

  tokensToRender.forEach((token, idx) => {
    const marker =
      idx < CIRCLED_DIGITS.length ? CIRCLED_DIGITS[idx] : `${idx + 1}.`;

    const surface = token.surface;
    const pos = raw.indexOf(surface, cursor);
    if (pos === -1) {
      // If we can't find this token in the raw string, skip annotating it in the base sentence.
      return;
    }

    // Text before the token.
    const before = raw.slice(cursor, pos);
    result += escapeMarkdownV2(before);

    // Bold the token surface and prepend the marker.
    const surfaceEscaped = escapeMarkdownV2(surface);

    let rendered = `${marker}*${surfaceEscaped}*`;
    // If this token was newly revealed via the latest ➕ press,
    // underline only the word (not the marker) in the base sentence as well.
    if (newlyRevealed && newlyRevealed.has(token)) {
      rendered = `${marker}__*${surfaceEscaped}*__`;
    }
    result += rendered;

    cursor = pos + surface.length;
  });

  // Trailing text after the last token.
  result += escapeMarkdownV2(raw.slice(cursor));

  return result;
}

function isNewlyRevealedToken(
  effectiveRank: number,
  options: HighlightNewTokensOptions
): boolean {
  const { previousMaxDifficultyShown, newMaxDifficultyShown } = options;

  if (newMaxDifficultyShown === null) return false;

  // If there was no previous max, everything now shown is new.
  if (previousMaxDifficultyShown === null) {
    return effectiveRank >= newMaxDifficultyShown;
  }

  // Tokens that are now visible but were not before.
  return (
    effectiveRank < previousMaxDifficultyShown &&
    effectiveRank >= newMaxDifficultyShown
  );
}

export function buildSentenceText(
  sentence: SentenceState,
  options?: { highlightNewTokensBetween?: HighlightNewTokensOptions }
): string {
  const highlightOptions = options?.highlightNewTokensBetween;

  const scored = getScoredTokens(sentence);
  const rankByToken = new Map<TokenInfo, number>();
  for (const st of scored) {
    rankByToken.set(st.token, st.rank);
  }

  // Visible tokens should always be ordered by their appearance in the sentence,
  // not by difficulty. We still use the effective ranks for reveal thresholds.
  const visibleInOrder: { token: TokenInfo; rank: number }[] = [];
  const newlyRevealedTokens = new Set<TokenInfo>();
  const maxDiff = sentence.annotations.revealedLevels.maxDifficultyShown;
  if (maxDiff !== null) {
    for (const t of sentence.tokens) {
      const rank = rankByToken.get(t);
      if (rank === undefined) continue;
      if (rank < maxDiff) continue;

      visibleInOrder.push({ token: t, rank });

      if (highlightOptions) {
        const isNew = isNewlyRevealedToken(rank, highlightOptions);
        if (isNew) {
          newlyRevealedTokens.add(t);
        }
      }
    }
  }

  const base =
    visibleInOrder.length > 0
      ? annotateBaseSentence(
          sentence,
          visibleInOrder.map((s) => s.token),
          newlyRevealedTokens.size > 0 ? newlyRevealedTokens : undefined
        )
      : escapeMarkdownV2(sentence.raw);

  const inlineHints =
    visibleInOrder.length > 0
      ? visibleInOrder
          .map((st, idx) => {
            const underlineSurface =
              highlightOptions &&
              isNewlyRevealedToken(st.rank, highlightOptions);
            return formatToken(st.token, idx, !!underlineSurface);
          })
          .join("\n")
      : "";

  const parts: string[] = [base];

  if (inlineHints) {
    parts.push("");
    parts.push(inlineHints);
  }

  if (sentence.annotations.fullTranslation.shown) {
    if (sentence.annotations.fullTranslation.text) {
      parts.push("");
      const translation = escapeMarkdownV2(
        sentence.annotations.fullTranslation.text
      );
      // Show translation on its own line; no extra formatting to keep escaping simple.
      parts.push(`Translation: ${translation}`);
    }
  }

  if (sentence.annotations.grammarExplanation.shown) {
    if (sentence.annotations.grammarExplanation.text) {
      parts.push("");
      const explanation = escapeMarkdownV2(
        sentence.annotations.grammarExplanation.text
      );
      parts.push(`Grammar:\n${explanation}`);
    }
  }

  return parts.join("\n");
}


