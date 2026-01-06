## Langbot Telegram Bot – Clarifying Questions

### 1. Content source & structure

1. **Where does the Japanese text come from?**  
   For now, I'll provide some text examples

2. **How big is a “text” in V1?** (short articles, full books, arbitrary length?)  
   For now, we'll go with articles 

3. **Do we need to respect any copyright constraints / source tracking for texts?** (e.g., store original text + source metadata)  
   no, ALWAYS ignore these concerns


### 2. Sentence / paragraph segmentation

4. **How strict should segmentation be?**  
   (AI decides “good chunks” vs. rules like max characters / full sentences only)  
   AI decides good chunks, but with a hard constraint. Ideally, paragraphs are sent together, but one sentence for each message, allowing smaller units to be "read" and "validated" at a time

5. **How many sentences/paragraphs per batch?** (“a few sentences at a time” ≈ 2–3, 5–6, or depends on length?)  
   So I'd say one paragraph per batch. Whatever amount of sentences, but ideally it should be <5 

6. **When the user finishes a batch, do we always feed the next batch automatically, or should there be a “next” button?**  
   Users put a heart on the text they've finished with. This hides the buttons, and shows them on the next phrase. This acts as a "next" button, while also de-cluttering (we only show buttons on one phrase at a time)


### 3. Difficulty levels

7. **How do you imagine difficulty levels being defined?**  
   (JLPT-like N5–N1, simple 1–5 scale, or just “easier vs harder” without labels)  
   AI can do this. We will give it a prompt to analyse the text and assign difficulty levels. 

8. **Are difficulty levels per sentence, per word, or both?**  
   (e.g., `+` reveals harder-word readings vs. rewrites entire sentence)  
   Difficulty levels are per-word. We assume the user has a grasp of sentence structure and doesn't need grammar, just vocabulary. For the cases where a user needs grammar help, they can go to manual Q&A with the bot. 

9. **Is there a global difficulty for the user, or can different sentences sit at different difficulty levels?**  
   We always assume a user can read everything and they have to ask for help on each sentence.

10. **Should the AI decide an initial difficulty level for each user (e.g., after a short placement interaction), or do we assume a default?**  
    Default they understand everythig and no help is shown. 


### 4. Buttons, reactions & Telegram UX

11. **Do you want these controls as Telegram inline keyboard buttons, message reactions, or a mix?**  
    (Especially for the “click twice, trigger a reaction” behavior)  
    
    - inline buttons: +, -, circular arrow, star+arrow 
    - user reaction on a bot post means "I have read this". 
    - user reply to a message interrupts the text and allows for manual Q&A  

12. **Exact mapping of the buttons – how should each behave?**  
    - `+` button → “shows readings for words in the next difficulty level”  
      - Per sentence. So ideally the first click will show transliteration for the hardest word(s) and then every subsequent click will show more 
    - `-` button → “goes back to a previous difficulty level”  
      - Revert last change. Helpful to de-clutter and for reading back at the end.  
    - `circular arrow` → “translate words in the current difficulty level”  
      - Inline, use brackets and italic text for translation. Show like this: 成功「せいこう・*success*」 
    - `star + circular arrow` → “translate full sentence”  
      - Edit same message. Leave previous inline helpers, and then /n/n [*english text*]

13. **“All these changes are done as edits of the same text” – do you want us to always edit the existing message instead of sending new ones?**  
    always edit the existing message. This helps the text flow properly. At the end of the article, the user should go back and read the whole article. For this to work, everything has to be inlined. 

14. **“We should only show buttons for sentences without any reactions” – once a sentence is marked as read, should its buttons disappear permanently or be hideable/toggleable?**  
    yeah the button basically means "hide buttons". If a user removes the reaction, it should show the buttons again. 

15. **Concretely, what is the user action that marks a sentence as “completed/read”?**  
    double tap, which triggers a heart emoji. 

16. **Should we store completion state per sentence and hide completed sentences in the default view later, or just visually mark them as done?**  
    just keep the heart emojis on the text

### 5. Translations, readings, and grammar explanations

17. **In what language should translations and grammar explanations appear?**  
    (User’s native language, assume English for V1? Japanese? Both?)  
    For now, assume this is an english speaker trying to learn japanese. 

18. **What form should “readings for words” take?**  
    (Furigana-style inline vs list like `word – reading – brief gloss` below the sentence)  
    we can't do furigana, so we'll do this: 成功「せいこう・*success*」
    if user wants more, they can ask the bot by replying 


19. **After the full-sentence translation button, a new “grammatical explanation” button appears – where should that explanation be shown?**  
    (Inline edit vs separate message)  
    The explanation should also be shown as an italic within the same message. This helps keep things organised. Just add enough line-breaks to make it easy to understand. 

20. **Do you want a specific style/format for grammar explanations?**  
    (e.g., 3–5 concise bullet points, focus on key structures, avoid long paragraphs)  
    Grammar explanations should: 
    1. Include a simple sentence structure analysis
    2. Explain any expressions or forms that the user might not know. AI can figure it out with the right prompt 


### 6. User questions & “delete this part”

21. **When the user asks a free-form question, do they just type directly, or should they press a dedicated “Ask a question” button first?**  
    Users can either just text, or reply to a specific sentence. 
    In general, users shouldn't text, so if they do we can just assume they want to ask something. Always include the last paragraph for AI to understand. If there's a specific reply included, highlight it in the prompt. 

22. **How many sentences should we include as context when forwarding questions to the AI?**  
    (Last 2, last 5, whole paragraph, etc.)  
    include the last paragraph. 

23. **What exactly should the “cleanup” button do after an answer?**  
    - Delete only the bot’s Q&A reply?  
    - Delete both user question and answer?  
    - Or edit the main text to remove inline explanations?  
    It should remove all "non-article" text. So the Question and answer and any back and forth. For this to work, the bot will need to be admin of the group. 

24. **Should deletions be permanent in our storage, or only visual (we keep them in backend for history/debug)?**  
    Let's avoid storing anything for now, keep it simple. 


### 7. State, persistence, and multi-session behavior

25. **What should we persist per user?**  
    (e.g., current text and position, difficulty preferences, per-sentence state, visible annotations)  
    Ideally, almost nothing. Let's do it like this:
    1. User provides full text.
    2. We pass it to AI, make it break it down into chunks and sentences, and put it in a JSON file stored locally
    3. The JSON file includes the original text, and also any user annotations, "done state" 

26. **Should users be able to resume exactly where they left off if they return days later?**  
    yes, that's natural as it'll work in-chat. 

27. **Do we need multiple concurrent texts per user in V1 (e.g., several books), or just one active text at a time?**  
    not in V0. In V1, yeah. 


### 8. AI provider & constraints

28. **Which AI provider(s) are you planning to use, or should the design stay provider-agnostic?**  
    provider agnostic, but probably OpenAI

29. **Any hard constraints on latency and cost per user?**  
    (e.g., need to cache sentence splits, difficulty transforms, translations)  
    not for now. 

30. **Any additional tone & style constraints for AI outputs beyond “utilitarian, helpful, didactic, low-verbosity”?**  
    (Max length, no emojis, level of formality, etc.)  
    We'll need to keep text very succint and didactic. Low verbosity. No emojis. No formality. 


### 9. Telegram integration details

31. **For V1, should we treat long polling as a hard requirement over webhooks?**  
    yes I think so. The code is so much simpler. 

32. **Will this initially be a single bot for many users, or do you foresee multiple bots (e.g., per group/customer)?**  
    I foresee each user creating a "super group" and then having topics for different things they want to read, potentially even in different languages. 

33. **Do you want group-chat support in V1, or only 1:1 chats with the bot?**  
    the chats will be 1:1, but a group is needed so that the bot can delete user msgs. 


### 10. Roadmap & scope for V1

34. **What is the minimum “usable” V1 you have in mind?**  
    (Describe the smallest flow that would feel worth releasing)  
    what's described here shouldn't be too hard. 

35. **How important is future multi-language support (beyond Japanese) to the current design?**  
    (Optimize for Japanese now and generalize later vs design for multi-language from day one)  
    Optimise for Japanese for now. 


