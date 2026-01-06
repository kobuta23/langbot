## Langbot – Technical Spec (Draft)

This document lists the **technical building blocks** of the Langbot Telegram bot and how they fit together.  
It focuses on **modularity and clear separation of concerns** so the codebase stays easy to understand and extend.

---

### 1. Stack & runtime

- **Runtime**:
  - Node.js (modern LTS) with **TypeScript** for type safety and clearer contracts.
  - Single process for V0.
- **Package manager**:
  - `pnpm` (per your preference).
- **Telegram integration**:
  - Telegram Bot API over HTTPS using **long polling**.
  - Light wrapper library (e.g. `node-telegram-bot-api` or similar) **or** a minimal custom client; in either case, put all Telegram specifics behind a dedicated adapter module.
- **AI integration**:
  - HTTP client for LLM provider (OpenAI for now, but keep interface provider-agnostic).
  - Use a small, well-typed client module so swapping providers is straightforward.
- **Storage**:
  - Local filesystem for `state/{group-chat-id}/{topic-id}.json`.
  - No database in V0.

---

### 2. High-level module layout

Suggested top-level domains (folders/modules):

- **`telegram/`** – all interaction with Telegram’s API.
- **`flows/`** – orchestrates user flows, state machines, and domain logic.
- **`state/`** – read/write JSON files and expose a clean state API.
- **`ai/`** – wrap all LLM calls and prompt logic.
- **`render/`** – convert between structured state and displayable Telegram message text/buttons.
- **`config/`** – environment, secrets, and configuration.
- **`logging/`** – minimal structured logging and error reporting.

Each of these can be further split into small, focused files.

---

### 3. `telegram/` – update handling & API adapter

**Goals**:
- Hide Telegram library details from the rest of the code.
- Provide a small set of domain-friendly events and actions.

**Key pieces**:

- `telegram/client`:
  - Wraps chosen Telegram library or raw HTTP calls.
  - Exposes functions like:

    ```ts
    sendMessage(params)
    editMessageText(params)
    editMessageReplyMarkup(params)
    deleteMessages(params)
    ```

- `telegram/updates`:
  - Implements **long polling** loop.
  - Normalizes raw `Update` objects into higher-level events:

    ```ts
    onTextMessage(handler)
    onButtonClick(handler)
    onReactionUpdate(handler)
    onTopicEvent(handler)
    ```

- `telegram/routers`:
  - Routes events to the appropriate **flow handler** in `flows/` based on:
    - Chat ID, topic ID.
    - Message type (command vs topic prompt vs question).
    - Callback data for buttons.

**Extension points**:
- New commands or features just register new handlers without touching the core polling loop.

---

### 4. `flows/` – domain logic & state machines

**Goals**:
- Keep “what happens when X” logic here, not in Telegram or AI adapters.
- Encapsulate the main flows described in `flows.md`.

**Core flow handlers** (each as a separate module/function):

- `flows/startOrAttachTextFlow`:
  - Triggered when:
    - A new topic is created, or
    - A user sends a “start reading” command + topic description.
  - Responsibilities:
    - Decide whether to **start a new text** or **resume existing**.
    - When starting new:
      - Call `ai.generateAndSegmentArticle`.
      - Call `state.createTopicState`.
      - Call `render.initialParagraphMessages` to post the first paragraph.

- `flows/annotationFlow`:
  - Handles button clicks (`+`, `-`, `circular arrow`, `star + circular arrow`, grammar explanation).
  - Responsibilities:
    - Load topic JSON from `state/`.
    - Decide the change to internal state (e.g., which tokens become visible).
    - Use `render` to build updated message text + reply markup.
    - Persist state back via `state.updateSentenceAnnotations`.

- `flows/progressFlow`:
  - Handles **heart reactions**:
    - Mark sentence as completed.
    - Move buttons to next sentence / paragraph.
  - Responsibilities:
    - Consult `reading_state.active_paragraph_index` and `active_sentence_index`.
    - Update these pointers.
    - Perform the required message edits.

- `flows/questionAnswerFlow`:
  - Handles free-text questions and replies to specific sentences.
  - Responsibilities:
    - Identify context paragraph + optional highlighted sentence from state.
    - Call `ai.answerQuestion`.
    - Post answer with a cleanup button.

- `flows/cleanupFlow`:
  - Handles cleanup button clicks.
  - Responsibilities:
    - Determine which messages to delete (question, answer, follow-ups).
    - Call `telegram/client.deleteMessages`.

**Extension points**:
- Adding a new type of help (e.g. “vocabulary quiz for this paragraph”) would be a new flow module using existing `state` + `ai` + `render` primitives.

---

### 5. `state/` – JSON persistence API

**Goals**:
- Keep filesystem details isolated.
- Provide a typed, intention-revealing API.

**Key functions (conceptual signatures)**:

```ts
loadTopicState(groupChatId, topicId): TopicState | null
createTopicState(groupChatId, topicId, initialState: TopicState): void
updateTopicState(groupChatId, topicId, updater: (state: TopicState) => TopicState): void

getCurrentSentence(state: TopicState): SentenceRef
setCurrentSentence(state: TopicState, paragraphIndex: number, sentenceIndex: number): TopicState

markSentenceCompleted(state: TopicState, ref: SentenceRef): TopicState
updateSentenceAnnotations(state: TopicState, ref: SentenceRef, changes): TopicState
```

**Implementation details**:
- One file per `{group-chat-id}/{topic-id}.json`.
- Ensure atomic writes (e.g., write to temp file then rename).
- Minimal validation (just enough to avoid corrupting state).

---

### 6. `ai/` – LLM client & prompt wrappers

**Goals**:
- Hide provider-specific details.
- Expose stable, domain-specific functions.

**Key functions** (aligned with `state-and-ai.md`):

```ts
generateAndSegmentArticle(input: {
  topicPrompt: string;
  language: "ja";
  learnerLanguage: "en";
}): GeneratedArticle // contains original_text, paragraphs, tokens, difficulty, etc.

segmentArticle(input: { originalText: string; ... }): SegmentedArticle // future URL/paste path

generateFullTranslation(input: { sentence: string; ... }): string

generateGrammarExplanation(input: { sentence: string; translation: string; ... }): string

answerQuestion(input: {
  paragraph: string;
  highlightedSentence?: string;
  question: string;
}): string
```

**Implementation details**:
- One low-level client for raw `POST` calls to provider.
- One prompt builder per function, keeping prompts in one place for easy iteration.

---

### 7. `render/` – message text & buttons

**Goals**:
- Centralize all text formatting and button layouts.
- Make it easy to tweak UI without touching business logic.

**Responsibilities**:

- **Message text rendering**:
  - Convert a sentence + its `annotations` into final text:
    - Base Japanese sentence.
    - Inline hints: `成功「せいこう・*success*」`.
    - Optional blank lines.
    - `[*english text*]`.
    - Optional italic grammar explanation.
- **Button rows**:
  - Define layouts for:
    - Active sentence: `+`, `-`, `circular arrow`, `star + circular arrow`, maybe “grammar” when unlocked.
    - Answer messages: `cleanup`.
  - Provide functions:

    ```ts
    buildSentenceButtons(state, sentenceRef): InlineKeyboardMarkup
    buildAnswerButtons(): InlineKeyboardMarkup
    ```

- **Parsing helpers**:
  - (Optional) Utility to help map from message text back to structured hints, if ever needed (ideally we rely on state, not parsing).

---

### 8. `config/` & `logging/`

- **`config/`**:
  - Load and validate:
    - Telegram bot token.
    - AI API key.
    - State directory path.
    - Optional debug flags.
  - Provide a simple frozen config object to be imported elsewhere.

- **`logging/`**:
  - Thin wrapper around `console` or a small logger.
  - Use consistent structured messages for:
    - AI call failures.
    - State load/save errors.
    - Telegram API errors.

---

### 9. Modularity & future extensibility

This structure is designed so that:

- **Changing front-end**:
  - If we later add a web frontend, we can reuse `flows/`, `state/`, `ai/`, and `render/`, and just add a new adapter analogous to `telegram/`.

- **Adding new text sources** (URLs, PDFs, user paste):
  - Implement new ingestion flows in `flows/` that call `ai.segmentArticle` (or a new extractor).
  - No changes to reading, annotation, or Q&A flows.

- **Multi-language support**:
  - Extend `TopicState.metadata` with language and learner language.
  - Add branching in `ai/` to use different prompts.
  - Reuse existing flows with minimal changes.

- **Feature flags / experiments**:
  - New features (e.g., quizzes, spaced repetition on hard words) can live in new `flows/*` modules that reuse the same state and AI primitives.


