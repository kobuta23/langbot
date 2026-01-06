import fs from "fs";
import path from "path";
import { config } from "../config/env";
import { logger } from "../logging/logger";
import { TokenInfo } from "./types";
import { GeneratedArticle } from "../ai";

export interface LexiconEntry {
  surface: string;
  reading: string;
  gloss: string;
  /**
   * Baseline difficulty on a 0..1 scale for this word type
   * (before per-text repetition and per-group vocabulary adjustments).
   */
  baseDifficulty: number;
  seenCount: number;
  createdAt: string;
  updatedAt: string;
}

export type LexiconMap = Record<string, LexiconEntry>;

function lexiconPath(): string {
  return path.join(config.stateDir, "lexicon.json");
}

export function loadLexicon(): LexiconMap {
  const file = lexiconPath();
  if (!fs.existsSync(file)) {
    return {};
  }

  try {
    const raw = fs.readFileSync(file, "utf8");
    const parsed = JSON.parse(raw) as LexiconMap;
    return parsed ?? {};
  } catch (err) {
    logger.error("Failed to load global lexicon; starting empty", { err });
    return {};
  }
}

export function saveLexicon(lexicon: LexiconMap): void {
  const file = lexiconPath();
  const tmp = `${file}.tmp`;

  try {
    fs.writeFileSync(tmp, JSON.stringify(lexicon, null, 2), "utf8");
    fs.renameSync(tmp, file);
  } catch (err) {
    logger.error("Failed to save global lexicon", { err });
  }
}

function classifyScript(text: string): {
  hasKanji: boolean;
  hasHiragana: boolean;
  hasKatakana: boolean;
  hasLatin: boolean;
} {
  let hasKanji = false;
  let hasHiragana = false;
  let hasKatakana = false;
  let hasLatin = false;

  for (const ch of text) {
    const code = ch.charCodeAt(0);
    if (code >= 0x4e00 && code <= 0x9fff) {
      hasKanji = true;
    } else if (code >= 0x3040 && code <= 0x309f) {
      hasHiragana = true;
    } else if (code >= 0x30a0 && code <= 0x30ff) {
      hasKatakana = true;
    } else if (
      (code >= 0x0041 && code <= 0x005a) ||
      (code >= 0x0061 && code <= 0x007a)
    ) {
      hasLatin = true;
    }
  }

  return { hasKanji, hasHiragana, hasKatakana, hasLatin };
}

function heuristicBaseDifficulty(token: TokenInfo): number {
  const surface = token.surface;
  if (!surface) return 0.5;

  const { hasKanji, hasHiragana, hasKatakana, hasLatin } = classifyScript(
    surface
  );

  // Katakana-only loanwords are usually easiest for learners.
  if (hasKatakana && !hasKanji && !hasHiragana) {
    return 0.15;
  }

  // Pure hiragana (no kanji/katakana) is typically easier than kanji.
  if (hasHiragana && !hasKanji && !hasKatakana) {
    return 0.35;
  }

  // Words containing kanji are generally harder.
  if (hasKanji) {
    return 0.75;
  }

  // Fallback: mix of scripts / symbols / latin, treat as medium difficulty.
  if (hasLatin) {
    return 0.3;
  }

  return 0.5;
}

/**
 * Attach baseline difficulty ranks to all tokens in an article using a
 * global lexicon, creating or updating entries as needed.
 */
export function applyLexiconBaseDifficulty(
  article: GeneratedArticle
): void {
  const lexicon = loadLexicon();
  const now = new Date().toISOString();

  for (const p of article.paragraphs) {
    for (const s of p.sentences) {
      for (const token of s.tokens) {
        const key = `${token.surface}|${token.reading}`;
        const existing = lexicon[key];

        if (existing) {
          token.difficultyRank = existing.baseDifficulty;
          existing.seenCount += 1;
          existing.updatedAt = now;
        } else {
          const baseDifficulty = heuristicBaseDifficulty(token);
          token.difficultyRank = baseDifficulty;
          lexicon[key] = {
            surface: token.surface,
            reading: token.reading,
            gloss: token.gloss,
            baseDifficulty,
            seenCount: 1,
            createdAt: now,
            updatedAt: now,
          };
        }
      }
    }
  }

  saveLexicon(lexicon);
}


