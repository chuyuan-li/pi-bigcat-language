# pi-bigcat-language

<p align="center">
  <strong>Bidirectional translation &amp; language learning while you code.</strong><br />
  An <a href="https://github.com/can1357/oh-my-pi">omp</a> / <a href="https://pi.dev">pi</a> extension: type in your native language with live English preview, translate model replies &amp; thinking blocks in real time, route through DeepSeek or local LM Studio (with Tencent Hy-MT3 optimization), plus writing feedback and FSRS flashcards.
</p>

<p align="center">
  <a href="https://github.com/chuyuan-li/pi-bigcat-language/actions/workflows/ci.yml"><img src="https://img.shields.io/github/actions/workflow/status/chuyuan-li/pi-bigcat-language/ci.yml?branch=main&label=CI" alt="CI" /></a>
  <a href="https://github.com/chuyuan-li/pi-bigcat-language/blob/main/LICENSE"><img src="https://img.shields.io/github/license/chuyuan-li/pi-bigcat-language" alt="license" /></a>
  <a href="https://github.com/chuyuan-li/pi-bigcat-language"><img src="https://img.shields.io/github/stars/chuyuan-li/pi-bigcat-language" alt="stars" /></a>
</p>

<p align="center">
  English · <a href="README.zh-CN.md">简体中文</a>
</p>

> Forked and enhanced from [mackt/pi-language-tutor](https://github.com/mackt/pi-language-tutor). Tested on **omp 19.2.1** and **Pi 1.0.0**.

## Install

### Oh My Pi (`omp` 19+)

Clone, install dependencies, and link into `omp` (hot-reloads with `/reload`):

```sh
git clone https://github.com/chuyuan-li/pi-bigcat-language.git
cd pi-bigcat-language
npm install
omp plugin link "$(pwd)"
omp plugin doctor
```

### Pi (`pi` 1.0+)

Install directly from GitHub:

```sh
pi install git:github.com/chuyuan-li/pi-bigcat-language
```

Or symlink a local clone into Pi’s global extensions directory (hot-reloads with `/reload`):

```sh
git clone https://github.com/chuyuan-li/pi-bigcat-language.git
cd pi-bigcat-language && npm install
ln -s "$(pwd)" ~/.pi/agent/extensions/pi-bigcat-language
```

Defaults (learning `en`, native `zh-CN`) work out of the box. Type `/lang` to open the interactive settings menu, or run `/lang native ja` to switch languages.

## Features

### ⇄ Input translation & live preview

Type prompts in your **native** language while keeping the model working in clean **English** (or any target learning language):

- **`/lang input preview`** (alias: `/lang input on`): pauses ~450ms after typing to show a live translated preview rail (`┃ ⇄ 英文预览`) directly above the editor; pressing **Enter** reuses the cached translation in **0ms** and shows a subtle `│ ⇄ 原文` reference bar while sending only the translated prompt to the model.
- **`/lang input submit`**: translates only on Enter (ideal for paid cloud APIs).
- Automatically skips slash commands (`/lang`, `/reload`), shell commands (`!`), and prompts already in English, while preserving `@file` mentions, absolute file paths (`/Users/...`), URLs, and code blocks verbatim.

### 🌐 Bilingual cards & real-time Thinking translation

- **Reply translation**: press `alt+t` (macOS: ⌥T) or run `/translate`, or turn on `/lang auto on` to auto-translate every final reply. Switch between paragraph-by-paragraph bilingual cards (`bilingual`) and translation-only cards (`translated`) via `/lang style`.
- **Thinking translation**: enable `/lang thinking final` (final reply only) or `/lang thinking all` (every turn, including intermediate tool-call turns), or trigger on demand via `/translate thinking`. Pure translation — no grammar notes.
  - On **`omp`**, each thinking segment starts translating the moment `thinking_end` fires, displaying immediately in a rounded live `💭 思考译文` card while the agent keeps working, then commits into a single native-Markdown card once the agent finishes (never triggering extra steer turns or polluting LLM context).
  - Auto-translate automatically skips replies or thinking blocks already written in your native language.

<img src="https://raw.githubusercontent.com/mackt/pi-language-tutor/main/docs/bilingual-card.png" width="720" alt="Bilingual card: each English paragraph followed by its Chinese translation" />

### ⚡ Standalone OpenAI-compatible APIs & Tencent Hy-MT3 routing

By default the extension reuses your host `omp`/`pi` model. To route translation to a cheap cloud API or fast local model without cluttering your host model list, open `/lang api` (built-in wizards for **DeepSeek**, **LM Studio**, **Ollama**, and custom endpoints with automatic `GET /v1/models` discovery and live latency testing) or configure in one line:

```text
/lang api set deepseek https://api.deepseek.com/v1 deepseek-chat $DEEPSEEK_API_KEY
/lang api set lmstudio http://127.0.0.1:1234/v1 hy-mt3-1.8b
/lang api test
/lang api host
```

- **Secure keys**: supports literal keys, `$ENV_VAR` / `${ENV_VAR}` references, and keyless local servers.
- **Local reasoning cleanup**: automatically strips `<think>...</think>` blocks from local models.
- **Tencent Hy-MT3 automatic optimization**: selecting any Hy-MT3 series model (`hy-mt3-1.8b`, `Hy-MT3-7B`, `Hy-MT3-30B-A3B`, FP8/GGUF variants) automatically routes to [Hy-MT3’s official prompt templates](https://huggingface.co/tencent/Hy-MT3-1.8B-FP8) (full language names, delimiter-based multi-paragraph alignment instead of fragile JSON, 6000-char context guard, and official recommended decoding parameters). All other models use the default prompts.

### ✏ Writing check & Writing tutor

- **Writing check**: when `Translate input` is `off` and you prompt in your learning language, a background rounded card explains spelling, grammar, and phrasing improvements in your native language without blocking the agent.
- **Writing tutor**: when you prompt in your native language with `Translate input` off, teaches the idiomatic whole-sentence rendering, key vocabulary, and grammar.

<img src="https://raw.githubusercontent.com/mackt/pi-language-tutor/main/docs/writing-check.png" width="720" alt="Writing check panel explaining mistakes in the native language while the agent continues working" />

### 🗂 Flashcard review

Words taught by the Writing tutor are saved automatically to `~/.pi/agent/flashcards.json`. Run `/flashcards` to study them in an Anki-style review flow scheduled by FSRS.

## Quick start

### Recommended setup: Local LM Studio (`hy-mt3-1.8b`) bilingual workflow

If you run [LM Studio](https://lmstudio.ai/) locally with `hy-mt3-1.8b` (~170ms per translation, zero API cost):

```text
/lang api set lmstudio http://127.0.0.1:1234/v1 hy-mt3-1.8b
/lang api test
/lang check off
/lang input preview
/lang auto on
/lang thinking all
```

Now type Chinese in the composer — you’ll see a live English preview right above the editor, press Enter to send English to your coding model in 0ms, watch each thinking step translate live in Chinese, and get a clean native-Markdown bilingual card at the end.

### Alternative: DeepSeek API or host model

```text
# Use DeepSeek official API (reads DEEPSEEK_API_KEY from env)
/lang api set deepseek https://api.deepseek.com/v1 deepseek-chat $DEEPSEEK_API_KEY
/lang api test

# Or switch back to your omp/pi session model anytime
/lang api host
```

## Design principles

|                                       |                                                                                                                 |
| ------------------------------------- | --------------------------------------------------------------------------------------------------------------- |
| **Nothing ever blocks**               | Reviews and translations run asynchronously; input translation fails open to your original text on any error.   |
| **Nothing pollutes the conversation** | Translation cards live only in your terminal (`excludeFromContext` + `context` filter) — zero LLM context cost. |
| **Native Markdown in omp**            | Permanent cards render through `omp`’s native Markdown pipeline; live panels use zero-dependency rounded boxes. |
| **You control the spend**             | Reuse your session model, or route to a local LM Studio model / cheap OpenAI-compatible API with `/lang api`.   |

## Settings

Type `/lang` for the grouped interactive menu (navigate with `↑↓`, toggle with `Enter`/`Space`/`←→`, close with `Esc`/`q`), or run commands directly:

| Command                                             | What it does                                                                                                  |
| --------------------------------------------------- | ------------------------------------------------------------------------------------------------------------- |
| `/translate` or `alt+t`                             | Translate the last assistant response (and its thinking if enabled)                                           |
| `/translate thinking`                               | Translate the last assistant thinking block on demand                                                         |
| `/flashcards`                                       | Review flashcards captured from the Writing tutor                                                             |
| `/lang`                                             | Interactive settings menu                                                                                     |
| `/lang check off` \| `on` \| `context`              | Writing check & tutor mode (`context` sees the conversation; `/lang on`/`off` still work)                     |
| `/lang tutor on` \| `off`                           | Keep / drop the writing tutor alone                                                                           |
| `/lang input off` \| `submit` \| `preview`          | Translate native prompts into learning language (`preview` shows live English above editor; `on` = `preview`) |
| `/lang auto on` \| `off`                            | Auto-translate every final response                                                                           |
| `/lang thinking off` \| `final` \| `all`            | Auto-translate thinking blocks (pure translation: off, final reply, or every turn)                            |
| `/lang style bilingual` \| `translated`             | Reply card style: bilingual paragraphs or translation only                                                    |
| `/lang native <code>`                               | Native language — translations & explanations (`zh-CN`, `ja`, …)                                              |
| `/lang learning <code>`                             | Language you’re practicing (`en`, `fr`, …)                                                                    |
| `/lang api`                                         | Interactive standalone API endpoint menu (DeepSeek, LM Studio, Ollama, custom, test)                          |
| `/lang api host` \| `<name>`                        | Switch between host `omp`/`pi` model and a saved standalone endpoint                                          |
| `/lang api set <name> <baseUrl> <model> [apiKey]`   | Save and activate an OpenAI-compatible endpoint (`$ENV_VAR` supported)                                        |
| `/lang api test [name]` / `/lang api remove <name>` | Test connectivity & latency, or delete a saved endpoint                                                       |
| `/lang model [model]`                               | Host `omp`/`pi` model override (`default` follows the session model)                                          |
| `/lang context on` \| `off`                         | Host-model translations with full session context (off by default)                                            |

## Configuration

Settings persist in `~/.pi/agent/language-learn.json`.

```json
{
  "learning": "en",
  "native": "zh-CN",
  "check": "off",
  "tutor": true,
  "inputTranslate": "preview",
  "auto": true,
  "thinking": "all",
  "style": "bilingual",
  "context": false,
  "activeEndpoint": "lmstudio",
  "endpoints": {
    "deepseek": {
      "baseUrl": "https://api.deepseek.com/v1",
      "apiKey": "$DEEPSEEK_API_KEY",
      "model": "deepseek-chat",
      "stripThinking": true
    },
    "lmstudio": {
      "baseUrl": "http://127.0.0.1:1234/v1",
      "model": "hy-mt3-1.8b",
      "stripThinking": true
    }
  }
}
```

Flashcards are stored in `~/.pi/agent/flashcards.json`. Review limits and FSRS desired retention are stored in `~/.pi/agent/flashcards-settings.json`.

## Development

```sh
npm install
npm run check      # TypeScript typecheck
npm test           # Vitest unit & integration tests
npm run lint       # oxlint
npm run fmt:check  # oxfmt format check
```

Conventions live in [AGENTS.md](AGENTS.md). Upstream design notes live in [docs/advanced.md](docs/advanced.md) and [docs/development.md](docs/development.md).

## License

[MIT](LICENSE) — originally created by [mackt](https://github.com/mackt/pi-language-tutor).
