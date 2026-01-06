import { Message } from "node-telegram-bot-api";
import { logger } from "../logging/logger";
import { loadGroupSettings, saveGroupSettings, SpecialChannelKind } from "../state/settings";
import { sendMessage } from "../telegram/client";

function parseKeyValueArgs(args: string[]): Record<string, string> {
  const result: Record<string, string> = {};
  for (const token of args) {
    const trimmed = token.trim();
    if (!trimmed) continue;
    const eqIndex = trimmed.indexOf("=");
    if (eqIndex === -1) continue;
    const key = trimmed.slice(0, eqIndex).trim().toLowerCase();
    const value = trimmed.slice(eqIndex + 1).trim();
    if (!key || !value) continue;
    result[key] = value;
  }
  return result;
}

function parseSpecialChannelKind(raw: string): SpecialChannelKind {
  const lowered = raw.toLowerCase();
  if (lowered === "reading") return "reading";
  if (lowered === "questions" || lowered === "qa") return "questions";
  if (lowered === "settings") return "settings";
  if (lowered === "announcements" || lowered === "news") return "announcements";
  return "other";
}

function renderSettingsSummary(groupChatId: string) {
  const settings = loadGroupSettings(groupChatId);
  const specialChannelsLines =
    Object.keys(settings.specialChannels).length === 0
      ? ["  (none yet)"]
      : Object.entries(settings.specialChannels).map(
          ([topicId, kind]) => `  - ${topicId}: ${kind}`
        );

  return [
    "Current settings for this group:",
    `- originLanguage: ${settings.originLanguage}`,
    `- preferences.explanationStyle: ${
      settings.preferences.explanationStyle ?? "concise"
    }`,
    `- preferences.defaultHintsPerReveal: ${
      settings.preferences.defaultHintsPerReveal ?? "auto"
    }`,
    "- specialChannels:",
    ...specialChannelsLines,
    "",
    "Update examples (run these in the *default* channel/thread):",
    "`/settings origin=de`",
    "`/settings origin=fr hints=3`",
    "`/settings channel_reading=59`",
    "`/settings channel_questions=228`",
  ].join("\n");
}

export async function handleSettingsCommand(msg: Message) {
  if (!msg.chat || msg.chat.type !== "supergroup") return;

  const text = msg.text?.trim() ?? "";
  const groupChatId = String(msg.chat.id);
  const topicId =
    msg.message_thread_id !== undefined
      ? String(msg.message_thread_id)
      : "default";

  // We only allow settings to be edited from the default channel,
  // so configuration stays in one obvious place.
  if (topicId !== "default") {
    await sendMessage(
      msg.chat.id,
      "Please configure settings in the default channel for this group.\nGo to the main chat (no topic) and run `/settings` there.",
      msg.message_thread_id !== undefined
        ? { message_thread_id: msg.message_thread_id }
        : undefined
    );
    return;
  }

  const parts = text.split(/\s+/);
  // parts[0] is "/settings" or "/settings@BotName"
  const args = parts.slice(1);

  if (args.length === 0) {
    const summary = renderSettingsSummary(groupChatId);
    await sendMessage(msg.chat.id, summary);
    return;
  }

  const kv = parseKeyValueArgs(args);
  const settings = loadGroupSettings(groupChatId);
  let changed = false;

  if (kv.origin || kv.origin_language || kv.native) {
    const raw =
      kv.origin ?? kv.origin_language ?? kv.native ?? settings.originLanguage;
    const cleaned = raw.trim();
    if (cleaned && cleaned !== settings.originLanguage) {
      logger.info("Updating originLanguage for group", {
        groupChatId,
        from: settings.originLanguage,
        to: cleaned,
      });
      settings.originLanguage = cleaned;
      changed = true;
    }
  }

  if (kv.explanation || kv.explanation_style) {
    const raw = (kv.explanation ?? kv.explanation_style).toLowerCase();
    const mapped =
      raw === "detailed" || raw === "long"
        ? "detailed"
        : raw === "concise" || raw === "short"
        ? "concise"
        : undefined;
    if (mapped && mapped !== settings.preferences.explanationStyle) {
      settings.preferences.explanationStyle = mapped;
      changed = true;
    }
  }

  if (kv.hints || kv.default_hints) {
    const raw = kv.hints ?? kv.default_hints;
    const parsed = Number.parseInt(raw, 10);
    if (!Number.isNaN(parsed) && parsed > 0 && parsed < 10) {
      settings.preferences.defaultHintsPerReveal = parsed;
      changed = true;
    }
  }

  // Map a few convenient aliases into special channel kinds.
  const specialMappings: Array<{ key: string; kind: SpecialChannelKind }> = [
    { key: "channel_reading", kind: "reading" },
    { key: "channel_questions", kind: "questions" },
    { key: "channel_settings", kind: "settings" },
    { key: "channel_announcements", kind: "announcements" },
  ];

  for (const { key, kind } of specialMappings) {
    const rawTopicId = kv[key];
    if (!rawTopicId) continue;
    const trimmed = rawTopicId.trim();
    if (!trimmed) continue;
    if (settings.specialChannels[trimmed] !== kind) {
      settings.specialChannels[trimmed] = kind;
      changed = true;
    }
  }

  // Generic way to set a special channel: special_<kind>=<topicId>
  for (const [key, value] of Object.entries(kv)) {
    if (!key.startsWith("special_")) continue;
    const kindRaw = key.slice("special_".length);
    const topicIdValue = value.trim();
    if (!topicIdValue) continue;
    const kind = parseSpecialChannelKind(kindRaw);
    if (settings.specialChannels[topicIdValue] !== kind) {
      settings.specialChannels[topicIdValue] = kind;
      changed = true;
    }
  }

  if (changed) {
    saveGroupSettings(groupChatId, settings);
  }

  const summary = renderSettingsSummary(groupChatId);
  const prefix = changed
    ? "Updated settings for this group.\n\n"
    : "No valid changes were detected.\n\n";

  await sendMessage(
    msg.chat.id,
    `${prefix}${summary}`
  );
}


