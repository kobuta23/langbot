import OpenAI from "openai";
import { config } from "../config/env";
import { logger } from "../logging/logger";

export interface ChatMessage {
  role: "system" | "user" | "assistant";
  content: string;
}

export interface ChatCompletionOptions {
  model?: string;
  temperature?: number;
  responseFormat?: OpenAI.ChatCompletionCreateParams['response_format'];
  /**
   * Venice-specific parameters. We currently only care about web scraping.
   * See: https://venice.ai/blog/web-scraping-live-on-venice-turn-any-url-into-ai-context
   */
  veniceParameters?: {
    enable_web_scraping?: boolean;
  };
}

const veniceClient = new OpenAI({
  apiKey: config.veniceApiKey ?? undefined,
  baseURL: "https://api.venice.ai/api/v1",
  // Cap Venice requests so we don't hang threads for too long if scraping/segmentation is slow.
  // This applies to all Venice calls (generation, segmentation, scraping).
  timeout: 120_000,
  // Avoid retrying long-running requests; we'll see one timeout instead of ~N× timeout duration.
  maxRetries: 0,
});

export async function callChatCompletion<T = unknown>(
  messages: ChatMessage[],
  options: ChatCompletionOptions = {}
): Promise<T> {
  if (!config.veniceApiKey) {
    throw new Error("VENICE_API_KEY is not configured");
  }

  const model = options.model ?? config.veniceModel;

  const startedAt = Date.now();

  let completion;
  try {
    completion = await veniceClient.chat.completions.create({
      model,
      messages,
      temperature: options.temperature ?? 0.3,
      response_format: options.responseFormat,
      // Venice-specific extensions
      // @ts-expect-error Venice-specific parameter not in upstream OpenAI types yet.
      venice_parameters: options.veniceParameters,
    });
  } catch (err) {
    const durationMs = Date.now() - startedAt;
    const e = err as any;
    logger.error("Venice chat completion failed", {
      durationMs,
      model,
      veniceParameters: options.veniceParameters,
      error: {
        name: e?.name,
        message: e?.message,
        stack: e?.stack,
        status: e?.status,
        code: e?.code,
        type: e?.type,
        param: e?.param,
        request_id: e?.request_id,
        headers: e?.headers,
        raw: e?.error,
        cause: e?.cause,
      },
    });
    throw err;
  }

  const content = completion.choices?.[0]?.message?.content;
  if (!content) {
    throw new Error("Venice response missing content");
  }

  try {
    // Venice may prepend meta-thought like `<think>...</think>` before the JSON.
    // Try to extract the first JSON object from the content.
    const firstBrace = content.indexOf("{");
    const lastBrace = content.lastIndexOf("}");
    const jsonSlice =
      firstBrace !== -1 && lastBrace !== -1 && lastBrace > firstBrace
        ? content.slice(firstBrace, lastBrace + 1)
        : content;

    return JSON.parse(jsonSlice) as T;
  } catch (err) {
    logger.error("Failed to parse Venice JSON content", { content, err });
    throw err;
  }
}

