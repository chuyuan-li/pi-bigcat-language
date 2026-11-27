/**
 * Pure core: text heuristics, prompt builders, response parsing, and bilingual
 * card assembly. No pi imports, no I/O — everything here is testable with
 * plain values (see test.mjs).
 */

/** Review state: disabled, context-free, or forking the session into each review. */
export type CheckMode = 'off' | 'on' | 'context'

/** Thinking translation mode: off, final reply only, or every turn including tool-call turns. */
export type ThinkingTranslateMode = 'off' | 'final' | 'all'

/** User input translation mode: off, translate on submit only, or live preview while typing + cached submit. */
export type InputTranslateMode = 'off' | 'submit' | 'preview'

/** Reply translation card presentation. */
export type TranslateStyle = 'bilingual' | 'translated'

/** Standalone OpenAI-compatible endpoint configuration (DeepSeek, LM Studio, Ollama, etc.). */
export interface ApiEndpointConfig {
  baseUrl: string
  model: string
  /** Literal API key or `$ENV_VAR` / `${ENV_VAR}` reference. Omit or leave empty for local servers. */
  apiKey?: string
  headers?: Record<string, string>
  /** Strip `<think>...</think>` blocks from endpoint completions (default true). */
  stripThinking?: boolean
  /** Optional extra JSON fields merged into the chat/completions request body. */
  extraBody?: Record<string, unknown>
}

export interface Config {
  learning: string
  native: string
  model?: string
  /** Writing check & tutor mode. 'context' costs a session cache read on every reviewed message. */
  check: CheckMode
  auto: boolean
  /** Translate native-language user prompts into learning language: off, on submit, or live preview while typing. */
  inputTranslate: InputTranslateMode
  /** Translate model thinking blocks: off, final reply only, or every turn. */
  thinking: ThinkingTranslateMode
  /** Reply translation card style: bilingual (original + translation) or translated only. */
  style: TranslateStyle
  /** Fork the main session's context into translation calls (default off: costs cache reads). */
  context: boolean
  /** Teach native-language prompts via the writing tutor (default on; off restores check-only). */
  tutor: boolean
  /** Active named endpoint from `endpoints`; undefined uses the host pi/omp model. */
  activeEndpoint?: string
  /** Named OpenAI-compatible endpoints (e.g. deepseek, lmstudio, ollama). */
  endpoints?: Record<string, ApiEndpointConfig>
}

export const ENDPOINT_PRESETS: Readonly<Record<string, ApiEndpointConfig>> = {
  deepseek: {
    baseUrl: 'https://api.deepseek.com/v1',
    apiKey: '$DEEPSEEK_API_KEY',
    model: 'deepseek-chat',
    stripThinking: true
  },
  lmstudio: {
    baseUrl: 'http://127.0.0.1:1234/v1',
    apiKey: '',
    model: '',
    stripThinking: true
  },
  ollama: {
    baseUrl: 'http://127.0.0.1:11434/v1',
    apiKey: '',
    model: '',
    stripThinking: true
  }
}

function normalizeEndpointConfig(raw: unknown): ApiEndpointConfig | undefined {
  if (!isRecord(raw)) return undefined
  const baseUrl = typeof raw.baseUrl === 'string' ? raw.baseUrl.trim() : ''
  const model = typeof raw.model === 'string' ? raw.model.trim() : ''
  if (!baseUrl || !model) return undefined

  const endpoint: ApiEndpointConfig = { baseUrl, model }
  if (typeof raw.apiKey === 'string' && raw.apiKey.trim().length > 0) {
    endpoint.apiKey = raw.apiKey.trim()
  }
  if (isRecord(raw.headers)) {
    const headers: Record<string, string> = {}
    for (const [k, v] of Object.entries(raw.headers)) {
      if (k.trim() && typeof v === 'string') headers[k.trim()] = v
    }
    if (Object.keys(headers).length > 0) endpoint.headers = headers
  }
  if (typeof raw.stripThinking === 'boolean') {
    endpoint.stripThinking = raw.stripThinking
  }
  if (isRecord(raw.extraBody) && Object.keys(raw.extraBody).length > 0) {
    endpoint.extraBody = { ...raw.extraBody }
  }
  return endpoint
}

/**
 * Normalize a stored config object (pure, testable). Accepts the legacy
 * `enabled: boolean` field from configs written before the writing check
 * became tri-state.
 */
export function normalizeStoredConfig(
  raw: Partial<Omit<Config, 'inputTranslate'>> & {
    enabled?: boolean
    inputTranslate?: InputTranslateMode | boolean
  }
): Config {
  const check: CheckMode =
    raw.check === 'off' || raw.check === 'on' || raw.check === 'context'
      ? raw.check
      : raw.enabled === false
        ? 'off'
        : 'on'
  const inputTranslate: InputTranslateMode =
    raw.inputTranslate === 'off' ||
    raw.inputTranslate === 'submit' ||
    raw.inputTranslate === 'preview'
      ? raw.inputTranslate
      : raw.inputTranslate === true
        ? 'preview'
        : 'off'
  const thinking: ThinkingTranslateMode =
    raw.thinking === 'off' || raw.thinking === 'final' || raw.thinking === 'all'
      ? raw.thinking
      : 'off'
  const style: TranslateStyle =
    raw.style === 'bilingual' || raw.style === 'translated' ? raw.style : 'bilingual'

  let endpoints: Record<string, ApiEndpointConfig> | undefined
  if (isRecord(raw.endpoints)) {
    const normalized: Record<string, ApiEndpointConfig> = {}
    for (const [name, value] of Object.entries(raw.endpoints)) {
      const key = name.trim()
      if (!key || key === 'host') continue
      const parsed = normalizeEndpointConfig(value)
      if (parsed) normalized[key] = parsed
    }
    if (Object.keys(normalized).length > 0) endpoints = normalized
  }

  const rawActive = typeof raw.activeEndpoint === 'string' ? raw.activeEndpoint.trim() : ''
  const activeEndpoint =
    rawActive && rawActive !== 'host' && endpoints && Object.hasOwn(endpoints, rawActive)
      ? rawActive
      : undefined

  return {
    learning: typeof raw.learning === 'string' ? raw.learning : 'en',
    native: typeof raw.native === 'string' ? raw.native : 'zh-CN',
    model: typeof raw.model === 'string' ? raw.model : undefined,
    check,
    auto: raw.auto === true,
    inputTranslate,
    thinking,
    style,
    context: raw.context === true,
    tutor: raw.tutor !== false,
    ...(activeEndpoint ? { activeEndpoint } : {}),
    ...(endpoints ? { endpoints } : {})
  }
}

/** Return the active custom OpenAI-compatible endpoint if enabled and valid. */
export function getActiveEndpoint(
  cfg: Pick<Config, 'activeEndpoint' | 'endpoints'>
): { name: string; endpoint: ApiEndpointConfig } | undefined {
  if (!cfg.activeEndpoint || !cfg.endpoints) return undefined
  const endpoint = cfg.endpoints[cfg.activeEndpoint]
  if (!endpoint || !endpoint.baseUrl.trim() || !endpoint.model.trim()) return undefined
  return { name: cfg.activeEndpoint, endpoint }
}

export interface GrammarItem {
  wrong: string
  right: string
  reason: string
}

/** A vocabulary item taught by the tutor: the word as used in the sentence + a note in the native language. */
export interface TutorWord {
  word: string
  note: string
}

/** A grammar structure taught by the tutor: name of the structure + a note in the native language. */
export interface TutorGrammar {
  structure: string
  note: string
}

/** The tutor payload: a natural rendering of the whole thought, plus the words and grammar worth learning. */
export interface TutorResult {
  sentence: string
  words: TutorWord[]
  grammar: TutorGrammar[]
}

/**
 * One review pass over a prompt. The agent decides the mode:
 * - `check`: the prompt is in the learning language — review it (existing writing check).
 * - `tutor`: the prompt is in the native (or another non-learning) language — teach how to say it in the learning language.
 * - `skip`: neither (too short, code, unclear).
 */
export type ReviewResult =
  | { mode: 'check'; items: GrammarItem[]; rephrase: string | null }
  | { mode: 'tutor'; tutor: TutorResult }
  | { mode: 'skip' }

export type Segment =
  | { kind: 'prose'; text: string }
  | { kind: 'code'; text: string; lines: number }

export type CardSegment =
  | { kind: 'pair'; src: string; dst: string }
  | { kind: 'code'; text: string }
  | { kind: 'codeRef'; lines: number }

export interface TranslationCard {
  native: string
  /** Legacy / fallback / translated-only format: plain translation of the reply. */
  text?: string
  /** Bilingual format: interleaved original/translation segments for the reply. */
  segments?: CardSegment[]
  /** Translated thinking content (plain translation, without grammar notes). */
  thinking?: string
  /** Optional subtle footer metadata (which backend/model translated it and elapsed ms). */
  meta?: { model: string; ms?: number }
}

export const MAX_CHECK_CHARS = 1500
export const MAX_TRANSLATE_CHARS = 12000
/** Hy-MT3 has an 8192-token context window; keep input safely under half so output fits cleanly. */
export const HY_MT3_MAX_TRANSLATE_CHARS = 6000
/** Code blocks longer than this many content lines become a placeholder in the bilingual card. */
export const SHORT_CODE_LINES = 5
/** Final responses shorter than this many words are not auto-translated. */
export const MIN_AUTO_WORDS = 15
/** Thinking blocks shorter than this many words/CJK chars are not auto-translated. */
export const MIN_AUTO_THINKING_WORDS = 8

const TRANSLATION_LABELS: Record<string, string> = {
  zh: '译文',
  ja: '訳文',
  ko: '번역',
  es: 'Traducción',
  fr: 'Traduction',
  de: 'Übersetzung',
  pt: 'Tradução',
  ru: 'Перевод',
  en: 'Translation'
}

const THINKING_TRANSLATION_LABELS: Record<string, string> = {
  zh: '思考译文',
  ja: '思考訳文',
  ko: '사고 번역',
  es: 'Pensamiento',
  fr: 'Réflexion',
  de: 'Gedanken',
  pt: 'Raciocínio',
  ru: 'Размышления',
  en: 'Thinking'
}

export function translationLabel(native: string): string {
  return TRANSLATION_LABELS[native.split('-')[0].toLowerCase()] ?? 'Translation'
}

export function thinkingTranslationLabel(native: string): string {
  return THINKING_TRANSLATION_LABELS[native.split('-')[0].toLowerCase()] ?? 'Thinking'
}

/**
 * omp renders custom entries through `registerMessageRenderer` and has no
 * `registerEntryRenderer`. Pi 1.0 exposes both, and pi before 0.80.4 has
 * neither, so require the omp shape explicitly instead of inferring it from
 * a missing method.
 */
export function isOmpRuntime(api: unknown): boolean {
  const runtime = api as Record<string, unknown>
  return (
    typeof runtime.registerMessageRenderer === 'function' &&
    typeof runtime.registerEntryRenderer !== 'function'
  )
}

export function extractJson<T>(raw: string): T | undefined {
  const start = raw.indexOf('{')
  const end = raw.lastIndexOf('}')
  if (start === -1 || end <= start) return undefined
  try {
    const parsed = JSON.parse(raw.slice(start, end + 1)) as T
    return typeof parsed === 'object' && parsed !== null ? parsed : undefined
  } catch {
    return undefined
  }
}

// ---------------------------------------------------------------------------
// Review (writing check + writing tutor)
// ---------------------------------------------------------------------------

/**
 * Should the review be skipped for this prompt? Covers slash/bang commands,
 * trivially short prompts, code fences, symbol-heavy text, and mostly-code
 * text. CJK text is NOT penalized for lacking spaces — a CJK sentence is
 * counted by characters, so a substantial native-language prompt still
 * reaches the tutor.
 */
export function shouldSkipCheck(text: string): boolean {
  if (text.startsWith('/') || text.startsWith('!')) return true
  if (text.includes('```')) return true

  const chars = text.replace(/\s+/g, '')
  if (chars.length === 0) return true

  // Content units: whitespace-separated words for Latin scripts, plus CJK
  // characters counted individually (CJK text is rarely space-separated).
  // Fewer than 4 units is too short to review or tutor.
  const words = text.split(/\s+/).filter(Boolean)
  const cjk = text.match(/[\u4e00-\u9fff\u3040-\u30ff\uac00-\ud7af]/gu)?.length ?? 0
  if (Math.max(words.length, cjk) < 4) return true

  const letters = chars.match(/\p{L}/gu)?.length ?? 0
  if (letters / chars.length < 0.5) return true

  const codey = words.filter((w) => /[{}()[\];=<>\\`$]|::|->|\.[a-z]{1,4}$|\//.test(w)).length
  return words.length > 0 && codey / words.length > 0.3
}

export const CHECK_CONTEXT_PREFACE =
  'The conversation above is the session this message was typed in — treat terms it establishes (project names, identifiers, coined words) as correct vocabulary, not errors, and prefer them when teaching how to express the message.'

export function buildReviewPrompt(
  text: string,
  cfg: Pick<Config, 'learning' | 'native' | 'tutor'>,
  contextual = false
): string {
  const tutorBranch = cfg.tutor
    ? [
        `If the message is NOT primarily written in ${cfg.learning} — e.g. it is in ${cfg.native} or another language (mode "tutor") — the student could not express it in ${cfg.learning}; teach them how:`,
        `  {"mode": "tutor", "sentence": "...", "words": [{"word": "...", "note": "..."}], "grammar": [{"structure": "...", "note": "..."}]}`,
        `  - "sentence": a natural, idiomatic ${cfg.learning} rendering of the student's WHOLE thought (not a word-by-word gloss).`,
        `  - "words": the key vocabulary worth learning (at most 5). "word" is the ${cfg.learning} word/phrase exactly as used in "sentence". "note" is a short explanation in ${cfg.native}: meaning, usage, register, and why this word over an obvious synonym.`,
        `  - "grammar": the grammatical structures carrying the sentence (at most 3). "structure" names the structure (e.g. tense, mood, particle, clause shape, agreement). "note" explains in ${cfg.native} what it is and why it is used here.`,
        `  - If the message is too short, code, or has no clear meaning to teach, return {"mode": "skip"} instead.`,
        ``,
        `If neither mode fits (too short, code, unclear): {"mode": "skip"}`
      ]
    : [
        `If the message is NOT primarily written in ${cfg.learning}, or neither rule applies (too short, code, unclear): {"mode": "skip"}`
      ]
  const tutorRule = cfg.tutor
    ? [
        `- A message already correct in ${cfg.learning} is mode "check" with empty items, NOT "tutor".`
      ]
    : []
  return [
    ...(contextual ? [CHECK_CONTEXT_PREFACE] : []),
    `You are a ${cfg.learning} language tutor. The student's native language is ${cfg.native}.`,
    `The student typed the following message to an AI coding assistant. Decide which mode applies, then respond accordingly.`,
    ``,
    `Respond with ONLY a JSON object, no markdown fences:`,
    ``,
    `If the message IS primarily written in ${cfg.learning} (mode "check") — review it:`,
    `  {"mode": "check", "items": [{"wrong": "...", "right": "...", "reason": "..."}], "rephrase": "..." or null}`,
    `  - "items": genuine spelling/grammar errors only, at most 5. "wrong"/"right" are short exact fragments. "reason" is a very short explanation written in ${cfg.native}.`,
    `  - "rephrase": only if the message is understandable but sounds noticeably non-native, give ONE more natural way to phrase it in ${cfg.learning}; otherwise null.`,
    `  - A correct message: {"mode": "check", "items": [], "rephrase": null}.`,
    ``,
    ...tutorBranch,
    ``,
    `Rules:`,
    `- Ignore code, file paths, identifiers, product names, and technical jargon — do not try to fix or translate them.`,
    ...tutorRule,
    `- Never invent errors, never invent vocabulary the student did not express.`,
    ``,
    `Message:`,
    `<<<`,
    text.slice(0, MAX_CHECK_CHARS),
    `>>>`
  ].join('\n')
}

export function parseReviewResult(raw: string): ReviewResult | undefined {
  const obj = extractJson<{
    mode?: string
    skip?: boolean
    items?: GrammarItem[]
    rephrase?: string | null
    sentence?: string
    words?: TutorWord[]
    grammar?: TutorGrammar[]
  }>(raw)
  if (!obj) return undefined

  if (obj.mode === 'tutor') {
    const sentence = typeof obj.sentence === 'string' ? obj.sentence.trim() : ''
    const words = Array.isArray(obj.words)
      ? obj.words.filter((w) => w && typeof w.word === 'string' && typeof w.note === 'string')
      : []
    const grammar = Array.isArray(obj.grammar)
      ? obj.grammar.filter(
          (g) => g && typeof g.structure === 'string' && typeof g.note === 'string'
        )
      : []
    if (!sentence && words.length === 0 && grammar.length === 0) return { mode: 'skip' }
    return {
      mode: 'tutor',
      tutor: { sentence, words: words.slice(0, 5), grammar: grammar.slice(0, 3) }
    }
  }

  if (obj.mode === 'skip' || obj.skip === true) return { mode: 'skip' }

  // mode "check" (default — also tolerates responses that omit "mode")
  const items = Array.isArray(obj.items)
    ? obj.items.filter(
        (i) =>
          i &&
          typeof i.wrong === 'string' &&
          i.wrong.trim().length > 0 &&
          typeof i.right === 'string' &&
          i.right.trim().length > 0
      )
    : []
  const rephrase =
    typeof obj.rephrase === 'string' && obj.rephrase.trim().length > 0 ? obj.rephrase.trim() : null

  // Without an explicit mode, accept only genuine review evidence: an empty
  // items array (legacy clean result), at least one well-formed item, or a
  // string/null rephrase. Unrelated JSON that merely contains an items array
  // (a forked replay where the agent prompt won) is rejected so the caller
  // treats it like garbage — for forked reviews that means retrying
  // context-free.
  if (obj.mode !== 'check') {
    const itemsEvidence = Array.isArray(obj.items) && (obj.items.length === 0 || items.length > 0)
    const rephraseEvidence = typeof obj.rephrase === 'string' || obj.rephrase === null
    if (!itemsEvidence && !rephraseEvidence) return undefined
  }

  return { mode: 'check', items: items.slice(0, 5), rephrase }
}

// ---------------------------------------------------------------------------
// Bilingual translation
// ---------------------------------------------------------------------------

/** Split markdown into prose paragraphs and fenced code blocks. */
export function segmentMarkdown(src: string): Segment[] {
  const segments: Segment[] = []
  let prose: string[] = []
  let code: string[] = []
  let inCode = false

  const flushProse = () => {
    const paragraphs = prose
      .join('\n')
      .split(/\n\s*\n/)
      .map((p) => p.trim())
      .filter((p) => p.length > 0)
    for (const p of paragraphs) segments.push({ kind: 'prose', text: p })
    prose = []
  }

  for (const line of src.split('\n')) {
    if (/^\s*(```|~~~)/.test(line)) {
      if (inCode) {
        code.push(line)
        segments.push({ kind: 'code', text: code.join('\n'), lines: code.length - 2 })
        code = []
        inCode = false
      } else {
        flushProse()
        code.push(line)
        inCode = true
      }
    } else if (inCode) {
      code.push(line)
    } else {
      prose.push(line)
    }
  }
  if (inCode) {
    // unclosed fence: treat what we have as a code block
    segments.push({ kind: 'code', text: code.join('\n'), lines: Math.max(0, code.length - 1) })
  }
  flushProse()
  return segments
}

export const CONTEXT_PREFACE =
  'The conversation above is the session this response came from — use it to resolve terminology, referents, and project-specific names.'

export function buildSegmentPrompt(
  proseTexts: string[],
  cfg: Pick<Config, 'native'>,
  contextual = false
): string {
  const numbered = proseTexts.map((t, i) => `[${i}]\n${t}`).join('\n\n')
  return [
    ...(contextual ? [CONTEXT_PREFACE] : []),
    `Translate each numbered segment of an AI coding assistant's response into ${cfg.native}.`,
    `Keep inline code, file paths, commands, and technical identifiers untranslated. Preserve markdown formatting within each segment.`,
    ``,
    `Respond with ONLY this JSON, no markdown fences:`,
    `{"t": ["...", "..."]}`,
    `"t" must contain exactly ${proseTexts.length} strings; item i is the translation of segment [i].`,
    ``,
    `Segments:`,
    numbered
  ].join('\n')
}

/** Fallback / translated-only prompt: whole-text translation of the assistant reply. */
export function buildWholeTranslatePrompt(
  source: string,
  cfg: Pick<Config, 'native'>,
  contextual = false
): string {
  return [
    ...(contextual ? [CONTEXT_PREFACE] : []),
    `Translate the following AI coding assistant response into ${cfg.native}.`,
    `Keep code blocks, inline code, file paths, commands, and technical identifiers exactly as-is (untranslated).`,
    `Preserve the markdown structure. Output ONLY the translation.`,
    ``,
    `<<<`,
    source,
    `>>>`
  ].join('\n')
}

/** Pure translation prompt for model thinking/reasoning blocks (no grammar notes). */
export function buildThinkingTranslatePrompt(
  source: string,
  cfg: Pick<Config, 'native'>,
  contextual = false
): string {
  return [
    ...(contextual ? [CONTEXT_PREFACE] : []),
    `Translate the following AI coding assistant's internal reasoning (thinking process) into ${cfg.native}.`,
    `Keep code snippets, file paths, commands, and technical identifiers untranslated.`,
    `Translate faithfully and concisely. Do NOT add grammar explanations, commentary, or extra summaries.`,
    `Output ONLY the translation.`,
    ``,
    `<<<`,
    source,
    `>>>`
  ].join('\n')
}

// ---------------------------------------------------------------------------
// Tencent Hy-MT3 specialized translation routing (per official Hy-MT3 docs)
// ---------------------------------------------------------------------------

const HY_MT3_LANGUAGE_NAMES: Record<string, { zh: string; en: string }> = {
  zh: { zh: '中文', en: 'Chinese' },
  'zh-cn': { zh: '中文', en: 'Chinese' },
  'zh-hans': { zh: '中文', en: 'Chinese' },
  'zh-tw': { zh: '繁体中文', en: 'Traditional Chinese' },
  'zh-hk': { zh: '繁体中文', en: 'Traditional Chinese' },
  'zh-hant': { zh: '繁体中文', en: 'Traditional Chinese' },
  'zh-tr': { zh: '繁体中文', en: 'Traditional Chinese' },
  en: { zh: '英语', en: 'English' },
  ja: { zh: '日语', en: 'Japanese' },
  ko: { zh: '韩语', en: 'Korean' },
  es: { zh: '西班牙语', en: 'Spanish' },
  fr: { zh: '法语', en: 'French' },
  de: { zh: '德语', en: 'German' },
  pt: { zh: '葡萄牙语', en: 'Portuguese' },
  ru: { zh: '俄语', en: 'Russian' },
  it: { zh: '意大利语', en: 'Italian' },
  nl: { zh: '荷兰语', en: 'Dutch' },
  pl: { zh: '波兰语', en: 'Polish' },
  tr: { zh: '土耳其语', en: 'Turkish' },
  ar: { zh: '阿拉伯语', en: 'Arabic' },
  th: { zh: '泰语', en: 'Thai' },
  vi: { zh: '越南语', en: 'Vietnamese' },
  id: { zh: '印尼语', en: 'Indonesian' },
  hi: { zh: '印地语', en: 'Hindi' },
  uk: { zh: '乌克兰语', en: 'Ukrainian' },
  yue: { zh: '粤语', en: 'Cantonese' }
}

const HY_MT3_DELIMITERS = ['|||', '<<<SEP>>>', '§§§', '[[[SEP]]]'] as const

/** Detect Tencent Hy-MT3 series model IDs (e.g. `hy-mt3-1.8b`, `tencent/Hy-MT3-1.8B-FP8`, `hy-mt3-30b-a3b`). */
export function isHyMt3Model(modelId: string | undefined): boolean {
  if (!modelId) return false
  return /(?:^|[/_\-\s])hy[-_]?mt3(?:$|[^a-z0-9]|[-_.a-z0-9]+)/i.test(modelId.trim())
}

/**
 * Official recommended decoding parameters for Hy-MT3 models:
 * - 1.8B / 7B: temperature 0.7, top_p 0.6, top_k 20, repetition_penalty 1.05
 * - 30B-A3B:   temperature 0.7, top_p 1.0, top_k -1, repetition_penalty 1.0
 */
export function hyMt3InferenceParams(modelId: string): Record<string, number> {
  if (/hy[-_]?mt3[-_]?30b/i.test(modelId)) {
    return {
      temperature: 0.7,
      top_p: 1.0,
      top_k: -1,
      repetition_penalty: 1.0
    }
  }
  return {
    temperature: 0.7,
    top_p: 0.6,
    top_k: 20,
    repetition_penalty: 1.05
  }
}

/** Resolve full target language name and prompt language (Chinese prompt for Chinese targets, English otherwise). */
export function resolveHyMt3TargetLanguage(nativeCode: string): {
  promptLang: 'zh' | 'en'
  targetName: string
} {
  const normalized = nativeCode.trim().toLowerCase()
  const base = normalized.split('-')[0]
  const useZhPrompt = base === 'zh' || base === 'yue'
  const entry = HY_MT3_LANGUAGE_NAMES[normalized] ?? HY_MT3_LANGUAGE_NAMES[base]
  if (useZhPrompt) {
    return { promptLang: 'zh', targetName: entry?.zh ?? '中文' }
  }
  return { promptLang: 'en', targetName: entry?.en ?? nativeCode.trim() }
}

/** Pick a segment delimiter that does not appear anywhere in the source segments. */
export function pickHyMt3Delimiter(segments: readonly string[]): string {
  const joined = segments.join('\n')
  for (const candidate of HY_MT3_DELIMITERS) {
    if (!joined.includes(candidate)) return candidate
  }
  let suffix = 1
  while (joined.includes(`<<<SEP_${suffix}>>>`)) suffix++
  return `<<<SEP_${suffix}>>>`
}

/**
 * Hy-MT3 segment prompt using the official Delimiters instruction instead of JSON,
 * which avoids JSON escaping failures on 1.8B translation models.
 */
export function buildHyMt3SegmentPrompt(
  proseTexts: readonly string[],
  cfg: Pick<Config, 'native'>
): { prompt: string; delimiter?: string } {
  const { promptLang, targetName } = resolveHyMt3TargetLanguage(cfg.native)
  if (proseTexts.length === 1) {
    return {
      prompt: buildHyMt3WholeTranslatePrompt(proseTexts[0], cfg)
    }
  }
  const delimiter = pickHyMt3Delimiter(proseTexts)
  const payload = proseTexts.join(`\n${delimiter}\n`)
  if (promptLang === 'zh') {
    return {
      delimiter,
      prompt: [
        `请将以下文本准确翻译为${targetName}。`,
        `你必须在译文中保留等量的分隔符，绝对不可遗漏、转义或翻译该符号，并注意分隔符的位置。保留行内代码、文件路径、命令和技术标识符不翻译，只输出翻译后的结果。`,
        ``,
        payload
      ].join('\n')
    }
  }
  return {
    delimiter,
    prompt: [
      `Please accurately translate the following text into ${targetName}.`,
      `You must retain the exact same number of delimiters in the translation. Strictly do not omit, escape, or translate these symbols, and pay close attention to their placement. Keep inline code, file paths, commands, and technical identifiers untranslated. Output ONLY the translated result.`,
      ``,
      payload
    ].join('\n')
  }
}

/** Parse a delimiter-separated Hy-MT3 translation output back into aligned segment translations. */
export function parseHyMt3SegmentOutput(
  raw: string,
  expectedCount: number,
  delimiter?: string
): string[] | undefined {
  const trimmed = raw.trim()
  if (!trimmed) return undefined
  if (expectedCount === 1 && !delimiter) return [trimmed]
  if (!delimiter) return undefined
  const parts = trimmed.split(delimiter).map((part) => part.trim())
  if (parts.length !== expectedCount || parts.some((part) => part.length === 0)) {
    return undefined
  }
  return parts
}

/** Hy-MT3 official Default Translation prompt tailored for coding assistant Markdown replies. */
export function buildHyMt3WholeTranslatePrompt(
  source: string,
  cfg: Pick<Config, 'native'>
): string {
  const { promptLang, targetName } = resolveHyMt3TargetLanguage(cfg.native)
  if (promptLang === 'zh') {
    return [
      `将以下文本翻译为${targetName}，保留代码块、行内代码、文件路径、命令和技术标识符不翻译，保持原有的 Markdown 结构，注意只需要输出翻译后的结果，不要额外解释：`,
      ``,
      source
    ].join('\n')
  }
  return [
    `Translate the following text into ${targetName}. Keep code blocks, inline code, file paths, commands, and technical identifiers untranslated, and preserve the original Markdown structure. Note that you should only output the translated result without any additional explanation:`,
    ``,
    source
  ].join('\n')
}

/** Prompt to translate a native-language user prompt into the learning language before sending to the model. */
export function buildInputTranslatePrompt(source: string, cfg: Pick<Config, 'learning'>): string {
  return [
    `Translate the following user prompt for an AI coding assistant into ${cfg.learning}.`,
    `Keep @file references, code blocks, inline code, file paths, commands, URLs, and technical identifiers untranslated.`,
    `Output ONLY the natural, concise translation without any explanation or quotes.`,
    ``,
    `<<<`,
    source,
    `>>>`
  ].join('\n')
}

/** Hy-MT3 official prompt for translating a native-language user prompt into the learning language. */
export function buildHyMt3InputTranslatePrompt(
  source: string,
  cfg: Pick<Config, 'native' | 'learning'>
): string {
  const nativeBase = cfg.native.trim().toLowerCase().split('-')[0]
  const useZhPrompt = nativeBase === 'zh' || nativeBase === 'yue'
  const normalizedTarget = cfg.learning.trim().toLowerCase()
  const targetBase = normalizedTarget.split('-')[0]
  const entry = HY_MT3_LANGUAGE_NAMES[normalizedTarget] ?? HY_MT3_LANGUAGE_NAMES[targetBase]

  if (useZhPrompt) {
    const targetName = entry?.zh ?? cfg.learning.trim()
    return [
      `将以下文本翻译为${targetName}，保留所有 @文件路径、代码块、行内代码、文件路径、命令、URL 和技术标识符不翻译，注意只需要输出翻译后的结果，不要额外解释：`,
      ``,
      source
    ].join('\n')
  }

  const targetName = entry?.en ?? cfg.learning.trim()
  return [
    `Translate the following text into ${targetName}. Keep all @file references, code blocks, inline code, file paths, commands, URLs, and technical identifiers untranslated. Note that you should only output the translated result without any additional explanation:`,
    ``,
    source
  ].join('\n')
}

/** Whether text starts with a slash command (e.g. `/lang`, `/reload`) rather than a file path (e.g. `/Users/...`). */
function isSlashCommand(trimmed: string): boolean {
  return /^\/[a-zA-Z0-9:_-]+(?:\s|$)/.test(trimmed)
}

/**
 * Whether an interactive user prompt should be translated from `native` into `learning`.
 * Skips slash/bang commands, empty/symbol-only inputs, and prompts not in the native language.
 */
export function shouldTranslateUserInput(
  text: string,
  cfg: Pick<Config, 'native' | 'learning'>
): boolean {
  const trimmed = text.trim()
  if (!trimmed) return false
  if (isSlashCommand(trimmed) || trimmed.startsWith('!')) return false
  const nativeBase = cfg.native.trim().toLowerCase().split('-')[0]
  const learningBase = cfg.learning.trim().toLowerCase().split('-')[0]
  if (nativeBase === learningBase) return false
  return isAlreadyInNativeLanguage(trimmed, cfg.native, 2)
}

/** Hy-MT3 official Default Translation prompt tailored for model thinking/reasoning blocks. */
export function buildHyMt3ThinkingTranslatePrompt(
  source: string,
  cfg: Pick<Config, 'native'>
): string {
  const { promptLang, targetName } = resolveHyMt3TargetLanguage(cfg.native)
  if (promptLang === 'zh') {
    return [
      `将以下文本翻译为${targetName}，保留所有代码片段、文件路径、命令和技术标识符不翻译，注意只需要输出翻译后的结果，不要额外解释：`,
      ``,
      source
    ].join('\n')
  }
  return [
    `Translate the following text into ${targetName}. Keep all code snippets, file paths, commands, and technical identifiers untranslated. Note that you should only output the translated result without any additional explanation:`,
    ``,
    source
  ].join('\n')
}

/** Assemble the bilingual card markdown: original paragraph, translation as blockquote. */
export function cardMarkdown(segments: CardSegment[]): string {
  return segments
    .map((s) => {
      switch (s.kind) {
        case 'pair':
          return `${s.src}\n\n> ${s.dst.replace(/\n/g, '\n> ')}`
        case 'code':
          return s.text
        case 'codeRef':
          return `*[code block ↑ ${s.lines} lines]*`
      }
    })
    .join('\n\n')
}

/**
 * Concatenated text of an assistant message — a session entry's message or an
 * event payload, any shape. Undefined for other roles or when it has no text.
 */
export function assistantMessageText(message: unknown): string | undefined {
  if (!isRecord(message) || message.role !== 'assistant') return undefined
  const content = message.content
  if (!Array.isArray(content)) return undefined
  const text = content
    .filter(
      (c): c is { type: 'text'; text: string } =>
        isRecord(c) && c.type === 'text' && typeof c.text === 'string'
    )
    .map((c) => c.text)
    .join('\n')
    .trim()
  return text.length > 0 ? text : undefined
}

/**
 * Concatenated thinking/reasoning blocks of an assistant message. Undefined
 * for other roles or when no non-empty thinking block is present.
 */
export function assistantThinkingText(message: unknown): string | undefined {
  if (!isRecord(message) || message.role !== 'assistant') return undefined
  const content = message.content
  if (!Array.isArray(content)) return undefined
  const parts: string[] = []
  for (const c of content) {
    if (!isRecord(c) || c.type !== 'thinking') continue
    const raw =
      typeof c.thinking === 'string' ? c.thinking : typeof c.text === 'string' ? c.text : ''
    const trimmed = raw.trim()
    if (trimmed.length > 0) parts.push(trimmed)
  }
  const thinking = parts.join('\n\n').trim()
  return thinking.length > 0 ? thinking : undefined
}

/** Whether a message is a final assistant reply (not continuing with tool calls). */
export function isFinalAssistantMessage(message: unknown): boolean {
  if (!isRecord(message) || message.role !== 'assistant') return false
  if (message.stopReason === 'toolUse') return false
  const content = message.content
  if (Array.isArray(content) && content.some((c) => isRecord(c) && c.type === 'toolCall')) {
    return false
  }
  return true
}

/**
 * Text of a *final* assistant reply. Undefined when the message continues
 * with tool calls: that is an intermediate agent turn, and translating it
 * would add a card (and a billed side-call) at every step of a tool-using
 * conversation.
 */
export function finalAssistantReplyText(message: unknown): string | undefined {
  if (!isFinalAssistantMessage(message)) return undefined
  return assistantMessageText(message)
}

/**
 * Whether text is substantial enough to auto-translate. Counts both
 * whitespace-delimited words and CJK characters so non-spaced scripts work too.
 */
export function meetsAutoTranslateLength(text: string, minUnits: number): boolean {
  const words = text.split(/\s+/).filter(Boolean).length
  if (words >= minUnits) return true
  const cjk = text.match(/[\u4e00-\u9fff\u3040-\u30ff\uac00-\ud7af]/gu)?.length ?? 0
  return cjk >= minUnits
}

/**
 * Best-effort script check used ONLY by auto-translate so a reply (or thinking)
 * that is already written in the user's native language is not redundantly
 * translated into itself (e.g. English thinking + Chinese reply when native=zh-CN).
 * Manual `/translate` never calls this.
 */
export function isAlreadyInNativeLanguage(
  text: string,
  nativeCode: string,
  minLetters = 8
): boolean {
  const stripped = text
    .replace(/```[\s\S]*?```/g, ' ')
    .replace(/~~~[\s\S]*?~~~/g, ' ')
    .replace(/`[^`\n]+`/g, ' ')
    .replace(/https?:\/\/\S+/gi, ' ')
    .replace(/@\S+/g, ' ')
    .replace(/(?:~|\.{1,2})?\/[^\s`"'<>()]+/g, ' ')
  const letters = stripped.match(/\p{L}/gu)
  if (!letters || letters.length < minLetters) return false

  const base = nativeCode.trim().toLowerCase().split('-')[0]
  const total = letters.length
  if (base === 'zh' || base === 'yue') {
    const han = stripped.match(/\p{Script=Han}/gu)?.length ?? 0
    return han / total >= 0.45
  }
  if (base === 'ja') {
    const kana = stripped.match(/[\p{Script=Hiragana}\p{Script=Katakana}]/gu)?.length ?? 0
    const han = stripped.match(/\p{Script=Han}/gu)?.length ?? 0
    return kana >= 2 && (kana + han) / total >= 0.45
  }
  if (base === 'ko') {
    const hangul = stripped.match(/\p{Script=Hangul}/gu)?.length ?? 0
    return hangul / total >= 0.45
  }
  if (base === 'ru' || base === 'uk') {
    const cyrillic = stripped.match(/\p{Script=Cyrillic}/gu)?.length ?? 0
    return cyrillic / total >= 0.5
  }
  if (base === 'ar') {
    const arabic = stripped.match(/\p{Script=Arabic}/gu)?.length ?? 0
    return arabic / total >= 0.5
  }
  return false
}

// ---------------------------------------------------------------------------
// Standalone OpenAI-compatible endpoint helpers (pure, zero I/O)
// ---------------------------------------------------------------------------

/** Normalize a base URL to a `/chat/completions` endpoint URL. */
export function normalizeChatCompletionsUrl(baseUrl: string): string {
  const trimmed = baseUrl.trim().replace(/\/+$/, '')
  if (!trimmed) return ''
  if (/\/chat\/completions$/i.test(trimmed)) return trimmed
  if (/\/v\d+$/i.test(trimmed)) return `${trimmed}/chat/completions`
  return `${trimmed}/v1/chat/completions`
}

/** Normalize a base URL to a `/models` discovery endpoint URL. */
export function normalizeModelsUrl(baseUrl: string): string {
  const trimmed = baseUrl.trim().replace(/\/+$/, '')
  if (!trimmed) return ''
  if (/\/models$/i.test(trimmed)) return trimmed
  if (/\/chat\/completions$/i.test(trimmed)) {
    return trimmed.replace(/\/chat\/completions$/i, '/models')
  }
  if (/\/v\d+$/i.test(trimmed)) return `${trimmed}/models`
  return `${trimmed}/v1/models`
}

/** Extract the referenced environment variable name from `$VAR` or `${VAR}`, if any. */
export function envVarRefName(raw: string | undefined): string | undefined {
  if (!raw) return undefined
  const trimmed = raw.trim()
  const match = trimmed.match(/^\$(?:\{([A-Za-z_][A-Za-z0-9_]*)\}|([A-Za-z_][A-Za-z0-9_]*))$/)
  return match ? (match[1] ?? match[2]) : undefined
}

/**
 * Resolve a literal key or `$ENV_VAR` / `${ENV_VAR}` reference against `env`.
 * Returns `missingEnv` when an env reference is unset so callers can report it clearly.
 */
export function resolveEndpointApiKey(
  raw: string | undefined,
  env: Record<string, string | undefined>
): { apiKey?: string; missingEnv?: string } {
  if (!raw || !raw.trim()) return {}
  const envName = envVarRefName(raw)
  if (envName) {
    const value = env[envName]?.trim()
    return value ? { apiKey: value } : { missingEnv: envName }
  }
  return { apiKey: raw.trim() }
}

/** Strip `<think>...</think>` blocks emitted by local reasoning models (e.g. Qwen3 / DeepSeek-R1). */
export function stripThinkTags(text: string): string {
  return text.replace(/<think>[\s\S]*?<\/think>/gi, '').trim()
}

/** Extract assistant text from an OpenAI-compatible chat/completions JSON response. */
export function extractOpenAiCompletionText(
  payload: unknown,
  stripThinking = true
): string | undefined {
  if (!isRecord(payload) || !Array.isArray(payload.choices) || payload.choices.length === 0) {
    return undefined
  }
  const first = payload.choices[0]
  if (!isRecord(first) || !isRecord(first.message)) return undefined
  const content = first.message.content
  let text = ''
  if (typeof content === 'string') {
    text = content
  } else if (Array.isArray(content)) {
    text = content
      .filter(
        (part): part is { type?: string; text: string } =>
          isRecord(part) && typeof part.text === 'string'
      )
      .map((part) => part.text)
      .join('\n')
  }
  const cleaned = stripThinking ? stripThinkTags(text) : text.trim()
  return cleaned.length > 0 ? cleaned : undefined
}

/** Extract model IDs from an OpenAI-compatible `GET /models` JSON response. */
export function extractOpenAiModelIds(payload: unknown): string[] {
  if (!isRecord(payload)) return []
  const list = Array.isArray(payload.data)
    ? payload.data
    : Array.isArray(payload.models)
      ? payload.models
      : []
  const ids = new Set<string>()
  for (const item of list) {
    if (typeof item === 'string' && item.trim()) {
      ids.add(item.trim())
    } else if (isRecord(item)) {
      const id =
        typeof item.id === 'string'
          ? item.id.trim()
          : typeof item.name === 'string'
            ? item.name.trim()
            : ''
      if (id) ids.add(id)
    }
  }
  return [...ids].sort((a, b) => a.localeCompare(b))
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null
}

/** The subset of a registry model a reference can be matched against. */
export interface ModelRefLike {
  provider: string
  id: string
}

export type ModelResolution<M extends ModelRefLike> =
  /** Resolved to a model with configured auth. */
  | { kind: 'found'; model: M }
  /** Resolved, but the model's provider has no configured auth. */
  | { kind: 'needsAuth'; model: M }
  /** Several configured-auth models match a bare id. */
  | { kind: 'ambiguous'; candidates: M[] }
  /** Only unconfigured providers' catalogs list this bare id. */
  | { kind: 'noAuthAnywhere'; candidates: M[] }
  | { kind: 'none' }

function decide<M extends ModelRefLike>(
  matches: M[]
): { kind: 'found'; model: M } | { kind: 'ambiguous'; candidates: M[] } | undefined {
  if (matches.length === 1) return { kind: 'found', model: matches[0] }
  if (matches.length > 1) return { kind: 'ambiguous', candidates: matches }
  return undefined
}

/**
 * Resolve a user-supplied model reference the way pi's CLI `-m` does
 * (`core/model-resolver.ts`, not re-exported by the package):
 *
 * 1. When the prefix before the first slash names a known provider, prefer
 *    the `provider/id` interpretation ("zai/glm-5" is zai's glm-5, not a
 *    gateway model whose id is literally "zai/glm-5").
 * 2. If that interpretation exists only without auth while exactly one
 *    configured-auth model's raw id equals the whole reference, prefer the
 *    authenticated one (ids like "xiaomi/mimo-v2.5-pro" where the prefix
 *    happens to name a provider).
 * 3. Otherwise fall back to matching the whole reference as a canonical
 *    `provider/id` or a raw model id — OpenRouter-style ids keep working.
 *
 * All comparisons are case-insensitive. `available` is the configured-auth
 * subset of `catalog`; pass the same list twice to resolve identity only.
 */
export function resolveModelReference<M extends ModelRefLike>(
  reference: string,
  available: readonly M[],
  catalog: readonly M[]
): ModelResolution<M> {
  const ref = reference.trim().toLowerCase()
  if (!ref) return { kind: 'none' }

  const slash = ref.indexOf('/')
  if (slash > 0 && slash < ref.length - 1) {
    const prefix = ref.slice(0, slash)
    if (catalog.some((m) => m.provider.toLowerCase() === prefix)) {
      const id = ref.slice(slash + 1)
      const inProvider = (models: readonly M[]) =>
        models.filter((m) => m.provider.toLowerCase() === prefix && m.id.toLowerCase() === id)
      const availableHit = decide(inProvider(available))
      if (availableHit) return availableHit
      const catalogHit = decide(inProvider(catalog))
      if (catalogHit?.kind === 'found') {
        const rawMatches = available.filter((m) => m.id.toLowerCase() === ref)
        if (rawMatches.length === 1) return { kind: 'found', model: rawMatches[0] }
        return { kind: 'needsAuth', model: catalogHit.model }
      }
      // Known provider but no such model under it: fall through — the whole
      // reference may still be a raw model id elsewhere.
    }
  }

  const whole = (models: readonly M[]) =>
    models.filter(
      (m) => m.id.toLowerCase() === ref || `${m.provider}/${m.id}`.toLowerCase() === ref
    )
  const availableHit = decide(whole(available))
  if (availableHit) return availableHit
  const catalogHit = decide(whole(catalog))
  if (catalogHit?.kind === 'found') return { kind: 'needsAuth', model: catalogHit.model }
  if (catalogHit?.kind === 'ambiguous') {
    return { kind: 'noAuthAnywhere', candidates: catalogHit.candidates }
  }
  return { kind: 'none' }
}

/**
 * Resolve a reference persisted in the config. Unlike interactive input, a
 * saved canonical `provider/id` is an already-disambiguated answer: restore
 * it exactly from the catalog — reporting `needsAuth` when its provider lost
 * auth, so side-calls fail visibly instead of being silently re-routed to an
 * authed provider whose raw id happens to spell the same. A ref whose prefix
 * names a known provider but whose exact model left the catalog (dropped or
 * renamed) resolves to nothing — the caller falls back to the session model —
 * rather than raw-matching the string onto another provider's lookalike id.
 * Only refs not interpretable as a provider choice (hand-edited bare ids, or
 * raw ids whose prefix is no provider) fall back to the interactive
 * {@link resolveModelReference} semantics.
 */
export function resolveStoredModelReference<M extends ModelRefLike>(
  reference: string,
  available: readonly M[],
  catalog: readonly M[]
): ModelResolution<M> {
  const ref = reference.trim().toLowerCase()
  if (!ref) return { kind: 'none' }

  const exact = decide(catalog.filter((m) => `${m.provider}/${m.id}`.toLowerCase() === ref))
  if (exact?.kind === 'found') {
    const authed = available.some(
      (m) => m.provider === exact.model.provider && m.id === exact.model.id
    )
    return authed ? exact : { kind: 'needsAuth', model: exact.model }
  }

  const slash = ref.indexOf('/')
  if (slash > 0 && catalog.some((m) => m.provider.toLowerCase() === ref.slice(0, slash))) {
    return { kind: 'none' }
  }

  return resolveModelReference(reference, available, catalog)
}
