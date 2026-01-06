## Langbot – State, JSON Schema, and AI Responsibilities

This document specifies:

- Where and how state is stored on disk.
- The approximate JSON structure per article/topic.
- What the AI is responsible for, and what the bot does deterministically.

---

### 1. State layout on disk

- **Root state directory**: `state/`
- **Per-group, per-topic files**:

```text
state/
  {group-chat-id}/
    {topic-id}.json
```

- **Keys**:
  - `{group-chat-id}`: Telegram supergroup chat ID (e.g., `-1001234567890`).
  - `{topic-id}`: Telegram topic/thread ID within that group (e.g., `42`).

Each `{topic-id}.json` represents **exactly one article** and all annotations for that topic.

---

### 2. JSON structure (conceptual)

This is a **conceptual schema**, not a strict implementation contract. It should be easy to adapt as we learn.

```json
{
  "metadata": {
    "group_chat_id": "string",
    "topic_id": "string",
    "language": "ja",
    "learner_language": "en",
    "created_at": "ISO-8601",
    "source_title": "optional",
    "source_type": "ai_generated", 
    "source_mode": "ai_topic_prompt",
    "source_input": "e.g. 'Explain Japanese summer festivals'",
    "source_notes": "optional"
  },
  "original_text": "full original article text",

  "paragraphs": [
    {
      "id": "p0",
      "index": 0,
      "sentences": [
        {
          "id": "p0s0",
          "index": 0,
          "raw": "日本語の文…",
          "telegram": {
            "message_id": 12345
          },
          "tokens": [
            {
              "surface": "成功",
              "reading": "せいこう",
              "gloss": "success",
              "difficulty_rank": 0.9,
              "kind": "content" 
            }
            // more tokens...
          ],
          "annotations": {
            "revealed_levels": {
              "max_difficulty_shown": 0.5
            },
            "word_translations_shown": true,
            "full_translation": {
              "shown": false,
              "text": "The English translation of the sentence."
            },
            "grammar_explanation": {
              "shown": false,
              "text": "Short bullet-style explanation."
            }
          },
          "progress": {
            "completed": false
          }
        }
        // more sentences...
      ]
    }
    // more paragraphs...
  ],

  "reading_state": {
    "active_paragraph_index": 0,
    "active_sentence_index": 0
  }
}
```

**Notes**:

- **difficulty_rank**:
  - Float in `(0, 1]` where higher means “harder”.
  - `+` button logic can reveal tokens in descending difficulty order, tracking the current threshold in `annotations.revealed_levels.max_difficulty_shown`.
- **telegram.message_id**:
  - Used to map state back to real messages for edits and reactions.
- **progress.completed**:
  - Mirrors the presence of a heart reaction, but is driven by updates from Telegram (reaction events).

---

### 3. Bot vs AI responsibilities

#### 3.1. AI responsibilities

The AI should handle **all language intelligence**. Main tasks:

- **GenerateAndSegmentArticle** (V0 primary path):
  - **Input**:
    - A user topic or question in English (e.g., “I want to read about Japanese castles”).
    - Target language (`ja`) and learner language (`en`).
  - **Output**:
    - A long-form Japanese text (multi-paragraph) tailored to the topic.
    - Paragraph and sentence boundaries.
    - For each sentence, a token list with:
      - `surface` (original text piece).
      - `reading` (furigana-style reading, in romaji or kana).
      - `gloss` (very short English gloss).
      - `difficulty_rank` (relative difficulty).

- **SegmentArticle** (future for URL/pasted text):
  - **Input**:
    - Full article text.
    - Language (`ja`).
    - Learner language (`en`).
  - **Output**:
    - Paragraphs and sentences.
    - For each sentence, a token list with:
      - `surface` (original text piece).
      - `reading` (furigana-style reading, in romaji or kana).
      - `gloss` (very short English gloss).
      - `difficulty_rank` (relative difficulty).
  - Used once at article ingestion to build the initial JSON.

- **GenerateFullTranslation**:
  - **Input**:
    - One sentence’s raw text.
    - (Optionally) its token list.
  - **Output**:
    - A concise English translation matching the style: `[*english text*]`.
  - Called when the user taps `star + circular arrow` for a sentence.

- **GenerateGrammarExplanation**:
  - **Input**:
    - A sentence (and optionally its translation).
  - **Output**:
    - A short explanation formatted conceptually as:
      1. Simple sentence structure analysis.
      2. Explanation of important expressions/forms that might be unknown.
  - The bot will later render this in italics, with line breaks, appended to the sentence message.

- **AnswerQuestion**:
  - **Input**:
    - The last paragraph (as Japanese text).
    - Optional highlighted sentence (if user replied to a specific message).
    - The user’s question (in English).
  - **Output**:
    - A very concise, didactic answer (no emojis, no fluff).
  - Called whenever the user asks a free-form question.

#### 3.2. Bot (deterministic) responsibilities

- **State management**:
  - Create new JSON file per `{group-chat-id}/{topic-id}` on new article.
  - Load and update JSON on each interaction.

- **Reveal logic**:
  - For `+`:
    - Look at tokens, ordered by `difficulty_rank` (descending).
    - Determine which tokens are **not yet revealed** but are next hardest.
    - Update the sentence text inline to include new hints:
      - `成功「せいこう・*success*」`.
    - Update `annotations.revealed_levels.max_difficulty_shown`.
  - For `-`:
    - Remove the last “layer” of revealed tokens from the text.
    - Decrease the stored `max_difficulty_shown`.

- **Message rendering**:
  - Always **edit** the existing message instead of posting new duplicates.
  - Maintain consistent formatting:
    - Base Japanese sentence.
    - Inline word hints using the bracket format.
    - Optional blank line(s).
    - `[*english text*]`.
    - Optional italics section with grammar explanation.

- **Progress tracking**:
  - Interpret a **heart reaction** as “completed” for a sentence.
  - Update `progress.completed` and move button row to the next sentence.

- **Cleanup behavior**:
  - On cleanup button:
    - Identify and delete:
      - The user’s question message.
      - The bot’s answer message.
      - Any additional follow-up Q&A in the same ad-hoc thread (heuristic).
  - Do not change JSON structure; the article and annotations remain unchanged.

---

### 4. AI prompt contracts (high-level)

These are **not full prompt texts**, just structural contracts we can implement later.

- **SegmentArticle contract**:

  - System: “You are helping a reading assistant break Japanese texts into paragraphs, sentences, and words for a learner whose native language is English…”
  - User: Provide full text and instructions for the JSON-like structure expected.

- **GenerateFullTranslation contract**:

  - System: “Translate the following Japanese sentence into natural English in one sentence. Be concise and didactic…”
  - User: Provide single sentence text.

- **GenerateGrammarExplanation contract**:

  - System: “Explain the grammar of this sentence for an intermediate learner, in English, in 2–4 short bullet points…”
  - User: Provide Japanese sentence and its translation.

- **AnswerQuestion contract**:

  - System: “You are an assistant helping someone read Japanese. Answer questions about the text in a concise, clear way…”
  - User: Provide last paragraph, optional highlighted sentence, and the user’s question.

We will refine these into concrete prompts once we start implementing, but this is sufficient to understand the division of labor between bot and AI.


