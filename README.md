## Langbot

Telegram-based Japanese reading assistant that feeds you AI-generated texts in small, annotated chunks and lets you reveal just-enough help on demand.

### Development

- **Install dependencies** (using `pnpm` as preferred):

```bash
pnpm install
```

- **Configure environment**:

Create a `.env` file in the project root:

```bash
TELEGRAM_BOT_TOKEN=your-telegram-bot-token
VENICE_API_KEY=your-venice-api-key
STATE_DIR=./state
```

- **Run in development**:

```bash
pnpm dev
```

- **Build & run**:

```bash
pnpm build
pnpm start
```

### Notes

- The architecture and behavior are described in the markdown specs under `spec/`:
  - `system-overview.md`
  - `flows.md`
  - `state-and-ai.md`
  - `tech-spec.md`


