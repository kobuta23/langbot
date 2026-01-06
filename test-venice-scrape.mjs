import OpenAI from "openai";

const VENICE_BASE_URL = "https://api.venice.ai/api/v1";

const client = new OpenAI({
  apiKey: process.env.VENICE_API_KEY,
  baseURL: VENICE_BASE_URL,
});

function nowISO() {
  return new Date().toISOString();
}

function logSection(title) {
  console.log(`\n=== ${title} ===`);
}

async function scrapeOnce({ url, model }) {
  logSection("Scrape request setup");
  console.log("time:", nowISO());
  console.log("baseURL:", VENICE_BASE_URL);
  console.log("model:", model);
  console.log("url:", url);
  console.log("VENICE_API_KEY set:", !!process.env.VENICE_API_KEY);

  const body = {
    model,
    messages: [
      {
        role: "user",
        content: `Summarize the key points of this page: ${url}`,
      },
    ],
    // Venice-specific extension; see:
    // https://venice.ai/blog/web-scraping-live-on-venice-turn-any-url-into-ai-context
    // We log this so we can compare with their docs.
    // eslint-disable-next-line no-unused-vars
    venice_parameters: {
      enable_web_scraping: true,
    },
  };

  console.log("request body:", JSON.stringify(body, null, 2));

  logSection("Scrape request send");
  const start = Date.now();
  try {
    const completion = await client.chat.completions.create(body);
    const ms = Date.now() - start;

    logSection("Scrape response success");
    console.log("time:", nowISO());
    console.log("duration_ms:", ms);

    const choice = completion.choices?.[0]?.message;
    console.log("raw response keys:", Object.keys(completion));
    console.log("choice roles/content:");
    console.dir(choice, { depth: null });
  } catch (err) {
    const ms = Date.now() - start;

    logSection("Scrape response ERROR");
    console.log("time:", nowISO());
    console.log("duration_ms:", ms);

    // OpenAI error wrapper
    console.log("err name:", err?.name);
    console.log("err message:", err?.message);
    console.log("err status:", err?.status);
    console.log("err code:", err?.code);
    console.log("err type:", err?.type);
    console.log("err param:", err?.param);
    console.log("err request_id:", err?.request_id);
    console.log("err headers:", err?.headers);
    console.log("err error:", err?.error);

    // Lower-level cause, if present.
    if (err?.cause) {
      console.log("err.cause:", err.cause);
    }
  }
}

async function main() {
  const urlArg = process.argv[2];
  const url =
    urlArg ||
    "https://venice.ai/blog/venice-development-update-october-2025";

  const model = process.env.VENICE_MODEL || "venice-uncensored";

  logSection("Venice scraping debug runner");
  console.log("time:", nowISO());
  console.log("using URL:", url);
  console.log("using model:", model);

  if (!process.env.VENICE_API_KEY) {
    console.error(
      "VENICE_API_KEY is not set. Run with: VENICE_API_KEY=... node test-venice-scrape.mjs [url]"
    );
    process.exit(1);
  }

  await scrapeOnce({ url, model });
}

await main();


