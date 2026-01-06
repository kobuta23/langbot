## Langbot – System Overview

### 1. Goal & scope

- **Goal**: Help an English-speaking learner read long-form Japanese by feeding them text in small, annotated chunks, with just-enough assistance on demand.
- **V0 scope**:
  - Telegram-based experience using **supergroups + topics**.
  - Japanese only, English explanations.
  - One text “thread” per topic.
  - Minimal persistence via JSON files on disk.
  - AI handles all language understanding, difficulty estimation, explanations, and (in V0) **text generation**.

### 1.1. Source of text

We support multiple conceptual “source modes” for the article/text:

- **Mode A – AI-generated (V0 priority)**:
  - User gives Langbot a **topic or question**.
  - Bot asks AI to generate a long-form Japanese text about that topic, at a suitable difficulty level.
  - This generated text becomes the `original_text` stored in the JSON and is then segmented/annotated as usual.

- **Mode B – URL (future)**:
  - User sends a link to an article.
  - Bot fetches and extracts the text, stores it as `original_text`, then segments/annotates it.
  - This avoids Telegram message-length limits for pasted content.

- **Mode C – Short pasted text (future / small texts)**:
  - For shorter texts that fit within Telegram limits, user can still paste directly.
  - The pasted content is treated as `original_text` for ingestion.

For **V0**, we focus on **Mode A (AI-generated text)** and design everything so Mode B/C can be added later without changing the reading UX.

### 2. User & environment

- **User**: English speaker learning Japanese, comfortable with basic grammar, mainly needs vocabulary and occasional grammar help.
- **Chat setup**:
  - User creates a **Telegram supergroup**.
  - User adds Langbot and promotes it to **admin** (needed for cleanup/deletes).
  - User creates **topics** inside the group for specific reading threads (articles, books, etc.).
  - Within each topic, interaction is effectively **1:1** between user and Langbot, but using group infrastructure.

### 3. High-level architecture

Key components:

- **Telegram client (User)**: Sends articles, reactions, button clicks, replies, and questions.
- **Telegram Bot (Langbot)**:
  - Uses **long polling** to receive updates.
  - Sends messages (sentences), edits messages in place, and deletes messages for cleanup.
  - Maintains minimal per-topic state via JSON.
- **AI Provider (LLM)**:
  - Segments articles into paragraphs & sentences.
  - Assigns per-word difficulty and provides transliteration + gloss.
  - Provides full-sentence translations and grammar explanations.
  - Answers user questions given recent context.
- **Filesystem state store**:
  - Stores JSON files at `state/{group-chat-id}/{topic-id}.json`.
  - Holds original text, paragraph/sentence structure, token-level annotations, and done state.

High-level component diagram:

```mermaid
flowchart LR
    U[User] -->|Messages / Buttons| TG[Telegram Servers]
    TG -->|Updates| B[Langbot Bot]
    B -->|Annotate / Explain| AI[AI Provider]
    AI --> B
    B -->|JSON read/write| FS[Filesystem\nstate file]
    B -->|Messages / Edits| TG
```


### 4. Interaction principles

- **Inline-first**:
  - Each **sentence** is its own Telegram message.
  - All help (readings, word translations, full-sentence translation, grammar explanation) is rendered by **editing the same message**, not by adding new message copies.
  - Final experience: user can scroll back and read the entire article as a mostly clean text with inline hints.

- **On-demand help**:
  - Default assumption: user can read everything.
  - No help is shown until the user **clicks a button** or **asks a question**.
  - Help escalates gradually: readings for hardest words → more words → word translations → full-sentence translation → grammar breakdown.

- **Minimal state**:
  - Persistent state is limited to per-topic JSON files.
  - No analytics/telemetry or long-term history beyond what is needed to:
    - Resume an article.
    - Track paragraph/sentence structure and which tokens/helps have been revealed.

### 5. Core features (V0)

- **Text creation & ingestion**:
  - User provides a **topic or question** (e.g., “I want to read about Japanese festivals”).
  - Bot asks AI to:
    - Generate a multi-paragraph Japanese explanation/article about that topic.
    - Then split that generated text into paragraphs and sentences.
    - Assign per-word difficulty, transliteration, and gloss.
  - Bot stores the generated text and its structure in `state/{group-chat-id}/{topic-id}.json` as `original_text` + `paragraphs[]`.
  - Bot posts the first paragraph as a series of sentence messages, with buttons on exactly one active sentence at a time.

- **Reading flow**:
  - User reads the active sentence and, if needed, taps:
    - `+` to reveal readings for increasingly easier words.
    - `-` to hide previously revealed words (undo).
    - `circular arrow` to show translations for currently relevant words.
    - `star + circular arrow` to show a full-sentence translation (and unlock grammar explanation button).
  - User **double-taps** (heart reaction) a sentence to mark it as read:
    - Buttons are hidden on that sentence.
    - Buttons move to the next sentence in the current paragraph.
    - At the end of a paragraph, the next heart advances to the next paragraph.

- **Manual Q&A**:
  - User replies to a specific sentence (or sends a free-text message).
  - Bot interprets this as a question about the text, sends last paragraph + highlighted sentence + question to AI.
  - Bot returns a short, didactic answer.
  - A **cleanup button** lets the user remove non-article messages (questions/answers) to restore a clean reading view.

### 6. Constraints & non-goals for V0

- **Must**:
  - Use Telegram **long polling**.
  - Use **message edits** rather than duplicating content.
  - Treat AI as a black box for language intelligence; no custom NLP stack.
  - Keep outputs **succinct, didactic, no emojis, no unnecessary formalities**.

- **Out of scope for V0**:
  - Multi-language support beyond Japanese.
  - Multiple concurrent texts per user/topic (comes in V1).
  - Rich analytics or progress dashboards.


