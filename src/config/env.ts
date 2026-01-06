import dotenv from "dotenv";
import path from "path";
import fs from "fs";

dotenv.config();

export interface AppConfig {
  telegramBotToken: string;
  veniceApiKey: string | null;
  veniceModel: string;
  /**
   * Optional model override for segmentation / tokenisation calls.
   * Defaults to a smaller, faster model if available.
   */
  veniceSegmentModel: string;
  stateDir: string;
}

function requireEnv(name: string): string {
  const value = process.env[name];
  if (!value) {
    throw new Error(`Missing required environment variable: ${name}`);
  }
  return value;
}

export const config: AppConfig = {
  telegramBotToken: requireEnv("TELEGRAM_BOT_TOKEN"),
  veniceApiKey: process.env.VENICE_API_KEY ?? null,
  // Default to a model that supports structured response schemas.
  // You can override with VENICE_MODEL env var if desired.
  veniceModel: process.env.VENICE_MODEL ?? "venice-uncensored",
  veniceSegmentModel:
    process.env.VENICE_SEGMENT_MODEL ??
    process.env.VENICE_MODEL ??
    "qwen3-4b",
  stateDir: process.env.STATE_DIR
    ? path.resolve(process.cwd(), process.env.STATE_DIR)
    : path.resolve(process.cwd(), "state"),
};

// Ensure state directory exists
if (!fs.existsSync(config.stateDir)) {
  fs.mkdirSync(config.stateDir, { recursive: true });
}


