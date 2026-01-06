export interface TokenInfo {
  surface: string;
  reading: string;
  gloss: string;
  difficultyRank: number; // 0..1, higher is harder
  kind?: "content" | "function";
}

export interface SentenceAnnotations {
  revealedLevels: {
    maxDifficultyShown: number | null;
  };
  wordTranslationsShown: boolean;
  fullTranslation: {
    shown: boolean;
    text: string | null;
  };
  grammarExplanation: {
    shown: boolean;
    text: string | null;
  };
}

export interface SentenceProgress {
  completed: boolean;
}

export interface SentenceState {
  id: string;
  index: number;
  raw: string;
  telegram: {
    messageId: number | null;
  };
  tokens: TokenInfo[];
  annotations: SentenceAnnotations;
  progress: SentenceProgress;
}

export interface TopicMetadata {
  groupChatId: string;
  topicId: string;
  language: "ja";
  learnerLanguage: "en";
  createdAt: string;
  sourceTitle?: string;
  sourceType: "ai_generated" | "article" | "other";
  sourceMode?: "ai_topic_prompt" | "url" | "paste";
  sourceInput?: string;
  sourceNotes?: string;
}

export interface ReadingState {
  activeSentenceIndex: number;
}

export interface TopicState {
  metadata: TopicMetadata;
  originalText: string;
  sentences: SentenceState[];
  readingState: ReadingState;
}

export interface SentenceRef {
  sentenceIndex: number;
}


