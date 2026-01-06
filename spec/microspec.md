Langbot is a chatbot with simple functionality

1. It feeds you text in your desired language. For example, a book or article, a few sentences at a time
2. It has a few buttons that allow you to ask for help if you can't read something
3. Every click of a button will reveal more. Helping you only as much as needed. Not more
4. Once you've read something, it'll feed you the next piece of text

V1 will be for japanese. 


UX: 
The bot should use long polling (simpler) and react to emojis and button clicks
1. Button with a (+) -> shows readings for words in the next difficulty level
2. Button with a (-) -> goes back to a previous difficulty level 
3. Button with a (circular arrow emoji) -> translate words in the current difficulty level
4. Button with a (star + circular arrow emoji) -> translate full sentence
   1. After clicking the #3 button, a different button appears, which does a "grammatical explanation" of the sentence
   
All these changes are done as "edits" of the same text. This allows us to keep the flow of the sentences. 

We feed the user a few sentences at a time. When a user can read a sentence, they click twice, trigger a reaction. Then we feed them the next sentence. We should only show buttons for sentences without any reactions. This way, it is quite clean. We leave the annotations required, so a user can go back. 

If a user doesn't understand something, they can ask questions, and we can answer them. The reply should be followed by a button to delete this part (again, so the text can be easily read through if needed)

This should be a good way to read long-form in a new language. 


How it works: 
We try and delegate as much as possible to AI, avoiding to build any complicated technology to understand language, and instead simply using AI to do all the work. 

1. AI breaks the required text into paragraphs and sentences (no strict definition, as sometimes grouping sentences makes sense)
2. For each sentence, on demand, AI performs the action of increasing/decreasing the level 
3. When required, AI provides translation of the full text and grammatical explanation
4. If the user asks a question about the text, we pass the AI the last few sentences as context, as well as the question, and instruct the AI to reply in a very concise but helpful manner


In general, we should reduce the amount of text from the AI. Keep it very utilitarian, helpful, didactic. 


