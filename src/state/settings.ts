import fs from "fs";
import path from "path";
import { config } from "../config/env";
import { logger } from "../logging/logger";
import { TokenInfo } from "./types";

export type SpecialChannelKind =
  | "reading"
  | "questions"
  | "settings"
  | "announcements"
  | "other";

export interface VocabularyEntry {
  surface: string;
  reading: string;
  gloss: string;
  seenCount: number;
  lastSeenAt: string;
  lastDifficulty: number;
  avgDifficulty: number;
}

export interface GroupSettings {
  groupChatId: string;
  /**
   * ISO-639-1 language code for the learner's origin/native language.
   * This does NOT change the main gloss/translation language (currently English),
   * but can be used to tailor explanations and prompts.
   */
  originLanguage: string;
  /**
   * Arbitrary per-group preferences. Keep this intentionally loose so we
   * can evolve it quickly without migrations.
   */
  preferences: {
    // Example toggles; can be extended later.
    explanationStyle?: "concise" | "detailed";
    defaultHintsPerReveal?: number;
    [key: string]: unknown;
  };
  /**
   * Mapping of topic/thread IDs to semantic roles.
   * For now this is mostly for inspection and future routing logic.
   */
  specialChannels: {
    [topicId: string]: SpecialChannelKind;
  };
  /**
   * Very lightweight, per-group vocabulary memory so we can
   * gradually adapt difficulty across texts.
   *
   * Keyed by a composite of surface + reading so that different
   * readings of the same kanji are tracked separately.
   */
  vocabulary: {
    [key: string]: VocabularyEntry;
  };
  updatedAt: string;
}

function settingsPath(groupChatId: string): string {
  const dir = path.join(config.stateDir, groupChatId);
  if (!fs.existsSync(dir)) {
    fs.mkdirSync(dir, { recursive: true });
  }
  return path.join(dir, "settings.json");
}

function defaultGroupSettings(groupChatId: string): GroupSettings {
  const now = new Date().toISOString();
  return {
    groupChatId,
    originLanguage: "en",
    preferences: {
      explanationStyle: "concise",
    },
    specialChannels: {},
    vocabulary: {},
    updatedAt: now,
  };
}

export function loadGroupSettings(groupChatId: string): GroupSettings {
  const file = settingsPath(groupChatId);
  if (!fs.existsSync(file)) {
    const defaults = defaultGroupSettings(groupChatId);
    try {
      fs.writeFileSync(file, JSON.stringify(defaults, null, 2), "utf8");
    } catch (err) {
      logger.error("Failed to write default group settings", {
        err,
        groupChatId,
      });
    }
    return defaults;
  }

  try {
    const raw = fs.readFileSync(file, "utf8");
    const parsed = JSON.parse(raw) as Partial<GroupSettings>;

    // Be resilient to manual edits / older shapes.
    const merged: GroupSettings = {
      groupChatId,
      originLanguage: parsed.originLanguage ?? "en",
      preferences: {
        explanationStyle:
          parsed.preferences?.explanationStyle ?? "concise",
        ...parsed.preferences,
      },
      specialChannels: parsed.specialChannels ?? {},
      vocabulary: parsed.vocabulary ?? {},
      updatedAt: parsed.updatedAt ?? new Date().toISOString(),
    };

    return merged;
  } catch (err) {
    logger.error("Failed to load group settings, falling back to defaults", {
      err,
      groupChatId,
    });
    return defaultGroupSettings(groupChatId);
  }
}

export function saveGroupSettings(
  groupChatId: string,
  settings: GroupSettings
): void {
  const file = settingsPath(groupChatId);
  const tmp = `${file}.tmp`;
  const withTimestamp: GroupSettings = {
    ...settings,
    groupChatId,
    updatedAt: new Date().toISOString(),
  };

  try {
    fs.writeFileSync(tmp, JSON.stringify(withTimestamp, null, 2), "utf8");
    fs.renameSync(tmp, file);
  } catch (err) {
    logger.error("Failed to save group settings", { err, groupChatId });
  }
}

/**
 * Update a group's vocabulary memory with exposures to the given tokens.
 *
 * We treat a "newly visible" token (revealed via inline hints) as one
 * exposure event for that word.
 */
export function updateVocabularyWithTokens(
  settings: GroupSettings,
  tokens: TokenInfo[]
): GroupSettings {
  if (!tokens.length) return settings;

  const now = new Date().toISOString();
  if (!settings.vocabulary) {
    settings.vocabulary = {};
  }

  for (const token of tokens) {
    const key = `${token.surface}|${token.reading}`;
    const baseDifficulty = token.difficultyRank ?? 0;
    const existing = settings.vocabulary[key];

    if (!existing) {
      settings.vocabulary[key] = {
        surface: token.surface,
        reading: token.reading,
        gloss: token.gloss,
        seenCount: 1,
        lastSeenAt: now,
        lastDifficulty: baseDifficulty,
        avgDifficulty: baseDifficulty,
      };
    } else {
      const seenCount = existing.seenCount + 1;
      const avgDifficulty =
        (existing.avgDifficulty * existing.seenCount + baseDifficulty) /
        seenCount;

      settings.vocabulary[key] = {
        ...existing,
        seenCount,
        lastSeenAt: now,
        lastDifficulty: baseDifficulty,
        avgDifficulty,
      };
    }
  }

  return settings;
}


