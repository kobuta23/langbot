import { callChatCompletion, ChatMessage } from "./client";
import { SentenceState, TokenInfo, TopicState } from "../state/types";
import { logger } from "../logging/logger";
import { applyLexiconBaseDifficulty } from "../state/lexicon";
import { config } from "../config/env";

export interface GeneratedArticle {
  originalText: string;
  paragraphs: {
    sentences: {
      raw: string;
      tokens: TokenInfo[];
    }[];
  }[];
}

// Minimal shape of a vocabulary entry; we only care about how often
// a word has been seen so far (and optionally its average difficulty).
export type VocabularyMap = Record<
  string,
  {
    seenCount?: number;
    avgDifficulty?: number;
  }
>;

function chunkTextForSegmentation(
  text: string,
  maxChars: number
): string[] {
  const chunks: string[] = [];
  const paragraphs = text.split(/\n{2,}/);

  for (const para of paragraphs) {
    let remaining = para.trim();
    while (remaining.length > maxChars) {
      const slice = remaining.slice(0, maxChars);
      const lastBoundary = Math.max(
        slice.lastIndexOf("。"),
        slice.lastIndexOf("！"),
        slice.lastIndexOf("？"),
        slice.lastIndexOf("."),
        slice.lastIndexOf("!"),
        slice.lastIndexOf("?")
      );
      const cutAt = lastBoundary > 0 ? lastBoundary + 1 : maxChars;
      chunks.push(remaining.slice(0, cutAt).trim());
      remaining = remaining.slice(cutAt).trim();
    }
    if (remaining.length > 0) {
      chunks.push(remaining);
    }
  }

  return chunks;
}

async function segmentExistingTextChunk(params: {
  text: string;
  originLanguage?: string;
}): Promise<GeneratedArticle> {
  const originLanguage = params.originLanguage ?? "en";
  const messages: ChatMessage[] = [
    {
      role: "system",
      content:
        [
          "You are helping a Japanese reading assistant.",
          "",
          "Given an EXISTING Japanese text (a chunk of a longer article), break it into:",
          "- READING UNITS (each can be one or more phrases that belong together), and",
          "- word-level tokens.",
          "",
          "Tokenization rules:",
          "- Do NOT merge content words with case-marking particles.",
          "- Treat particles such as 「を」「に」「で」「が」「へ」「から」「まで」「と」「や」「も」「は」 as their OWN tokens, even if they are written immediately after a noun or verb.",
          "- In general, do not glue together multiple independent words into a single token; keep particles and main words separate so that grammar remains clear.",
          "",
          "Do NOT invent new content, do NOT omit sentences, and do NOT significantly rewrite the text.",
          "Respond ONLY with JSON.",
        ].join("\n"),
    },
    {
      role: "user",
      content: [
        "Here is a Japanese text chunk that the learner wants to read. Do not add or remove content; only segment it and tokenize it according to the rules above:",
        "",
        params.text,
        "",
        "Requirements:",
        "- Language: Japanese (ja-JP).",
        `- Audience: English-speaking learner with basic grammar knowledge. The learner's origin/native language is: ${originLanguage}.`,
        "- Style: keep the original tone; do not summarize.",
        "",
        "Return JSON with this shape (paragraphs can be used for rough grouping, but each sentence should be a self-contained reading unit). Do NOT include any difficulty scores:",
        "{",
        '  \"originalText\": \"full Japanese text (ideally matching the input)\",',
        '  \"paragraphs\": [',
        "    {",
        '      \"sentences\": [',
        "        {",
        '          \"raw\": \"Japanese sentence string\",',
        '          \"tokens\": [',
        "            {",
        '              \"surface\": \"成功\",',
        '              \"reading\": \"せいこう\",',
        '              \"gloss\": \"success\"',
        "            }",
        "          ]",
        "        }",
        "      ]",
        "    }",
        "  ]",
        "}",
      ].join("\n"),
    },
  ];

  const article = await callChatCompletion<GeneratedArticle>(messages, {
    model: config.veniceSegmentModel,
    responseFormat: {
      type: "json_schema",
      json_schema: {
        name: "segmented_article_chunk",
        strict: true,
        schema: {
          type: "object",
          additionalProperties: false,
          properties: {
            originalText: { type: "string" },
            paragraphs: {
              type: "array",
              items: {
                type: "object",
                additionalProperties: false,
                properties: {
                  sentences: {
                    type: "array",
                    items: {
                      type: "object",
                      additionalProperties: false,
                      properties: {
                        raw: { type: "string" },
                        tokens: {
                          type: "array",
                          items: {
                            type: "object",
                            additionalProperties: false,
                            properties: {
                              surface: { type: "string" },
                              reading: { type: "string" },
                              gloss: { type: "string" },
                            },
                            required: ["surface", "reading", "gloss"],
                          },
                        },
                      },
                      required: ["raw", "tokens"],
                    },
                  },
                },
                required: ["sentences"],
              },
            },
          },
          required: ["originalText", "paragraphs"],
        },
      },
    },
  });

  return article;
}

/**
 * Adjust per‑token difficulty across an article to account for repetition.
 *
 * - First occurrence of a surface form keeps its original difficulty.
 * - Subsequent occurrences are gradually down‑weighted so that they are
 *   less likely to be prioritized for inline hints.
 *
 * This is intentionally a soft adjustment so that the model's notion of
 * absolute difficulty is still respected.
 */
function applyRepetitionAwareDifficulty(article: GeneratedArticle): void {
  // Track how many times we've seen each surface form so far while
  // walking the article in reading order.
  const seenCounts = new Map<string, number>();

  const adjust = (base: number, occurrenceIndex: number): number => {
    if (occurrenceIndex <= 1) return base;

    // Simple decay: each repeat reduces effective difficulty.
    // 2nd time → 0.8x, 3rd → 0.8^2, etc., but never below 40% of base.
    const decayPerRepeat = 0.8;
    const repeats = occurrenceIndex - 1;
    const factor = Math.max(0.4, Math.pow(decayPerRepeat, repeats));

    const adjusted = base * factor;
    // Clamp to [0, 1] just to be safe.
    if (adjusted < 0) return 0;
    if (adjusted > 1) return 1;
    return adjusted;
  };

  for (const p of article.paragraphs) {
    for (const s of p.sentences) {
      for (const token of s.tokens) {
        const key = token.surface;
        const prev = seenCounts.get(key) ?? 0;
        const occurrenceIndex = prev + 1;
        seenCounts.set(key, occurrenceIndex);

        token.difficultyRank = adjust(token.difficultyRank, occurrenceIndex);
      }
    }
  }
}

/**
 * Adjust difficulty based on long‑term, cross‑text vocabulary memory.
 *
 * Words that the group has seen many times are treated as relatively
 * easier, so their difficulty is softly down‑weighted.
 */
export function applyVocabularyDifficulty(
  article: GeneratedArticle,
  vocabulary: VocabularyMap | undefined
): void {
  if (!vocabulary) return;

  const clamp01 = (v: number) => {
    if (v < 0) return 0;
    if (v > 1) return 1;
    return v;
  };

  const adjust = (
    base: number,
    entry: { seenCount?: number; avgDifficulty?: number }
  ): number => {
    const seen = entry.seenCount ?? 0;
    if (seen <= 0) {
      // No prior memory; keep the model's difficulty as-is.
      return base;
    }

    // The more often this word has been seen in inline hints, the more
    // confident we are that it should feel easier next time.
    //
    // Example: factor ~= 0.9^seen, but never below 0.5 so even very
    // common "known" words still retain some difficulty signal.
    const capped = Math.min(seen, 10);
    const factor = Math.max(0.5, Math.pow(0.9, capped));
    return clamp01(base * factor);
  };

  for (const p of article.paragraphs) {
    for (const s of p.sentences) {
      for (const token of s.tokens) {
        const key = `${token.surface}|${token.reading}`;
        const entry = vocabulary[key];
        if (!entry) continue;

        token.difficultyRank = adjust(token.difficultyRank, entry);
      }
    }
  }
}

export async function segmentExistingText(params: {
  text: string;
  /**
   * Optional ISO-639-1 code for the learner's origin language.
   * This is primarily contextual; glosses and explanations remain in English.
   */
  originLanguage?: string;
}): Promise<GeneratedArticle> {
  const originLanguage = params.originLanguage ?? "en";
  const MAX_CHARS = 400;

  const text = params.text;
  const chunks =
    text.length > MAX_CHARS
      ? chunkTextForSegmentation(text, MAX_CHARS)
      : [text];

  logger.info("segmentExistingText: chunking input", {
    totalLength: text.length,
    chunkCount: chunks.length,
    maxChars: MAX_CHARS,
  });

  const perChunkArticles: GeneratedArticle[] = [];
  for (const [index, chunk] of chunks.entries()) {
    logger.info("segmentExistingText: processing chunk", {
      index,
      length: chunk.length,
    });
    const article = await segmentExistingTextChunk({
      text: chunk,
      originLanguage,
    });
    perChunkArticles.push(article);
  }

  const merged: GeneratedArticle = {
    originalText: perChunkArticles.map((a) => a.originalText).join("\n"),
    paragraphs: [],
  };

  for (const a of perChunkArticles) {
    merged.paragraphs.push(...a.paragraphs);
  }

  // Attach baseline difficulty scores using the global lexicon before
  // applying any per-text repetition adjustments.
  applyLexiconBaseDifficulty(merged);

  // Post‑process the article so that difficulty takes word repetition
  // within the text into account.
  applyRepetitionAwareDifficulty(merged);

  return merged;
}

export async function extractUrlArticleText(params: {
  url: string;
  /**
   * Optional ISO-639-1 code for the learner's origin language.
   * This is primarily contextual; glosses and explanations remain in English.
   */
  originLanguage?: string;
}): Promise<string> {
  const originLanguage = params.originLanguage ?? "en";

  logger.info("Venice URL scrape: starting extractUrlArticleText", {
    url: params.url,
    originLanguage,
  });

  const messages: ChatMessage[] = [
    {
      role: "system",
      content:
        "You are helping a Japanese reading assistant. Venice will scrape any URLs in the conversation and provide their content to you in context. Using ONLY the scraped page content, extract the main Japanese article text as a single plain-text string, without any translation, explanation, or summarization. Respond ONLY with JSON: { \"text\": \"...\" }.",
    },
    {
      role: "user",
      content: [
        "Use the scraped content from this URL as your source:",
        params.url,
        "",
        "From that page:",
        "- Extract the main Japanese article text that a learner would want to read.",
        "- Ignore navigation menus, headers, footers, ads, comments, and other boilerplate.",
        "- Do not translate, do not summarize; keep the Japanese text as-is, apart from trimming obvious boilerplate.",
        "",
        `Learner origin language (context only): ${originLanguage}`,
      ].join("\n"),
    },
  ];

  const result = await callChatCompletion<{ text: string }>(messages, {
    veniceParameters: {
      // Enable Venice web scraping so the model sees the page content.
      // See: https://venice.ai/blog/web-scraping-live-on-venice-turn-any-url-into-ai-context
      enable_web_scraping: true,
    },
    responseFormat: {
      type: "json_schema",
      json_schema: {
        name: "scraped_article_text",
        strict: true,
        schema: {
          type: "object",
          additionalProperties: false,
          properties: {
            text: { type: "string" },
          },
          required: ["text"],
        },
      },
    },
  });

  logger.info("Venice URL scrape: completed extractUrlArticleText", {
    url: params.url,
    originLanguage,
    textLength: result.text?.length ?? 0,
  });

  return result.text;
}

export async function segmentUrlContent(params: {
  url: string;
  /**
   * Optional ISO-639-1 code for the learner's origin language.
   * This is primarily contextual; glosses and explanations remain in English.
   */
  originLanguage?: string;
}): Promise<GeneratedArticle> {
  const originLanguage = params.originLanguage ?? "en";

  // Step 1: use Venice web scraping to extract the main Japanese article text.
  const extractedText = await extractUrlArticleText({
    url: params.url,
    originLanguage,
  });

  logger.info("Venice URL segmentation: starting segmentExistingText", {
    url: params.url,
    originLanguage,
    extractedTextLength: extractedText.length,
    extractedTextPreview: extractedText.slice(0, 200),
  });

  // Step 2: run our existing segmentation pipeline on the plain text, which
  // already applies repetition-aware difficulty normalization.
  const article = await segmentExistingText({
    text: extractedText,
    originLanguage,
  });

  return article;
}

export async function generateAndSegmentArticle(params: {
  topicPrompt: string;
  /**
   * Optional ISO-639-1 code for the learner's origin language.
   * This is primarily contextual; glosses and explanations remain in English.
   */
  originLanguage?: string;
}): Promise<GeneratedArticle> {
  const originLanguage = params.originLanguage ?? "en";
  const messages: ChatMessage[] = [
    {
      role: "system",
      content:
        [
          "You are helping a Japanese reading assistant.",
          "",
          "First, generate a long-form Japanese text for an English-speaking learner.",
          "Then break it into:",
          "- READING UNITS (each can be one or more phrases that belong together), and",
          "- word-level tokens.",
          "",
          "Tokenization rules:",
          "- Do NOT merge content words with case-marking particles.",
          "- Treat particles such as 「を」「に」「で」「が」「へ」「から」「まで」「と」「や」「も」「は」 as their OWN tokens, even if they are written immediately after a noun or verb.",
          "- In general, do not glue together multiple independent words into a single token; keep particles and main words separate so that grammar remains clear.",
          "",
          "Respond ONLY with JSON.",
        ].join("\n"),
    },
    {
      role: "user",
      content: [
        "Topic or question (in English):",
        params.topicPrompt,
        "",
        "Requirements:",
        "- Language: Japanese (ja-JP).",
        `- Audience: English-speaking learner with basic grammar knowledge. The learner's origin/native language is: ${originLanguage}.`,
        "- Style: explanatory, didactic, not too formal, no emojis.",
        "- Length: a few paragraphs, enough to feel like an article, but not extremely long.",
        "",
        "Return JSON with this shape (paragraphs can be used for rough grouping, but each sentence should be a self-contained reading unit). Do NOT include any difficulty scores:",
        "{",
        '  \"originalText\": \"full Japanese text\",',
        '  \"paragraphs\": [',
        "    {",
        '      \"sentences\": [',
        "        {",
        '          \"raw\": \"Japanese sentence string\",',
        '          \"tokens\": [',
        "            {",
        '              \"surface\": \"成功\",',
        '              \"reading\": \"せいこう\",',
        '              \"gloss\": \"success\"',
        "            }",
        "          ]",
        "        }",
        "      ]",
        "    }",
        "  ]",
        "}",
      ].join("\n"),
    },
  ];

  const article = await callChatCompletion<GeneratedArticle>(messages, {
    responseFormat: {
      type: "json_schema",
      json_schema: {
        name: "generated_article",
        strict: true,
        schema: {
          type: "object",
          additionalProperties: false,
          properties: {
            originalText: { type: "string" },
            paragraphs: {
              type: "array",
              items: {
                type: "object",
                additionalProperties: false,
                properties: {
                  sentences: {
                    type: "array",
                    items: {
                      type: "object",
                      additionalProperties: false,
                      properties: {
                        raw: { type: "string" },
                        tokens: {
                          type: "array",
                          items: {
                            type: "object",
                            additionalProperties: false,
                            properties: {
                              surface: { type: "string" },
                              reading: { type: "string" },
                              gloss: { type: "string" },
                            },
                            required: ["surface", "reading", "gloss"],
                          },
                        },
                      },
                      required: ["raw", "tokens"],
                    },
                  },
                },
                required: ["sentences"],
              },
            },
          },
          required: ["originalText", "paragraphs"],
        },
      },
    },
  });

  // Normalize difficulty with respect to repetitions in the generated article.
  applyLexiconBaseDifficulty(article);

  // Normalize difficulty with respect to repetitions in the generated article.
  applyRepetitionAwareDifficulty(article);

  return article;
}

export async function generateFullTranslation(params: {
  sentence: string;
  originLanguage?: string;
}): Promise<string> {
  const originLanguage = params.originLanguage ?? "en";
  const messages: ChatMessage[] = [
    {
      role: "system",
      content:
        "Translate Japanese sentences into concise, natural English for an English learner. Respond ONLY with a JSON object: { \"translation\": \"...\" }.",
    },
    {
      role: "user",
      content: [
        "Sentence:",
        params.sentence,
        "",
        `Learner origin language (context only, still answer in English): ${originLanguage}`,
      ].join("\n"),
    },
  ];

  const result = await callChatCompletion<{ translation: string }>(messages, {
    temperature: 0.2,
    responseFormat: {
      type: "json_schema",
      json_schema: {
        name: "sentence_translation",
        strict: true,
        schema: {
          type: "object",
          additionalProperties: false,
          properties: {
            translation: { type: "string" },
          },
          required: ["translation"],
        },
      },
    },
  });
  return result.translation;
}

export async function generateGrammarExplanation(params: {
  sentence: string;
  translation: string;
  originLanguage?: string;
}): Promise<string> {
  const originLanguage = params.originLanguage ?? "en";
  const messages: ChatMessage[] = [
    {
      role: "system",
      content:
        "Explain Japanese grammar for intermediate learners in very concise English. Respond ONLY with JSON: { \"explanation\": \"...\" }.\nUse 2-4 short bullet points or lines.",
    },
    {
      role: "user",
      content: [
        "Japanese sentence:",
        params.sentence,
        "",
        "English translation:",
        params.translation,
        "",
        `Learner origin language (context only, still answer in English): ${originLanguage}`,
      ].join("\n"),
    },
  ];

  const result = await callChatCompletion<{ explanation: string }>(messages, {
    temperature: 0.3,
    responseFormat: {
      type: "json_schema",
      json_schema: {
        name: "grammar_explanation",
        strict: true,
        schema: {
          type: "object",
          additionalProperties: false,
          properties: {
            explanation: { type: "string" },
          },
          required: ["explanation"],
        },
      },
    },
  });
  return result.explanation;
}

export async function answerQuestion(params: {
  originalText: string;
  paragraph: string;
  highlightedSentence?: string;
  question: string;
  originLanguage?: string;
}): Promise<string> {
  const originLanguage = params.originLanguage ?? "en";
  const messages: ChatMessage[] = [
    {
      role: "system",
      content:
        "You help an English speaker read Japanese. Answer questions about the text briefly and clearly. No emojis; be didactic and low-verbosity. Respond ONLY with JSON: { \"answer\": \"...\" }. The user's question might be about the content itself, or it might be about the grammar/syntax or vocabulary. Attempt to answer the question in the context of the original text, but if the question is not about the original text, you can answer it in a general way.",
    },
    {
      role: "user",
      content: [
        "full original text:",
        params.originalText,
        "",
        "Last few sentences of the original text:",
        params.paragraph,
        "",
        params.highlightedSentence
          ? `Highlighted sentence:\n${params.highlightedSentence}\n`
          : "",
        "Learner question (in English):",
        params.question,
        "",
        `Learner origin language: ${originLanguage}`,
      ].join("\n"),
    },
  ];

  const result = await callChatCompletion<{ answer: string }>(messages, {
    temperature: 0.3,
    responseFormat: {
      type: "json_schema",
      json_schema: {
        name: "qa_answer",
        strict: true,
        schema: {
          type: "object",
          additionalProperties: false,
          properties: {
            answer: { type: "string" },
          },
          required: ["answer"],
        },
      },
    },
  });
  return result.answer;
}

// Helper to convert AI article into TopicState pieces (used by flows).
export function articleToTopicState(args: {
  article: GeneratedArticle;
  groupChatId: string;
  topicId: string;
  sourceInput: string;
  sourceType?: TopicState["metadata"]["sourceType"];
  sourceMode?: TopicState["metadata"]["sourceMode"];
  learnerLanguage?: TopicState["metadata"]["learnerLanguage"];
}): TopicState {
  const {
    article,
    groupChatId,
    topicId,
    sourceInput,
    sourceType,
    sourceMode,
    learnerLanguage,
  } = args;

  const sentences: SentenceState[] = [];

  article.paragraphs.forEach((p, pIndex) => {
    p.sentences.forEach((s, sIndex) => {
      sentences.push({
        id: `p${pIndex}s${sIndex}`,
        index: sentences.length,
        raw: s.raw,
        telegram: {
          messageId: null,
        },
        tokens: s.tokens,
        annotations: {
          revealedLevels: { maxDifficultyShown: null },
          wordTranslationsShown: false,
          fullTranslation: { shown: false, text: null },
          grammarExplanation: { shown: false, text: null },
        },
        progress: {
          completed: false,
        },
      });
    });
  });

  const state: TopicState = {
    metadata: {
      groupChatId,
      topicId,
      language: "ja",
      learnerLanguage: learnerLanguage ?? "en",
      createdAt: new Date().toISOString(),
      sourceType: sourceType ?? "ai_generated",
      sourceMode: sourceMode ?? "ai_topic_prompt",
      sourceInput,
    },
    originalText: article.originalText,
    sentences,
    readingState: {
      activeSentenceIndex: 0,
    },
  };

  return state;
}


