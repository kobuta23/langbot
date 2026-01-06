## Langbot – User & System Flows

This document describes the main flows and how Langbot, Telegram, and the AI interact.  
Flows are written in prose and visualized using Mermaid diagrams.

---

### 1. Text creation, ingestion & segmentation

**Narrative**

1. User creates a supergroup, adds Langbot as admin, and opens or creates a topic for reading.
2. User sends a **topic or question** (e.g., “I want to read about Japanese castles”) using a simple command or just a message.
3. Bot:
   - Detects that this is a **new text thread** for `{group-chat-id}/{topic-id}`.
   - Asks AI to:
     - Generate a multi-paragraph Japanese text about that topic.
     - Split the generated text into paragraphs and sentences.
     - Assign per-word difficulty (relative scale).
     - Provide per-word transliteration and gloss.
   - Receives a structured representation.
   - Persists it to `state/{group-chat-id}/{topic-id}.json`.
4. Bot posts the **first paragraph** as separate messages, one per sentence:
   - The **first sentence** in the paragraph has inline buttons: `+`, `-`, `circular arrow`, `star + circular arrow`.
   - Other sentences are initially plain (no buttons).

**Sequence diagram**

```mermaid
sequenceDiagram
    participant U as User (Telegram)
    participant TG as Telegram
    participant B as Langbot
    participant AI as AI Provider
    participant FS as Filesystem (state/)

    U->>TG: Paste article text into topic
    TG->>B: update(message: article text, chat_id, topic_id)
    B->>B: Detect new article for {chat_id}/{topic_id}
    B->>AI: Segment & annotate(text, language=ja, learner_lang=en)
    AI-->>B: paragraphs[], sentences[], tokens[difficulty, reading, gloss]
    B->>FS: Write state/{chat_id}/{topic_id}.json
    B->>TG: sendMessages(paragraph 1 sentences)
    TG-->>U: Paragraph 1 messages (sentence 1 with buttons)
```

---

### 2. Reading & annotation for a sentence

**Narrative**

For the **active sentence** (the only one with buttons in the current paragraph):

1. User taps:
   - `+` to reveal readings for progressively easier words:
     - First tap: show readings/glosses for the **hardest words**.
     - Subsequent taps: reveal more words in descending difficulty.
   - `-` to undo the last reveal step and hide some inline annotations.
   - `circular arrow` to show translations for currently relevant words:
     - Uses inline format `成功「せいこう・*success*」`.
   - `star + circular arrow` to show the full-sentence translation:
     - Appends `[*english text*]` after a couple of line breaks.
     - Also reveals a new button for “grammar explanation.”
2. Each button press causes:
   - Bot to consult the JSON state to know:
     - Which words are already revealed.
     - What the next reveal step is.
   - Bot to **edit the same message text** in-place.
   - Bot to update the JSON to reflect the latest reveal status.

**Flowchart for annotation on a sentence**

```mermaid
flowchart TD
    A[User taps button on active sentence] --> B{Button type?}
    B -- "+" --> C[Compute next difficulty slice of words to reveal]
    C --> D[Update inline text with new readings/glosses]
    D --> Z[Edit message & update JSON]

    B -- "-" --> E[Undo last reveal step]
    E --> F[Remove latest inline hints from text]
    F --> Z

    B -- "circular arrow" --> G[Determine current-level words]
    G --> H[Append translations inline, e.g. 成功「せいこう・*success*」]
    H --> Z

    B -- "star + circular arrow" --> I[Generate full-sentence translation]
    I --> J[Append line breaks and an English translation to the message]
    J --> K[Optionally reveal 'grammar explanation' button]
    K --> Z
```




---

### 3. Marking a sentence as read & advancing

**Narrative**

1. When the user can comfortably read the current sentence:
   - They double-tap the message and trigger a **heart reaction**.
2. Bot receives a reaction update:
   - Interprets a **heart reaction** as “sentence completed”.
   - Hides the inline buttons on that sentence.
   - Determines the **next sentence**:
     - Next sentence in the same paragraph, if any.
     - Otherwise, the first sentence of the next paragraph.
3. Bot:
   - Attaches the button row to the next sentence (by editing that message).
   - Updates JSON state with the new “active sentence” pointer.
4. If there is **no next sentence** (end of article):
   - Bot hides the buttons from the final sentence.
   - Optionally posts a short “You’ve finished this article!” message.

**Sequence diagram**

```mermaid
sequenceDiagram
    participant U as User
    participant TG as Telegram
    participant B as Langbot
    participant FS as Filesystem

    U->>TG: Double-tap sentence (heart reaction)
    TG->>B: update(reaction: ❤️, message_id, chat_id, topic_id)
    B->>FS: Load state/{chat_id}/{topic_id}.json
    B->>B: Mark sentence as completed, find next active sentence
    B->>TG: editMessageText(hide buttons on current sentence)
    alt Next sentence exists
        B->>TG: editMessageReplyMarkup(add buttons to next sentence)
        B->>FS: Update active sentence pointer
    else End of article
        B->>FS: Mark article as completed
        B->>TG: (optional) send "Article finished" message
    end
```

**Note**: If the user removes the heart reaction later, we can re-attach buttons to that sentence by reversing this logic (optional V0 behavior, but supported conceptually).

---

### 4. Manual Q&A (reply-based questions)

**Narrative**

1. User has a doubt about a sentence or part of a paragraph.
2. They either:
   - **Reply** to a specific sentence message with a question, or
   - Send a free-text message (we treat it as a question about recent text).
3. Bot:
   - Collects the **last paragraph** from JSON for context.
   - If the question is a reply, highlights the replied sentence in the prompt.
   - Sends {paragraph, optionally highlighted sentence, question} to AI.
4. AI returns a short, didactic answer (minimal verbosity, no emojis).
5. Bot posts the answer as a new message and attaches a **“cleanup” button**.

**Sequence diagram**

```mermaid
sequenceDiagram
    participant U as User
    participant TG as Telegram
    participant B as Langbot
    participant AI as AI Provider
    participant FS as Filesystem

    U->>TG: Reply to sentence OR send free-text question
    TG->>B: update(message: question, reply_to_message?, chat_id, topic_id)
    B->>FS: Load state/{chat_id}/{topic_id}.json
    B->>B: Extract last paragraph and optional highlighted sentence
    B->>AI: AnswerQuestion(paragraph, highlighted_sentence?, question)
    AI-->>B: short explanation/answer
    B->>TG: sendMessage(answer + cleanup button)
    TG-->>U: Shows answer with cleanup button
```

---

### 5. Cleanup flow

**Narrative**

1. At any time, the user may decide that the Q&A clutter makes reading harder.
2. They tap the **cleanup button** on an answer message.
3. Bot:
   - Uses its admin rights to delete:
     - The question message.
     - The answer message.
     - Any additional follow-up Q&A messages in the same ad-hoc thread (heuristics TBD).
   - Leaves the original article messages intact.
   - Does **not** alter the JSON state, since article structure and annotations are independent of Q&A.

**Flowchart**

```mermaid
flowchart TD
    A[User taps cleanup button] --> B[Identify related Q&A messages]
    B --> C{Bot has admin rights?}
    C -- No --> D[Show error or ignore]
    C -- Yes --> E[Delete question, answer, and any follow-up Q&A messages]
    E --> F[Article messages remain; chat is now mostly clean]
```



---

### 6. Resuming reading

**Narrative**

1. User returns to the topic after some time.
2. Chat history already shows:
   - The article sentences (with inline hints as previously revealed).
   - Heart reactions on read sentences.
3. Bot:
   - On first new interaction (e.g., button press or new question), loads `state/{group-chat-id}/{topic-id}.json`.
   - Uses stored **active sentence pointer** and per-sentence flags to:
     - Keep buttons attached to the correct sentence.
     - Continue reveals/undos correctly.
4. From the user’s perspective, reading simply continues from where they left off.


