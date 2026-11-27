# pi-language-tutor

<p align="center">
  <strong>Learn a foreign language while you code.</strong><br />
  A <a href="https://pi.dev">pi</a> extension that reviews your prompts, teaches you how to say what you couldn’t yet, saves new words as flashcards, and turns agent replies into bilingual immersive translations.
</p>

<p align="center">
  <a href="https://www.npmjs.com/package/pi-language-tutor"><img src="https://img.shields.io/npm/v/pi-language-tutor" alt="npm" /></a>
  <a href="https://github.com/mackt/pi-language-tutor/actions/workflows/ci.yml"><img src="https://img.shields.io/github/actions/workflow/status/mackt/pi-language-tutor/ci.yml?branch=main&label=CI" alt="CI" /></a>
  <a href="https://github.com/mackt/pi-language-tutor/blob/main/LICENSE"><img src="https://img.shields.io/npm/l/pi-language-tutor" alt="license" /></a>
  <a href="https://www.npmjs.com/package/pi-language-tutor"><img src="https://img.shields.io/npm/dw/pi-language-tutor" alt="downloads" /></a>
  <a href="https://github.com/mackt/pi-language-tutor"><img src="https://img.shields.io/github/stars/mackt/pi-language-tutor" alt="stars" /></a>
</p>

<p align="center">
  English · <a href="README.zh-CN.md">简体中文</a>
</p>

## Install

Tested with Pi 1.0.0.

```sh
pi install npm:pi-language-tutor
```

That’s the only required step. Defaults (learning English, native Simplified Chinese) work out of the box. Another language? Type `/lang` or run `/lang native ja`.

<details>
<summary>Alternative: install from git, or hack on a local clone</summary>

```sh
pi install git:github.com/mackt/pi-language-tutor
```

Or symlink a clone into pi’s global extensions directory (auto-discovered via `pi.extensions`, hot-reloads with `/reload`):

```sh
git clone https://github.com/mackt/pi-language-tutor.git
ln -s "$(pwd)/pi-language-tutor" ~/.pi/agent/extensions/pi-language-tutor
```

</details>

## Features

### ✏ Writing check

Prompt in the language you’re learning. While the agent works, a panel explains each mistake in your **native** language — fix, why, and a more natural whole sentence.

<img src="https://raw.githubusercontent.com/mackt/pi-language-tutor/main/docs/writing-check.png" width="720" alt="Writing check panel explaining mistakes in the native language while the agent continues working" />

### ✏ Writing tutor

Prompt in your **native** language because the thought came faster that way. The tutor teaches the natural whole-sentence form in the learning language, the key words, and the grammar that carries it.

<img src="https://raw.githubusercontent.com/mackt/pi-language-tutor/main/docs/writing-tutor.png" width="720" alt="Writing tutor panel: whole-sentence English, vocabulary notes, and grammar for a Chinese prompt" />

### 🗂 Flashcard review

Words taught by the Writing tutor are saved automatically. Run `/flashcards` to study them with an Anki-style flow; an FSRS scheduler decides when each card comes back.

### 🌐 Bilingual cards & Thinking translation

After a reply, press `alt+t` (macOS: ⌥T) or run `/translate`. Each paragraph is followed by its translation — immersive-translate style, with short code blocks kept intact (or switch to translation-only mode via `/lang style translated`).

Want to translate the model’s `thinking` blocks too (pure translation, no grammar notes)? Enable `/lang thinking final` (final reply only) or `/lang thinking all` (every turn, including intermediate tool-call turns in `omp` and `pi`), or run `/translate thinking` on demand.

<img src="https://raw.githubusercontent.com/mackt/pi-language-tutor/main/docs/bilingual-card.png" width="720" alt="Bilingual card: each English paragraph followed by its Chinese translation" />

### ⚡ Standalone OpenAI-compatible APIs (DeepSeek, LM Studio, Ollama…)

By default the extension reuses your host `omp`/`pi` model. To route translations and reviews to a dedicated cheap or local API without touching your host model list, open `/lang api` (built-in presets for DeepSeek, LM Studio with automatic `GET /v1/models` discovery, Ollama, or any OpenAI-compatible endpoint) or configure directly:

```text
/lang api set deepseek https://api.deepseek.com/v1 deepseek-chat $DEEPSEEK_API_KEY
/lang api set lmstudio http://127.0.0.1:1234/v1 hy-mt3-1.8b
/lang api test
/lang api host
```

When a **Tencent Hy-MT3** series model (e.g. `hy-mt3-1.8b`, `Hy-MT3-7B`, `Hy-MT3-30B-A3B`) is selected, translation automatically routes to Hy-MT3’s official prompt templates (full language names, delimiter-based multi-paragraph alignment instead of fragile JSON, and official recommended decoding parameters). All other models use the default prompts.

## Try this first

1. Start `pi` and send a prompt in your learning language:

   ```text
   when agent anwser me, I want translate it, it have three feature
   ```

   The agent answers as usual. A `✏ Writing check` panel appears above the editor with fixes and native-language explanations.

2. Write a prompt in your **native** language instead:

   ```text
   我想重构这个函数但是不知道怎么下手
   ```

   A `✏ Writing tutor` panel appears: a natural whole-sentence rendering, key vocabulary, and grammar.

3. Words from the tutor are now flashcards. Run `/flashcards`, show the answer, then rate yourself Again / Hard / Good / Easy.

4. When the agent finishes, press `alt+t` (on macOS, [enable Option-as-Meta](https://iterm2.com/documentation-preferences-profiles-keys.html) in your terminal, or run `/translate`). The reply re-renders as a bilingual card.

5. Prefer auto-translate on every final response?

   ```text
   /lang auto on
   ```

That’s enough to start.

## Design principles

|                                       |                                                                                                                  |
| ------------------------------------- | ---------------------------------------------------------------------------------------------------------------- |
| **Nothing ever blocks**               | Your message goes to the agent immediately; the review runs in parallel. A clean message shows no panel at all.  |
| **Two panels, never both**            | Learning language → Writing check. Native language → Writing tutor. One LLM call decides — they never both fire. |
| **Nothing pollutes the conversation** | Translation cards live only in your terminal — never sent back to the LLM, no context cost.                      |
| **You control the spend**             | Features use your session model by default; point them at a cheaper one with `/lang model`.                      |

## Settings

Type `/lang` for the interactive menu, or set options directly:

| Command                                             | What it does                                                                              |
| --------------------------------------------------- | ----------------------------------------------------------------------------------------- |
| `/translate` or `alt+t`                             | Translate the last assistant response (and its thinking if enabled)                       |
| `/translate thinking`                               | Translate the last assistant thinking block on demand                                     |
| `/flashcards`                                       | Review flashcards captured from the Writing tutor                                         |
| `/lang`                                             | Interactive settings menu                                                                 |
| `/lang check off` \| `on` \| `context`              | Writing check & tutor mode (`context` sees the conversation; `/lang on`/`off` still work) |
| `/lang tutor on` \| `off`                           | Keep / drop the writing tutor alone                                                       |
| `/lang input on` \| `off`                           | Translate native-language prompts into your learning language before sending to the model |
| `/lang auto on` \| `off`                            | Auto-translate every final response                                                       |
| `/lang thinking off` \| `final` \| `all`            | Auto-translate thinking blocks (pure translation: off, final reply, or every turn)        |
| `/lang style bilingual` \| `translated`             | Reply card style: bilingual paragraphs or translation only                                |
| `/lang native <code>`                               | Native language — translations & explanations (`zh-CN`, `ja`, …)                          |
| `/lang learning <code>`                             | Language you’re practicing (`en`, `fr`, …)                                                |
| `/lang api`                                         | Interactive standalone API endpoint menu (DeepSeek, LM Studio, Ollama, custom, test)      |
| `/lang api host` \| `<name>`                        | Switch between host `omp`/`pi` model and a saved standalone endpoint                      |
| `/lang api set <name> <baseUrl> <model> [apiKey]`   | Save and activate an OpenAI-compatible endpoint (`$ENV_VAR` supported)                    |
| `/lang api test [name]` / `/lang api remove <name>` | Test connectivity & latency, or delete a saved endpoint                                   |
| `/lang model [model]`                               | Host `omp`/`pi` model override (`default` follows the session model)                      |
| `/lang context on` \| `off`                         | Host-model translations with full session context (off by default)                        |

## Configuration

Settings persist in `~/.pi/agent/language-learn.json`.

```json
{
  "learning": "en",
  "native": "zh-CN",
  "model": "openai/gpt-4o-mini",
  "check": "on",
  "tutor": true,
  "auto": false,
  "thinking": "off",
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
      "model": "qwen2.5-7b-instruct",
      "stripThinking": true
    }
  }
}
```

`model` defaults to the session model. `tutor` defaults to on.

Flashcards are stored in `~/.pi/agent/flashcards.json`. Review limits and FSRS desired retention are stored in `~/.pi/agent/flashcards-settings.json`.

## Advanced

Skip heuristics, check vs tutor rules, flashcard scheduling, bilingual card details, custom providers, and context-mode cost trade-offs:

→ **[Advanced behavior](https://github.com/mackt/pi-language-tutor/blob/main/docs/advanced.md)**

## Development

```sh
npm install
npm run check   # typecheck
npm test        # unit tests
npm run lint
npm run fmt:check
```

Layout, scripts, and how product screenshots are produced:

→ **[Development guide](https://github.com/mackt/pi-language-tutor/blob/main/docs/development.md)**

Contributions welcome via PR. Conventions live in [AGENTS.md](https://github.com/mackt/pi-language-tutor/blob/main/AGENTS.md).

## License

[MIT](LICENSE)
