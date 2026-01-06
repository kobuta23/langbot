import fs from "fs";
import path from "path";
import { config } from "../config/env";
import { logger } from "../logging/logger";
import { TopicState, SentenceRef } from "./types";

function topicPath(groupChatId: string, topicId: string): string {
  const dir = path.join(config.stateDir, groupChatId);
  if (!fs.existsSync(dir)) {
    fs.mkdirSync(dir, { recursive: true });
  }
  return path.join(dir, `${topicId}.json`);
}

export function loadTopicState(
  groupChatId: string,
  topicId: string
): TopicState | null {
  const file = topicPath(groupChatId, topicId);
  if (!fs.existsSync(file)) {
    return null;
  }
  try {
    const raw = fs.readFileSync(file, "utf8");
    return JSON.parse(raw) as TopicState;
  } catch (err) {
    logger.error("Failed to load topic state", { err, groupChatId, topicId });
    return null;
  }
}

export function saveTopicState(
  groupChatId: string,
  topicId: string,
  state: TopicState
): void {
  const file = topicPath(groupChatId, topicId);
  const tmp = `${file}.tmp`;
  try {
    fs.writeFileSync(tmp, JSON.stringify(state, null, 2), "utf8");
    fs.renameSync(tmp, file);
  } catch (err) {
    logger.error("Failed to save topic state", { err, groupChatId, topicId });
  }
}

export function updateTopicState(
  groupChatId: string,
  topicId: string,
  updater: (state: TopicState) => TopicState
): TopicState | null {
  const current = loadTopicState(groupChatId, topicId);
  if (!current) return null;
  const updated = updater(current);
  saveTopicState(groupChatId, topicId, updated);
  return updated;
}

export function archiveTopicState(groupChatId: string, topicId: string): void {
  const file = topicPath(groupChatId, topicId);
  if (!fs.existsSync(file)) return;

  const dir = path.join(config.stateDir, groupChatId, "archive");
  if (!fs.existsSync(dir)) {
    fs.mkdirSync(dir, { recursive: true });
  }

  const timestamp = new Date().toISOString().replace(/[:.]/g, "-");
  const archiveFile = path.join(dir, `${topicId}-${timestamp}.json`);

  try {
    fs.renameSync(file, archiveFile);
  } catch (err) {
    logger.error("Failed to archive topic state", {
      err,
      groupChatId,
      topicId,
    });
  }
}

export function getCurrentSentenceRef(state: TopicState): SentenceRef {
  return {
    sentenceIndex: state.readingState.activeSentenceIndex,
  };
}

export function setCurrentSentenceRef(
  state: TopicState,
  ref: SentenceRef
): TopicState {
  return {
    ...state,
    readingState: {
      activeSentenceIndex: ref.sentenceIndex,
    },
  };
}


