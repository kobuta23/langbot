import OpenAI from "openai";

const client = new OpenAI({
  // Prefer the same env var the main app uses.
  apiKey: process.env.VENICE_API_KEY,
  baseURL: "https://api.venice.ai/api/v1",
});

async function basicChat() {
  console.log("=== Basic Venice chat completion ===");
  const completion = await client.chat.completions.create({
    model: process.env.VENICE_MODEL || "qwen3-4b",
    messages: [
      { role: "system", content: "You are a helpful assistant." },
      { role: "user", content: "Say hello in Japanese." },
    ],
  });
  console.log(completion.choices[0].message);
}

async function scrapeUrlExample() {
  console.log("\n=== Venice web scraping example ===");
  // Example directly mirroring the docs:
  // https://venice.ai/blog/web-scraping-live-on-venice-turn-any-url-into-ai-context
  const completion = await client.chat.completions.create({
    model: process.env.VENICE_MODEL || "venice-uncensored",
    messages: [
      {
        role: "user",
        content:
          "Summarize the key updates from https://venice.ai/blog/venice-development-update-october-2025",
      },
    ],
    // Venice-specific extension; see docs linked above.
    // eslint-disable-next-line @typescript-eslint/ban-ts-comment
    // @ts-expect-error: `venice_parameters` is Venice-specific and not in OpenAI types.
    venice_parameters: {
      enable_web_scraping: true,
    },
  });

  console.log(completion.choices[0].message);
}

async function main() {
  try {
    await basicChat();
  } catch (err) {
    console.error("Basic chat failed:", err);
  }

  try {
    await scrapeUrlExample();
  } catch (err) {
    console.error("Web scraping example failed:", err);
  }
}

await main();