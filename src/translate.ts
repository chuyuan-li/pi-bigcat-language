/**
 * Translation:
 * - Translates assistant responses and thinking blocks (alt+t, /translate,
 *   auto mode, and thinking mode) without polluting LLM context.
 * - On omp, renders per-segment thinking translations live via a widget as
 *   soon as each thinking block finishes (`thinking_end`), and commits the
 *   permanent transcript card only once the agent is idle (`agent_end`) so
 *   `pi.sendMessage` never queues a steer/followUp turn.
 * - Optionally translates native-language user prompts into the learning
 *   language via the `input` transform hook (`/lang input on|off`).
 */

import type { ExtensionAPI, ExtensionContext } from '@earendil-works/pi-coding-agent'
import { loadConfig } from './config.ts'
import type { CardSegment, Config, Segment, TranslationCard } from './core.ts'
import {
  assistantMessageText,
  assistantThinkingText,
  buildHyMt3InputTranslatePrompt,
  buildHyMt3SegmentPrompt,
  buildHyMt3ThinkingTranslatePrompt,
  buildHyMt3WholeTranslatePrompt,
  buildInputTranslatePrompt,
  buildSegmentPrompt,
  buildThinkingTranslatePrompt,
  buildWholeTranslatePrompt,
  cardMarkdown,
  extractJson,
  HY_MT3_MAX_TRANSLATE_CHARS,
  isAlreadyInNativeLanguage,
  isFinalAssistantMessage,
  isHyMt3Model,
  isOmpRuntime,
  MAX_TRANSLATE_CHARS,
  meetsAutoTranslateLength,
  MIN_AUTO_THINKING_WORDS,
  MIN_AUTO_WORDS,
  parseHyMt3SegmentOutput,
  segmentMarkdown,
  SHORT_CODE_LINES,
  shouldTranslateUserInput,
  thinkingTranslationLabel,
  translationLabel
} from './core.ts'
import type { ForkContext, LlmTarget } from './llm.ts'
import { resolveLlmTarget, runTargetLlm } from './llm.ts'
import { STATUS_KEY, updateStatus } from './settings.ts'
import type { SimpleTheme } from './tui.ts'
import {
  createAccentRail,
  createPanelCard,
  renderMarkdownLines,
  wrapLine,
  wrapLines
} from './tui.ts'

const ENTRY_TYPE = 'lang-translation'
const THINKING_WIDGET_KEY = 'lang-thinking'
const INPUT_WIDGET_KEY = 'lang-input-origin'
const INPUT_PREVIEW_WIDGET_KEY = 'lang-input-preview'
const MAX_SEEN_KEYS = 64
const INPUT_TRANSLATE_TIMEOUT_MS = 10000
const INPUT_POLL_MS = 250
const INPUT_PREVIEW_DEBOUNCE_MS = 450

export interface TranslateDeps {
  /** Fork of the main session's last LLM request, for context mode. */
  makeFork(ctx: ExtensionContext): ForkContext | undefined
}

type ReplyPayload = { segments?: CardSegment[]; text?: string }

function recordSeen(seen: Set<string>, key: string): boolean {
  if (seen.has(key)) return false
  seen.add(key)
  if (seen.size > MAX_SEEN_KEYS) {
    const oldest = seen.values().next().value
    if (oldest !== undefined) seen.delete(oldest)
  }
  return true
}

function dedupeKey(text: string): string {
  return `${text.length}:${text.slice(0, 200)}`
}

function lastAssistantMessage(
  ctx: ExtensionContext,
  predicate: (msg: unknown) => boolean
): unknown {
  const branch = ctx.sessionManager.getBranch()
  for (let i = branch.length - 1; i >= 0; i--) {
    const entry = branch[i] as { type: string; message?: unknown }
    if (entry.type !== 'message') continue
    if (predicate(entry.message)) return entry.message
  }
  return undefined
}

async function runWithForkFallback<T>(
  ctx: ExtensionContext,
  fork: ForkContext | undefined,
  attempt: (activeFork?: ForkContext) => Promise<T | undefined>
): Promise<T | undefined> {
  let result: T | undefined
  try {
    result = await attempt(fork)
  } catch (err) {
    if (!fork || ctx.signal?.aborted) throw err
  }
  if (result === undefined && fork && !ctx.signal?.aborted) {
    result = await attempt(undefined)
  }
  return result
}

function isRuntimeIdle(ctx: ExtensionContext, agentBusy: boolean): boolean {
  const maybeIdle = (ctx as { isIdle?: () => boolean }).isIdle
  if (typeof maybeIdle === 'function') return maybeIdle()
  return !agentBusy
}

function formatThinkingSteps(steps: readonly string[]): string | undefined {
  const nonEmpty = steps.map((s) => s.trim()).filter((s) => s.length > 0)
  if (nonEmpty.length === 0) return undefined
  if (nonEmpty.length === 1) return nonEmpty[0]
  return nonEmpty.map((step, i) => `**[${i + 1}]** ${step}`).join('\n\n')
}

function formatCardFooter(meta?: { model: string; ms?: number }): string | undefined {
  if (!meta?.model) return undefined
  return meta.ms !== undefined ? `⚡ ${meta.model} · ${meta.ms}ms` : `⚡ ${meta.model}`
}

function showLiveThinkingWidget(
  ctx: ExtensionContext,
  native: string,
  steps: readonly (string | undefined)[],
  modelLabel?: string
): void {
  if (!ctx.hasUI) return
  const completed = steps
    .map((text, index) => (text ? { index: index + 1, text } : undefined))
    .filter((item): item is { index: number; text: string } => item !== undefined)
  if (completed.length === 0) return
  const latest = completed.at(-1)!
  const meta =
    completed.length > 1 ? `#${latest.index}${modelLabel ? ` · ${modelLabel}` : ''}` : modelLabel
  ctx.ui.setWidget(THINKING_WIDGET_KEY, (_tui, theme) =>
    createPanelCard(
      {
        title: theme.fg('muted', theme.bold(`💭 ${thinkingTranslationLabel(native)}`)),
        meta,
        borderColor: 'dim',
        theme
      },
      (width) => renderMarkdownLines(latest.text, width, theme)
    )
  )
}

function showInputOriginWidget(ctx: ExtensionContext, original: string): void {
  if (!ctx.hasUI) return
  const singleLine = original.replace(/\s+/g, ' ').trim()
  const preview = singleLine.length > 120 ? `${singleLine.slice(0, 117)}…` : singleLine
  ctx.ui.setWidget(INPUT_WIDGET_KEY, (_tui, theme) =>
    createAccentRail({ railChar: '│', railColor: 'dim', theme }, (width) =>
      wrapLines([`${theme.fg('dim', '⇄ 原文')}  ${theme.fg('muted', preview)}`], width)
    )
  )
}

function showInputPreviewWidget(
  ctx: ExtensionContext,
  text: string,
  state: 'loading' | 'ready',
  opts?: { learning?: string; modelLabel?: string; ms?: number }
): void {
  if (!ctx.hasUI) return
  ctx.ui.setWidget(INPUT_PREVIEW_WIDGET_KEY, (_tui, theme) =>
    createAccentRail(
      {
        railChar: '┃',
        railColor: state === 'ready' ? 'accent' : 'dim',
        theme,
        bg: theme.bg ? (line) => theme.bg!('customMessageBg', line) : undefined
      },
      (width) => {
        if (state === 'loading') {
          const tag = opts?.modelLabel ? `  ${theme.fg('dim', opts.modelLabel)}` : ''
          return wrapLine(
            `${theme.fg('accent', '⇄ 英文预览')}  ${theme.fg('muted', '◌ 翻译中…')}${tag}`,
            width
          )
        }
        const metaParts = [
          opts?.learning,
          opts?.ms !== undefined ? `${opts.ms}ms` : undefined,
          'Enter 0ms 直发'
        ].filter(Boolean)
        const header = `${theme.fg('accent', theme.bold('⇄ 英文预览'))}  ${theme.fg('dim', metaParts.join(' · '))}`
        const bodyLines = wrapLine(theme.fg('success', text), width)
        return [header, ...bodyLines]
      }
    )
  )
}

/** Wire up reply, thinking, and input translation. */
export function registerTranslation(pi: ExtensionAPI, deps: TranslateDeps): void {
  const seenReplyKeys = new Set<string>()
  const seenThinkingKeys = new Set<string>()
  let agentBusy = false
  let ompRunSeq = 0
  let liveThinkingSteps: Array<string | undefined> = []
  let pendingThinkingTasks: Promise<void>[] = []
  let pendingReplyTask: Promise<ReplyPayload | undefined> | undefined
  let runTargetLabel: string | undefined
  let runStartedAt = 0
  let previewCache:
    | { source: string; translated: string; targetLabel: string; learning: string; ms?: number }
    | undefined
  let previewPollTimer: ReturnType<typeof setInterval> | undefined
  let previewDebounceTimer: ReturnType<typeof setTimeout> | undefined
  let previewAbort: AbortController | undefined
  let lastObservedDraft = ''
  let previewWidgetVisible = false

  // Pi 1.0 card renderer: sleek rounded panel card with clean typography and optional metadata footer.
  const cardRenderer = (data: TranslationCard | undefined, theme: SimpleTheme | undefined) => {
    if (!data) return undefined
    const thinking = data.thinking?.trim()
    const replyMarkdown = data.segments ? cardMarkdown(data.segments) : data.text?.trim()
    if (!thinking && !replyMarkdown) return undefined

    const primaryLabel = replyMarkdown
      ? `🌐 ${translationLabel(data.native)}`
      : `💭 ${thinkingTranslationLabel(data.native)}`
    const styledTitle = theme
      ? theme.fg(replyMarkdown ? 'accent' : 'muted', theme.bold(primaryLabel))
      : primaryLabel
    const footerText = formatCardFooter(data.meta)

    return createPanelCard(
      {
        title: styledTitle,
        meta: data.segments ? 'bilingual' : undefined,
        borderColor: replyMarkdown ? 'accent' : 'dim',
        theme,
        bg: theme?.bg ? (line) => theme.bg!('customMessageBg', line) : undefined,
        footer: footerText ? (theme ? theme.fg('dim', footerText) : footerText) : undefined
      },
      (width) => {
        const lines: string[] = []
        if (thinking && replyMarkdown) {
          const label = `💭 ${thinkingTranslationLabel(data.native)}`
          lines.push(theme ? theme.fg('muted', theme.bold(label)) : label)
          lines.push(...renderMarkdownLines(thinking, width, theme))
          lines.push('')
          lines.push(
            theme
              ? theme.fg('dim', '─'.repeat(Math.min(width, 36)))
              : '─'.repeat(Math.min(width, 36))
          )
          lines.push('')
        } else if (thinking) {
          lines.push(...renderMarkdownLines(thinking, width, theme))
        }
        if (replyMarkdown) {
          lines.push(...renderMarkdownLines(replyMarkdown, width, theme))
        }
        return lines
      }
    )
  }

  const isOmp = isOmpRuntime(pi)
  if (isOmp) {
    // Let omp's built-in `custom_message` renderer draw our Markdown content
    // through omp's full native Markdown pipeline (syntax highlighting, bold,
    // inline code, tables, links, word-wrapping, and theme colors).
    // Strip our cards from `context` so they stay strictly visual and cost zero tokens.
    pi.on('context', (event) => {
      const filtered = event.messages.filter(
        (m) => !(m.role === 'custom' && (m as { customType?: string }).customType === ENTRY_TYPE)
      )
      if (filtered.length !== event.messages.length) {
        return { messages: filtered }
      }
      return undefined
    })
  } else {
    pi.registerEntryRenderer<TranslationCard>(ENTRY_TYPE, (entry, _opts, theme) =>
      cardRenderer(entry.data, theme)
    )
  }

  const emitCard = (card: TranslationCard): void => {
    if (isOmp) {
      const sections: string[] = []
      if (card.thinking) {
        sections.push(`#### 💭 ${thinkingTranslationLabel(card.native)}\n\n${card.thinking}`)
      }
      const replyMd = card.segments ? cardMarkdown(card.segments) : card.text
      if (replyMd) {
        const suffix = card.segments ? ' · 双语对照' : ''
        sections.push(`#### 🌐 ${translationLabel(card.native)}${suffix}\n\n${replyMd}`)
      }
      const footer = formatCardFooter(card.meta)
      const body = sections.join('\n\n---\n\n')
      const content = footer ? `${body}\n\n*${footer}*` : body
      // `excludeFromContext` is supported natively by omp; cast keeps Pi 1.0 types clean.
      const msg = {
        customType: ENTRY_TYPE,
        content,
        display: true,
        excludeFromContext: true,
        details: card
      } as Parameters<ExtensionAPI['sendMessage']>[0]
      pi.sendMessage(msg, { triggerTurn: false })
    } else {
      pi.appendEntry<TranslationCard>(ENTRY_TYPE, card)
    }
  }

  const buildBilingualSegments = async (
    source: string,
    cfg: Config,
    ctx: ExtensionContext,
    target: LlmTarget,
    fork?: ForkContext
  ): Promise<CardSegment[] | undefined> => {
    const segments = segmentMarkdown(source)
    const prose = segments.filter((s): s is Segment & { kind: 'prose' } => s.kind === 'prose')
    if (prose.length === 0) return undefined

    const proseTexts = prose.map((p) => p.text)
    let translations: string[] | undefined

    if (isHyMt3Model(target.modelId)) {
      const { prompt, delimiter } = buildHyMt3SegmentPrompt(proseTexts, cfg)
      const raw = await runTargetLlm(ctx, target, prompt, ctx.signal, fork)
      if (raw === undefined) return undefined
      translations = parseHyMt3SegmentOutput(raw, proseTexts.length, delimiter)
    } else {
      const raw = await runTargetLlm(
        ctx,
        target,
        buildSegmentPrompt(proseTexts, cfg, !!fork),
        ctx.signal,
        fork
      )
      if (raw === undefined) return undefined
      const parsed = extractJson<{ t?: unknown }>(raw)?.t
      if (
        Array.isArray(parsed) &&
        parsed.length === proseTexts.length &&
        parsed.every((t): t is string => typeof t === 'string')
      ) {
        translations = parsed
      }
    }

    if (!translations) return undefined

    let proseIndex = 0
    return segments.map((s): CardSegment => {
      if (s.kind === 'prose') {
        return { kind: 'pair', src: s.text, dst: translations[proseIndex++].trim() }
      }
      return s.lines <= SHORT_CODE_LINES
        ? { kind: 'code', text: s.text }
        : { kind: 'codeRef', lines: s.lines }
    })
  }

  const translateReplyText = async (
    source: string,
    cfg: Config,
    ctx: ExtensionContext,
    target: LlmTarget,
    fork?: ForkContext
  ): Promise<ReplyPayload | undefined> => {
    const useHyMt3 = isHyMt3Model(target.modelId)
    const clipped = source.slice(0, useHyMt3 ? HY_MT3_MAX_TRANSLATE_CHARS : MAX_TRANSLATE_CHARS)
    return runWithForkFallback(ctx, fork, async (activeFork) => {
      if (cfg.style === 'bilingual') {
        const segments = await buildBilingualSegments(clipped, cfg, ctx, target, activeFork)
        if (segments) return { segments }
      }
      const prompt = useHyMt3
        ? buildHyMt3WholeTranslatePrompt(clipped, cfg)
        : buildWholeTranslatePrompt(clipped, cfg, !!activeFork)
      const translated = await runTargetLlm(ctx, target, prompt, ctx.signal, activeFork)
      return translated ? { text: translated } : undefined
    })
  }

  const translateThinkingText = async (
    source: string,
    cfg: Config,
    ctx: ExtensionContext,
    target: LlmTarget,
    fork?: ForkContext
  ): Promise<string | undefined> => {
    const useHyMt3 = isHyMt3Model(target.modelId)
    const clipped = source.slice(0, useHyMt3 ? HY_MT3_MAX_TRANSLATE_CHARS : MAX_TRANSLATE_CHARS)
    return runWithForkFallback(ctx, fork, async (activeFork) => {
      const prompt = useHyMt3
        ? buildHyMt3ThinkingTranslatePrompt(clipped, cfg)
        : buildThinkingTranslatePrompt(clipped, cfg, !!activeFork)
      return runTargetLlm(ctx, target, prompt, ctx.signal, activeFork)
    })
  }

  /**
   * Translate `replySource` and/or `thinkingSource` in parallel and emit a single
   * custom card entry (used by manual `/translate`, `alt+t`, and non-omp auto mode).
   */
  const translateSources = async (
    ctx: ExtensionContext,
    opts: { auto?: boolean; replySource?: string; thinkingSource?: string }
  ) => {
    if (!ctx.hasUI) return
    const cfg = loadConfig()
    const notify = (msg: string) => {
      if (!opts.auto) ctx.ui.notify(msg, 'warning')
    }

    if (!opts.replySource && !opts.thinkingSource) {
      notify('No assistant message to translate')
      return
    }

    const target = resolveLlmTarget(ctx, cfg)
    if (!target) {
      notify('No model available for translation (set one with /lang model or /lang api)')
      return
    }

    const statusLabel = opts.replySource ? '🌐 translating…' : '💭 translating…'
    ctx.ui.setStatus(STATUS_KEY, statusLabel)
    const startedAt = Date.now()
    try {
      // Standalone OpenAI-compatible endpoints never replay the host session prefix.
      const fork = target.kind === 'host' && cfg.context ? deps.makeFork(ctx) : undefined
      const [thinkingResult, replyResult] = await Promise.all([
        opts.thinkingSource
          ? translateThinkingText(opts.thinkingSource, cfg, ctx, target, fork)
          : Promise.resolve(undefined),
        opts.replySource
          ? translateReplyText(opts.replySource, cfg, ctx, target, fork)
          : Promise.resolve(undefined)
      ])

      const card: TranslationCard = {
        native: cfg.native,
        ...(thinkingResult ? { thinking: thinkingResult } : {}),
        ...(replyResult?.segments ? { segments: replyResult.segments } : {}),
        ...(replyResult?.text ? { text: replyResult.text } : {}),
        meta: { model: target.label, ms: Date.now() - startedAt }
      }

      if (card.thinking || card.segments || card.text) {
        emitCard(card)
      } else {
        const hint =
          target.kind === 'endpoint'
            ? `Check /lang api test ${target.name} or switch back with /lang api host.`
            : 'Try /lang model <provider/id> or /lang api.'
        notify(
          `Translation failed for ${target.label} (missing API key, empty response, or unsupported side-call). ${hint}`
        )
      }
    } catch (err) {
      const detail = err instanceof Error && err.message ? `: ${err.message}` : ''
      notify(`Translation failed${detail}`)
    } finally {
      updateStatus(ctx, cfg)
    }
  }

  const clearPreviewTimers = () => {
    if (previewDebounceTimer) {
      clearTimeout(previewDebounceTimer)
      previewDebounceTimer = undefined
    }
    previewAbort?.abort()
    previewAbort = undefined
  }

  const hidePreviewWidget = (ctx: ExtensionContext) => {
    if (!previewWidgetVisible) return
    previewWidgetVisible = false
    if (ctx.hasUI) ctx.ui.setWidget(INPUT_PREVIEW_WIDGET_KEY, undefined)
  }

  const stopPreviewWatcher = (ctx?: ExtensionContext) => {
    clearPreviewTimers()
    if (previewPollTimer) {
      clearInterval(previewPollTimer)
      previewPollTimer = undefined
    }
    lastObservedDraft = ''
    if (ctx) hidePreviewWidget(ctx)
  }

  const startPreviewWatcher = (ctx: ExtensionContext) => {
    stopPreviewWatcher(ctx)
    if (!ctx.hasUI || ctx.mode !== 'tui') return
    if (typeof ctx.ui.getEditorText !== 'function') return

    const timer = setInterval(() => {
      const cfg = loadConfig()
      if (cfg.inputTranslate !== 'preview') {
        clearPreviewTimers()
        hidePreviewWidget(ctx)
        lastObservedDraft = ''
        return
      }

      let rawDraft = ''
      try {
        rawDraft = ctx.ui.getEditorText() ?? ''
      } catch {
        return
      }
      const draft = rawDraft.trim()
      if (draft === lastObservedDraft) return
      lastObservedDraft = draft

      clearPreviewTimers()
      if (!draft || !shouldTranslateUserInput(draft, cfg)) {
        hidePreviewWidget(ctx)
        return
      }

      const target = resolveLlmTarget(ctx, cfg)
      if (!target) {
        hidePreviewWidget(ctx)
        return
      }

      if (
        previewCache &&
        previewCache.source === draft &&
        previewCache.targetLabel === target.label &&
        previewCache.learning === cfg.learning
      ) {
        previewWidgetVisible = true
        showInputPreviewWidget(ctx, previewCache.translated, 'ready', {
          learning: cfg.learning,
          modelLabel: target.label,
          ms: previewCache.ms
        })
        return
      }

      previewDebounceTimer = setTimeout(() => {
        previewDebounceTimer = undefined
        const latestCfg = loadConfig()
        if (latestCfg.inputTranslate !== 'preview') return
        const latestTarget = resolveLlmTarget(ctx, latestCfg)
        if (!latestTarget) return

        const controller = new AbortController()
        previewAbort = controller
        previewWidgetVisible = true
        const startedAt = Date.now()
        showInputPreviewWidget(ctx, '', 'loading', { modelLabel: latestTarget.label })

        const prompt = isHyMt3Model(latestTarget.modelId)
          ? buildHyMt3InputTranslatePrompt(draft, latestCfg)
          : buildInputTranslatePrompt(draft, latestCfg)

        void runTargetLlm(ctx, latestTarget, prompt, controller.signal)
          .then((translated) => {
            if (controller.signal.aborted || lastObservedDraft !== draft) return
            const cleaned = translated?.trim()
            if (cleaned && cleaned !== draft) {
              const ms = Date.now() - startedAt
              previewCache = {
                source: draft,
                translated: cleaned,
                targetLabel: latestTarget.label,
                learning: latestCfg.learning,
                ms
              }
              previewWidgetVisible = true
              showInputPreviewWidget(ctx, cleaned, 'ready', {
                learning: latestCfg.learning,
                modelLabel: latestTarget.label,
                ms
              })
            } else {
              hidePreviewWidget(ctx)
            }
          })
          .catch(() => {
            if (!controller.signal.aborted && lastObservedDraft === draft) {
              hidePreviewWidget(ctx)
            }
          })
      }, INPUT_PREVIEW_DEBOUNCE_MS)
      previewDebounceTimer.unref?.()
    }, INPUT_POLL_MS)

    timer.unref?.()
    previewPollTimer = timer
  }

  const ensurePreviewWatcher = (ctx: ExtensionContext) => {
    if (!previewPollTimer) startPreviewWatcher(ctx)
  }

  pi.on('session_start', (_event, ctx) => {
    startPreviewWatcher(ctx)
  })

  pi.on('session_shutdown', (_event, ctx) => {
    stopPreviewWatcher(ctx)
  })

  /**
   * Input translation: when `/lang input submit|preview` is active and the user
   * types in their native language, translate into `cfg.learning` before sending
   * to the model. Reuses the live preview cache in 0ms when available.
   */
  pi.on('input', async (event, ctx) => {
    const source = event.source as string | undefined
    if (source && source !== 'interactive' && source !== 'tui') return undefined
    if (!ctx.hasUI || ctx.mode !== 'tui') return undefined

    ensurePreviewWatcher(ctx)
    clearPreviewTimers()
    hidePreviewWidget(ctx)
    lastObservedDraft = ''

    const cfg = loadConfig()
    if (cfg.inputTranslate === 'off') {
      ctx.ui.setWidget(INPUT_WIDGET_KEY, undefined)
      return undefined
    }

    if (!shouldTranslateUserInput(event.text, cfg)) {
      ctx.ui.setWidget(INPUT_WIDGET_KEY, undefined)
      return undefined
    }

    const target = resolveLlmTarget(ctx, cfg)
    if (!target) return undefined

    const trimmed = event.text.trim()

    // Instant 0ms path: reuse translation already computed by the live preview.
    if (
      previewCache &&
      previewCache.source === trimmed &&
      previewCache.targetLabel === target.label &&
      previewCache.learning === cfg.learning
    ) {
      const cached = previewCache.translated
      previewCache = undefined
      showInputOriginWidget(ctx, trimmed)
      return {
        action: 'transform',
        handled: false,
        text: cached,
        images: event.images
      } as unknown as { action: 'transform'; text: string; images?: typeof event.images }
    }

    const useHyMt3 = isHyMt3Model(target.modelId)
    const prompt = useHyMt3
      ? buildHyMt3InputTranslatePrompt(trimmed, cfg)
      : buildInputTranslatePrompt(trimmed, cfg)

    ctx.ui.setStatus(STATUS_KEY, '⇄ translating input…')
    const controller = new AbortController()
    const timeout = setTimeout(() => controller.abort(), INPUT_TRANSLATE_TIMEOUT_MS)
    try {
      const translated = await runTargetLlm(ctx, target, prompt, controller.signal)
      const cleaned = translated?.trim()
      if (cleaned && cleaned !== trimmed) {
        showInputOriginWidget(ctx, trimmed)
        // `action: 'transform'` is Pi 1.0; `handled: false` + `text` is omp.
        return {
          action: 'transform',
          handled: false,
          text: cleaned,
          images: event.images
        } as unknown as { action: 'transform'; text: string; images?: typeof event.images }
      }
      return undefined
    } catch (err) {
      const detail = err instanceof Error && err.message ? ` (${err.message})` : ''
      ctx.ui.notify(`Input translation failed${detail} — sending original text`, 'warning')
      return undefined
    } finally {
      clearTimeout(timeout)
      updateStatus(ctx, cfg)
    }
  })

  const translateLastManual = async (ctx: ExtensionContext, mode: 'default' | 'thinking') => {
    const cfg = loadConfig()
    if (mode === 'thinking') {
      const msg = lastAssistantMessage(ctx, (m) => assistantThinkingText(m) !== undefined)
      const thinkingSource = assistantThinkingText(msg)
      if (!thinkingSource) {
        if (ctx.hasUI) ctx.ui.notify('No assistant thinking to translate', 'warning')
        return
      }
      await translateSources(ctx, { thinkingSource })
      return
    }

    const msg = lastAssistantMessage(
      ctx,
      (m) =>
        assistantMessageText(m) !== undefined ||
        (cfg.thinking !== 'off' && assistantThinkingText(m) !== undefined)
    )
    const replySource = assistantMessageText(msg)
    const thinkingSource = cfg.thinking !== 'off' ? assistantThinkingText(msg) : undefined
    await translateSources(ctx, { replySource, thinkingSource })
  }

  pi.registerShortcut('alt+t', {
    description: 'Translate the last assistant response (and thinking if enabled)',
    handler: (ctx) => translateLastManual(ctx, 'default')
  })

  pi.registerCommand('translate', {
    description:
      'Translate the last assistant response into your native language (/translate thinking for thinking only)',
    getArgumentCompletions: (prefix) => {
      const trimmed = prefix.trim().toLowerCase()
      return 'thinking'.startsWith(trimmed) ? [{ value: 'thinking', label: 'thinking' }] : null
    },
    handler: async (args, ctx) => {
      const sub = args.trim().toLowerCase()
      await translateLastManual(ctx, sub === 'thinking' ? 'thinking' : 'default')
    }
  })

  if (isOmp) {
    /**
     * omp lifecycle:
     * 1. NEVER call `pi.sendMessage` while the agent is streaming — omp queues
     *    mid-stream `sendMessage` calls as `steer` messages, which trigger
     *    unwanted extra LLM turns (infinite loop).
     * 2. Instead, start translating each thinking block immediately on
     *    `thinking_end` (or `turn_end` fallback) and show it live in the
     *    `lang-thinking` widget while the model continues working.
     * 3. Once `agent_end` completes and the runtime is idle, commit ONE
     *    permanent card (thinking + reply) with `triggerTurn: false` and clear
     *    the temporary live widget.
     */
    const enqueueOmpThinking = (
      ctx: ExtensionContext,
      cfg: Config,
      thinking: string,
      runId: number
    ): void => {
      if (isAlreadyInNativeLanguage(thinking, cfg.native)) return
      if (!meetsAutoTranslateLength(thinking, MIN_AUTO_THINKING_WORDS)) return
      if (!recordSeen(seenThinkingKeys, dedupeKey(thinking))) return

      const target = resolveLlmTarget(ctx, cfg)
      if (!target) return
      runTargetLabel = target.label
      if (runStartedAt === 0) runStartedAt = Date.now()

      const stepIndex = liveThinkingSteps.length
      liveThinkingSteps.push(undefined)
      const fork = target.kind === 'host' && cfg.context ? deps.makeFork(ctx) : undefined

      const task = translateThinkingText(thinking, cfg, ctx, target, fork)
        .then((translated) => {
          if (!translated || runId !== ompRunSeq) return
          liveThinkingSteps[stepIndex] = translated
          showLiveThinkingWidget(ctx, cfg.native, liveThinkingSteps, target.label)
        })
        .catch(() => {
          // silent in auto mode
        })
      pendingThinkingTasks.push(task)
    }

    pi.on('agent_start', (_event, ctx) => {
      ensurePreviewWatcher(ctx)
      agentBusy = true
      ompRunSeq++
      liveThinkingSteps = []
      pendingThinkingTasks = []
      pendingReplyTask = undefined
      runTargetLabel = undefined
      runStartedAt = 0
      if (ctx.hasUI) ctx.ui.setWidget(THINKING_WIDGET_KEY, undefined)
    })

    pi.on('message_update', (event, ctx) => {
      if (!ctx.hasUI || ctx.mode !== 'tui') return
      const cfg = loadConfig()
      if (cfg.thinking !== 'all') return
      const ame = (event as { assistantMessageEvent?: { type?: string; content?: string } })
        .assistantMessageEvent
      if (ame?.type !== 'thinking_end' || typeof ame.content !== 'string') return
      const thinking = ame.content.trim()
      if (thinking) enqueueOmpThinking(ctx, cfg, thinking, ompRunSeq)
    })

    pi.on('turn_end', (event, ctx) => {
      if (!ctx.hasUI || ctx.mode !== 'tui') return
      const cfg = loadConfig()
      const isFinal = isFinalAssistantMessage(event.message)

      if (cfg.thinking === 'all' || (cfg.thinking === 'final' && isFinal)) {
        const thinking = assistantThinkingText(event.message)
        if (thinking) enqueueOmpThinking(ctx, cfg, thinking, ompRunSeq)
      }

      if (cfg.auto && isFinal) {
        const text = assistantMessageText(event.message)
        if (
          text &&
          !isAlreadyInNativeLanguage(text, cfg.native) &&
          meetsAutoTranslateLength(text, MIN_AUTO_WORDS) &&
          recordSeen(seenReplyKeys, dedupeKey(text))
        ) {
          const target = resolveLlmTarget(ctx, cfg)
          if (target) {
            runTargetLabel = target.label
            if (runStartedAt === 0) runStartedAt = Date.now()
            const fork = target.kind === 'host' && cfg.context ? deps.makeFork(ctx) : undefined
            pendingReplyTask = translateReplyText(text, cfg, ctx, target, fork).catch(
              () => undefined
            )
          }
        }
      }
    })

    pi.on('agent_end', (_event, ctx) => {
      agentBusy = false
      if (!ctx.hasUI || ctx.mode !== 'tui') return
      const runId = ompRunSeq
      const thinkingTasks = pendingThinkingTasks
      const replyTask = pendingReplyTask
      const stepsRef = liveThinkingSteps
      pendingThinkingTasks = []
      pendingReplyTask = undefined

      if (thinkingTasks.length === 0 && !replyTask) return

      const cfg = loadConfig()
      void (async () => {
        ctx.ui.setStatus(STATUS_KEY, replyTask ? '🌐 translating…' : '💭 translating…')
        try {
          const [, replyResult] = await Promise.all([
            Promise.allSettled(thinkingTasks),
            replyTask ?? Promise.resolve(undefined)
          ])
          // Wait one tick after agent_end returns so omp flips isStreaming -> false
          // before sendMessage runs, preventing steer-queue turn re-triggering.
          await new Promise((resolve) => setTimeout(resolve, 50))
          if (runId !== ompRunSeq || agentBusy || !isRuntimeIdle(ctx, agentBusy)) return

          const combinedThinking = formatThinkingSteps(
            stepsRef.filter((s): s is string => typeof s === 'string')
          )
          const card: TranslationCard = {
            native: cfg.native,
            ...(combinedThinking ? { thinking: combinedThinking } : {}),
            ...(replyResult?.segments ? { segments: replyResult.segments } : {}),
            ...(replyResult?.text ? { text: replyResult.text } : {}),
            ...(runTargetLabel
              ? {
                  meta: {
                    model: runTargetLabel,
                    ms: runStartedAt > 0 ? Date.now() - runStartedAt : undefined
                  }
                }
              : {})
          }
          if (card.thinking || card.segments || card.text) {
            ctx.ui.setWidget(THINKING_WIDGET_KEY, undefined)
            emitCard(card)
          }
        } finally {
          updateStatus(ctx, cfg)
        }
      })()
    })
  } else {
    const maybeAutoTranslatePi = (
      ctx: ExtensionContext,
      message: unknown,
      opts?: { allowReply?: boolean; allowThinking?: boolean }
    ): void => {
      const cfg = loadConfig()
      const isFinal = isFinalAssistantMessage(message)

      let replySource: string | undefined
      if (opts?.allowReply !== false && cfg.auto && isFinal) {
        const text = assistantMessageText(message)
        if (
          text &&
          !isAlreadyInNativeLanguage(text, cfg.native) &&
          meetsAutoTranslateLength(text, MIN_AUTO_WORDS) &&
          recordSeen(seenReplyKeys, dedupeKey(text))
        ) {
          replySource = text
        }
      }

      let thinkingSource: string | undefined
      const wantThinking =
        opts?.allowThinking !== false &&
        (cfg.thinking === 'all' || (cfg.thinking === 'final' && isFinal))
      if (wantThinking) {
        const thinking = assistantThinkingText(message)
        if (
          thinking &&
          !isAlreadyInNativeLanguage(thinking, cfg.native) &&
          meetsAutoTranslateLength(thinking, MIN_AUTO_THINKING_WORDS) &&
          recordSeen(seenThinkingKeys, dedupeKey(thinking))
        ) {
          thinkingSource = thinking
        }
      }

      if (!replySource && !thinkingSource) return
      void translateSources(ctx, { auto: true, replySource, thinkingSource })
    }

    // pi: translate intermediate tool-call thinking on turn_end when thinking === 'all',
    // and translate final reply + final thinking once the agent settles.
    pi.on('turn_end', (event, ctx) => {
      if (!ctx.hasUI || ctx.mode !== 'tui') return
      if (loadConfig().thinking !== 'all') return
      if (isFinalAssistantMessage(event.message)) return
      maybeAutoTranslatePi(ctx, event.message, { allowReply: false, allowThinking: true })
    })
    pi.on('agent_settled', (_event, ctx) => {
      if (!ctx.hasUI || ctx.mode !== 'tui') return
      const cfg = loadConfig()
      if (!cfg.auto && cfg.thinking === 'off') return
      const msg = lastAssistantMessage(
        ctx,
        (m) => assistantMessageText(m) !== undefined || assistantThinkingText(m) !== undefined
      )
      maybeAutoTranslatePi(ctx, msg)
    })
  }
}
