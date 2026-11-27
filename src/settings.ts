/**
 * Settings: the /lang command (direct args + argument completions), the
 * interactive settings menu (styled like pi's built-in /settings), the status
 * bar, the standalone OpenAI-compatible API endpoint wizard, and the
 * context/model cache-mismatch warning.
 */

import type { ExtensionAPI, ExtensionContext } from '@earendil-works/pi-coding-agent'
import { loadConfig, saveConfig } from './config.ts'
import {
  ENDPOINT_PRESETS,
  getActiveEndpoint,
  isOmpRuntime,
  resolveModelReference,
  resolveStoredModelReference
} from './core.ts'
import type {
  ApiEndpointConfig,
  Config,
  InputTranslateMode,
  ThinkingTranslateMode,
  TranslateStyle
} from './core.ts'
import { fetchEndpointModels, testEndpointConnection } from './llm.ts'
import {
  isEscapeKey,
  SelectListComponent,
  SettingsMenuComponent,
  TextInputComponent,
  type MenuSettingItem,
  type SelectOption,
  type SimpleTheme
} from './tui.ts'

export const STATUS_KEY = 'language-learn'

/** Refresh the persistent status-bar segment from config. */
export function updateStatus(ctx: ExtensionContext, cfg: Config): void {
  if (!ctx.hasUI) return
  const parts: string[] = []
  if (cfg.check === 'off') parts.push('✏ lang off')
  if (cfg.inputTranslate === 'preview') parts.push('⇄ preview')
  else if (cfg.inputTranslate === 'submit') parts.push('⇄ in')
  if (cfg.auto) parts.push('🌐 auto')
  if (cfg.thinking !== 'off') parts.push(`💭 ${cfg.thinking}`)
  const active = getActiveEndpoint(cfg)
  if (active) parts.push(`⚡ ${active.name}`)
  ctx.ui.setStatus(STATUS_KEY, parts.length > 0 ? parts.join(' · ') : undefined)
}

/** Warn when a host model override defeats the whole point of context mode. */
export function warnOnCacheMismatch(ctx: ExtensionContext, cfg: Config): void {
  // Standalone endpoints always run context-free and never replay host prompt caches.
  if (getActiveEndpoint(cfg)) return
  const wantsContext = cfg.context || cfg.check === 'context'
  if (!wantsContext || !cfg.model || cfg.model === 'default' || !ctx.model) return
  const sessionModel = `${ctx.model.provider}/${ctx.model.id}`
  // A hand-edited config may hold a bare id or a differently-cased ref that
  // still resolves to the session model; compare resolved identities, not
  // the raw string — using the exact same resolution runLlm's resolveModel
  // uses, so the warning never contradicts what actually happens.
  const match = resolveStoredModelReference(
    cfg.model,
    ctx.modelRegistry.getAvailable(),
    ctx.modelRegistry.getAll()
  )
  const override =
    match.kind === 'found' || match.kind === 'needsAuth'
      ? `${match.model.provider}/${match.model.id}`
      : cfg.model
  if (override === sessionModel) return
  // Name the features actually running with context — a check-only warning
  // must not claim the cost is per translation.
  const contextual = [
    ...(cfg.context ? ['translations'] : []),
    ...(cfg.check === 'context' ? ['writing checks'] : [])
  ].join(' and ')
  ctx.ui.notify(
    `/lang model is ${override} but the session model is ${sessionModel} — context-mode ${contextual} can't reuse the session's prompt cache, so the whole history is re-billed at full input price on every one, and the entire conversation (not just the processed text) is sent to ${override}'s provider. Run "/lang model default" to follow the session model.`,
    'warning'
  )
}

/** Options for the host model pickers: default (session model) + configured-auth models. */
function modelOptions(ctx: ExtensionContext): SelectOption[] {
  return [
    { value: 'default', label: 'default', description: 'follow the session model' },
    ...ctx.modelRegistry.getAvailable().map((m) => ({
      value: `${m.provider}/${m.id}`,
      label: `${m.provider}/${m.id}`,
      description: m.name
    }))
  ]
}

/** Standalone model picker for bare `/lang model` — same list as the menu's submenu. */
async function openModelPicker(ctx: ExtensionContext, cfg: Config): Promise<void> {
  const selected = await ctx.ui.custom<string | undefined>((tui, theme, _kb, done) => {
    const options = modelOptions(ctx)
    const list = new SelectListComponent(options, Math.min(options.length, 10), theme)
    const preselect = options.findIndex((o) => o.value === (cfg.model ?? 'default'))
    if (preselect >= 0) list.setSelectedIndex(preselect)
    list.onSelect = (item) => done(item.value)
    list.onCancel = () => done(undefined)
    return {
      render: (width: number) => [
        theme.fg('accent', theme.bold(' Model')),
        '',
        ...list.render(width)
      ],
      invalidate: () => {},
      handleInput: (data: string) => {
        list.handleInput(data)
        tui.requestRender()
      }
    }
  })
  if (selected === undefined) return
  cfg.model = selected === 'default' ? undefined : selected
  saveConfig(cfg)
  if (cfg.model) warnOnCacheMismatch(ctx, cfg)
  updateStatus(ctx, cfg)
}

function saveAndActivateEndpoint(cfg: Config, name: string, endpoint: ApiEndpointConfig): void {
  cfg.endpoints = { ...cfg.endpoints, [name]: endpoint }
  cfg.activeEndpoint = name
  saveConfig(cfg)
}

function formatActiveEndpointValue(cfg: Config): string {
  const active = getActiveEndpoint(cfg)
  return active ? `${active.name} (${active.endpoint.model})` : 'host (omp/pi)'
}

async function runEndpointTestAndNotify(
  ctx: ExtensionContext,
  name: string,
  endpoint: ApiEndpointConfig
): Promise<void> {
  ctx.ui.notify(`Testing ${name} (${endpoint.model} @ ${endpoint.baseUrl})…`, 'info')
  const result = await testEndpointConnection(endpoint)
  if (result.ok) {
    ctx.ui.notify(
      `✓ ${name}/${endpoint.model} connected (${result.latencyMs}ms): "${result.reply.slice(0, 60)}"`,
      'info'
    )
  } else {
    ctx.ui.notify(`✗ ${name}/${endpoint.model} failed: ${result.error}`, 'warning')
  }
}

const LANG_USAGE =
  'Usage: /lang (menu) | /lang check off|on|context | /lang input off|submit|preview (on=preview) | /lang auto|context|tutor on|off | /lang thinking off|final|all | /lang style bilingual|translated | /lang native|learning <code> | /lang model [ref|default] | /lang api [host|<name>|set <name> <baseUrl> <model> [apiKey]|test [name]|remove <name>]'

const LANGUAGE_PRESETS: ReadonlyArray<{ code: string; name: string }> = [
  { code: 'en', name: 'English' },
  { code: 'zh-CN', name: '简体中文' },
  { code: 'zh-TW', name: '繁體中文' },
  { code: 'ja', name: '日本語' },
  { code: 'ko', name: '한국어' },
  { code: 'es', name: 'Español' },
  { code: 'fr', name: 'Français' },
  { code: 'de', name: 'Deutsch' },
  { code: 'pt', name: 'Português' },
  { code: 'ru', name: 'Русский' }
]
const CUSTOM_LANG = '__custom__'

const API_ACTION_HOST = '__host__'
const API_ACTION_DEEPSEEK = '__setup_deepseek__'
const API_ACTION_LMSTUDIO = '__setup_lmstudio__'
const API_ACTION_OLLAMA = '__setup_ollama__'
const API_ACTION_CUSTOM = '__setup_custom__'
const API_ACTION_TEST = '__test_active__'
const CUSTOM_MODEL = '__custom_model__'

const LANG_VALUE_COMPLETIONS: Record<string, string[]> = {
  check: ['off', 'on', 'context'],
  auto: ['on', 'off'],
  input: ['off', 'submit', 'preview', 'on'],
  thinking: ['off', 'final', 'all'],
  style: ['bilingual', 'translated'],
  context: ['on', 'off'],
  tutor: ['on', 'off'],
  native: ['zh-CN', 'ja', 'ko', 'es', 'fr', 'de', 'pt', 'ru', 'en'],
  learning: ['en', 'zh-CN', 'ja', 'ko', 'es', 'fr', 'de', 'pt', 'ru'],
  model: ['default'],
  api: ['host', 'off', 'set', 'test', 'remove', 'deepseek', 'lmstudio', 'ollama']
}

export interface SettingsDeps {
  /** Abort any in-flight review and hide its widget (check/tutor turned off). */
  disableReview(ctx: ExtensionContext): void
}

function sessionModelKey(ctx: ExtensionContext): string | undefined {
  return ctx.model ? `${ctx.model.provider}/${ctx.model.id}` : undefined
}

/** Register the /lang command, its settings menu, and the session_start status/warning. */
export function registerLangSettings(pi: ExtensionAPI, deps: SettingsDeps): void {
  /** Apply the review mode; shared by the menu and the direct command. */
  const applyCheckMode = (ctx: ExtensionContext, cfg: Config, mode: Config['check']) => {
    cfg.check = mode
    if (mode === 'off') deps.disableReview(ctx)
    if (mode === 'context') warnOnCacheMismatch(ctx, cfg)
    saveConfig(cfg)
    updateStatus(ctx, cfg)
  }

  /** Apply an `auto`/`context`/`tutor` toggle; shared by the menu and the direct command. */
  const applyToggle = (
    ctx: ExtensionContext,
    cfg: Config,
    key: 'auto' | 'context' | 'tutor',
    on: boolean
  ) => {
    if (key === 'tutor') {
      cfg.tutor = on
      // The shared widget may be showing a tutor panel right now; clear it.
      if (!on) deps.disableReview(ctx)
    } else if (key === 'auto') {
      cfg.auto = on
      if (on && !cfg.model && !getActiveEndpoint(cfg)) {
        ctx.ui.notify(
          'auto mode uses the session model — consider a cheaper one via /lang model or /lang api',
          'info'
        )
      }
    } else {
      cfg.context = on
      if (on) warnOnCacheMismatch(ctx, cfg)
    }
    saveConfig(cfg)
    updateStatus(ctx, cfg)
  }

  const applyInputMode = (ctx: ExtensionContext, cfg: Config, mode: InputTranslateMode) => {
    cfg.inputTranslate = mode
    if (mode !== 'off' && !cfg.model && !getActiveEndpoint(cfg)) {
      ctx.ui.notify(
        'input translate uses the session model — consider a fast local model via /lang api (e.g. LM Studio hy-mt3-1.8b)',
        'info'
      )
    }
    saveConfig(cfg)
    updateStatus(ctx, cfg)
  }

  const applyThinkingMode = (ctx: ExtensionContext, cfg: Config, mode: ThinkingTranslateMode) => {
    cfg.thinking = mode
    if (mode === 'all' && !cfg.model && !getActiveEndpoint(cfg)) {
      ctx.ui.notify(
        'thinking=all translates every turn — consider a fast/cheap model via /lang api (DeepSeek / LM Studio) or /lang model',
        'info'
      )
    }
    saveConfig(cfg)
    updateStatus(ctx, cfg)
  }

  const applyTranslateStyle = (ctx: ExtensionContext, cfg: Config, style: TranslateStyle) => {
    cfg.style = style
    saveConfig(cfg)
    updateStatus(ctx, cfg)
  }

  /**
   * Interactive API endpoint wizard (used both as a /lang submenu and via bare `/lang api`).
   * Supports switching presets, auto-discovering LM Studio/Ollama models via `GET /models`,
   * setting up DeepSeek/custom endpoints, and running a live connection test.
   */
  const createApiWizardComponent = (
    ctx: ExtensionContext,
    cfg: Config,
    tui: { requestRender(): void },
    theme: SimpleTheme,
    finish: (
      displayValue?: string,
      testTarget?: { name: string; endpoint: ApiEndpointConfig }
    ) => void
  ) => {
    type Step =
      | { kind: 'menu' }
      | { kind: 'inputName' }
      | { kind: 'inputBaseUrl' }
      | { kind: 'loadingModels' }
      | { kind: 'pickModel'; models: string[] }
      | { kind: 'inputModel'; hint: string }
      | { kind: 'inputApiKey'; hint: string }

    let step: Step = { kind: 'menu' }
    let draftName = ''
    let draftBaseUrl = ''
    let draftModel = ''
    let draftApiKey = ''
    let draftStripThinking = true
    let discoverSeq = 0

    const buildMenuOptions = (): SelectOption[] => {
      const saved = Object.entries(cfg.endpoints ?? {}).map(([name, ep]) => ({
        value: `saved:${name}`,
        label: name,
        description: `${ep.model} @ ${ep.baseUrl}`
      }))
      const active = getActiveEndpoint(cfg)
      return [
        {
          value: API_ACTION_HOST,
          label: 'host (omp/pi)',
          description: 'use the host session model or /lang model'
        },
        ...saved,
        {
          value: API_ACTION_DEEPSEEK,
          label: '+ Setup DeepSeek',
          description: 'https://api.deepseek.com/v1 (deepseek-chat)'
        },
        {
          value: API_ACTION_LMSTUDIO,
          label: '+ Setup LM Studio (local)',
          description: 'http://127.0.0.1:1234/v1 — auto-detect loaded models'
        },
        {
          value: API_ACTION_OLLAMA,
          label: '+ Setup Ollama (local)',
          description: 'http://127.0.0.1:11434/v1 — auto-detect local models'
        },
        {
          value: API_ACTION_CUSTOM,
          label: '+ Custom OpenAI-compatible…',
          description: 'enter name, baseUrl, model, and optional API key'
        },
        ...(active
          ? [
              {
                value: API_ACTION_TEST,
                label: `✓ Test active (${active.name})`,
                description: `ping ${active.endpoint.model} @ ${active.endpoint.baseUrl}`
              }
            ]
          : [])
      ]
    }

    const menuOptions = buildMenuOptions()
    const menuList = new SelectListComponent(menuOptions, Math.min(menuOptions.length, 12), theme)
    const activeName = cfg.activeEndpoint ? `saved:${cfg.activeEndpoint}` : API_ACTION_HOST
    const preselect = menuOptions.findIndex((o) => o.value === activeName)
    if (preselect >= 0) menuList.setSelectedIndex(preselect)

    let modelList: SelectListComponent | undefined
    const input = new TextInputComponent()

    const openInput = (initialValue: string) => {
      input.setValue(initialValue)
    }

    const saveDraftAndFinish = () => {
      const endpoint: ApiEndpointConfig = {
        baseUrl: draftBaseUrl.trim(),
        model: draftModel.trim(),
        ...(draftApiKey.trim() ? { apiKey: draftApiKey.trim() } : {}),
        stripThinking: draftStripThinking
      }
      saveAndActivateEndpoint(cfg, draftName.trim(), endpoint)
      updateStatus(ctx, cfg)
      finish(formatActiveEndpointValue(cfg))
    }

    const enterApiKeyStep = () => {
      const hint =
        draftName === 'deepseek'
          ? 'API key or $DEEPSEEK_API_KEY (enter to save, esc to cancel):'
          : 'API key or $ENV_VAR (leave empty for local LM Studio/Ollama, enter to save):'
      step = { kind: 'inputApiKey', hint }
      openInput(draftApiKey)
      tui.requestRender()
    }

    const enterModelInputStep = (hint: string) => {
      step = { kind: 'inputModel', hint }
      openInput(draftModel)
      tui.requestRender()
    }

    const startModelDiscovery = (skipDiscoveryForPreset = false) => {
      if (skipDiscoveryForPreset && draftModel) {
        enterModelInputStep('Model ID (enter to confirm, esc to go back):')
        return
      }
      step = { kind: 'loadingModels' }
      const seq = ++discoverSeq
      tui.requestRender()
      void fetchEndpointModels(draftBaseUrl, draftApiKey).then((models) => {
        if (seq !== discoverSeq || step.kind !== 'loadingModels') return
        if (models.length > 0) {
          const items: SelectOption[] = [
            ...models.map((m) => ({ value: m, label: m })),
            { value: CUSTOM_MODEL, label: 'custom…', description: 'Type model ID manually' }
          ]
          modelList = new SelectListComponent(items, Math.min(items.length, 10), theme)
          const idx = draftModel ? items.findIndex((i) => i.value === draftModel) : -1
          if (idx >= 0) modelList.setSelectedIndex(idx)
          modelList.onSelect = (item) => {
            if (item.value === CUSTOM_MODEL) {
              enterModelInputStep('Model ID (enter to confirm, esc to go back):')
            } else {
              draftModel = item.value
              if (draftName === 'lmstudio' || draftName === 'ollama') {
                saveDraftAndFinish()
              } else {
                enterApiKeyStep()
              }
            }
          }
          modelList.onCancel = () => {
            step = { kind: 'menu' }
            tui.requestRender()
          }
          step = { kind: 'pickModel', models }
          tui.requestRender()
        } else {
          enterModelInputStep(
            'Could not auto-fetch models — type Model ID (enter to confirm, esc to go back):'
          )
        }
      })
    }

    input.onSubmit = (rawValue) => {
      const value = rawValue.trim()
      if (step.kind === 'inputName') {
        if (!value || value === 'host') return
        draftName = value
        const existing = cfg.endpoints?.[draftName]
        draftBaseUrl = existing?.baseUrl ?? 'http://127.0.0.1:1234/v1'
        draftModel = existing?.model ?? ''
        draftApiKey = existing?.apiKey ?? ''
        step = { kind: 'inputBaseUrl' }
        openInput(draftBaseUrl)
        tui.requestRender()
      } else if (step.kind === 'inputBaseUrl') {
        if (!value) return
        draftBaseUrl = value
        startModelDiscovery(false)
      } else if (step.kind === 'inputModel') {
        if (!value) return
        draftModel = value
        if (draftName === 'lmstudio' || draftName === 'ollama') {
          saveDraftAndFinish()
        } else {
          enterApiKeyStep()
        }
      } else if (step.kind === 'inputApiKey') {
        draftApiKey = value
        saveDraftAndFinish()
      }
    }

    input.onEscape = () => {
      step = { kind: 'menu' }
      tui.requestRender()
    }

    menuList.onSelect = (item) => {
      if (item.value === API_ACTION_HOST) {
        cfg.activeEndpoint = undefined
        saveConfig(cfg)
        updateStatus(ctx, cfg)
        finish(formatActiveEndpointValue(cfg))
        return
      }
      if (item.value === API_ACTION_TEST) {
        const active = getActiveEndpoint(cfg)
        finish(undefined, active)
        return
      }
      if (item.value.startsWith('saved:')) {
        const name = item.value.slice('saved:'.length)
        if (cfg.endpoints?.[name]) {
          cfg.activeEndpoint = name
          saveConfig(cfg)
          updateStatus(ctx, cfg)
          finish(formatActiveEndpointValue(cfg))
        }
        return
      }
      if (item.value === API_ACTION_DEEPSEEK) {
        const preset = ENDPOINT_PRESETS.deepseek
        const existing = cfg.endpoints?.deepseek
        draftName = 'deepseek'
        draftBaseUrl = existing?.baseUrl ?? preset.baseUrl
        draftModel = existing?.model ?? preset.model
        draftApiKey = existing?.apiKey ?? preset.apiKey ?? '$DEEPSEEK_API_KEY'
        draftStripThinking = true
        enterModelInputStep('DeepSeek model ID (default: deepseek-chat, enter to confirm):')
        return
      }
      if (item.value === API_ACTION_LMSTUDIO || item.value === API_ACTION_OLLAMA) {
        const key = item.value === API_ACTION_LMSTUDIO ? 'lmstudio' : 'ollama'
        const preset = ENDPOINT_PRESETS[key]
        const existing = cfg.endpoints?.[key]
        draftName = key
        draftBaseUrl = existing?.baseUrl ?? preset.baseUrl
        draftModel = existing?.model ?? ''
        draftApiKey = existing?.apiKey ?? ''
        draftStripThinking = true
        startModelDiscovery(false)
        return
      }
      if (item.value === API_ACTION_CUSTOM) {
        draftName = ''
        draftBaseUrl = ''
        draftModel = ''
        draftApiKey = ''
        draftStripThinking = true
        step = { kind: 'inputName' }
        openInput('custom')
        tui.requestRender()
      }
    }

    menuList.onCancel = () => finish(undefined)

    return {
      render: (width: number) => {
        const header = theme.fg('accent', theme.bold(' API endpoint (OpenAI-compatible)'))
        if (step.kind === 'menu') {
          return [header, '', ...menuList.render(width)]
        }
        if (step.kind === 'loadingModels') {
          return [
            header,
            '',
            theme.fg('muted', ` Detecting models from ${draftBaseUrl}… (esc to cancel)`)
          ]
        }
        if (step.kind === 'pickModel') {
          if (!modelList) return [header, '', ...menuList.render(width)]
          return [
            header,
            theme.fg('muted', ` Select model for ${draftName} (${draftBaseUrl}):`),
            '',
            ...modelList.render(width)
          ]
        }
        const promptLabel =
          step.kind === 'inputName'
            ? ' Endpoint name (e.g. deepseek, lmstudio, siliconflow):'
            : step.kind === 'inputBaseUrl'
              ? ` Base URL for ${draftName} (e.g. http://127.0.0.1:1234/v1):`
              : ` ${step.hint}`
        return [header, '', theme.fg('muted', promptLabel), ...input.render(width, theme)]
      },
      invalidate: () => {},
      handleInput: (data: string) => {
        if (step.kind === 'menu') {
          menuList.handleInput(data)
        } else if (step.kind === 'loadingModels') {
          if (isEscapeKey(data)) {
            discoverSeq++
            step = { kind: 'menu' }
          }
        } else if (step.kind === 'pickModel') {
          modelList?.handleInput(data)
        } else {
          input.handleInput(data)
        }
        tui.requestRender()
      }
    }
  }

  /** Standalone API endpoint wizard for bare `/lang api`. */
  const openApiPicker = async (ctx: ExtensionContext, cfg: Config): Promise<void> => {
    const testTarget = await ctx.ui.custom<
      { name: string; endpoint: ApiEndpointConfig } | undefined
    >((tui, theme, _kb, done) =>
      createApiWizardComponent(ctx, cfg, tui, theme, (_val, toTest) => done(toTest))
    )
    if (testTarget) {
      await runEndpointTestAndNotify(ctx, testTarget.name, testTarget.endpoint)
    }
  }

  /** Interactive settings menu, styled like pi's built-in /settings. */
  const openSettingsMenu = async (ctx: ExtensionContext, cfg: Config) => {
    let pendingTest: { name: string; endpoint: ApiEndpointConfig } | undefined
    await ctx.ui.custom((tui, theme, _kb, done) => {
      /** Submenu: preset languages via SelectListComponent, plus a free-form "custom…" entry. */
      const languageSubmenu = (
        title: string,
        currentValue: string,
        submenuDone: (value?: string) => void
      ) => {
        let mode: 'list' | 'input' = 'list'

        const options: SelectOption[] = [
          ...LANGUAGE_PRESETS.map((p) => ({ value: p.code, label: p.code, description: p.name })),
          {
            value: CUSTOM_LANG,
            label: 'custom…',
            description: 'Type any language code (e.g. it, vi, th)'
          }
        ]
        const list = new SelectListComponent(options, options.length, theme)
        const preselect = options.findIndex((o) => o.value === currentValue)
        if (preselect >= 0) list.setSelectedIndex(preselect)

        const input = new TextInputComponent()
        input.onSubmit = (value) => {
          const code = value.trim()
          if (code) submenuDone(code)
        }
        input.onEscape = () => {
          mode = 'list'
        }

        list.onSelect = (item) => {
          if (item.value === CUSTOM_LANG) {
            mode = 'input'
          } else {
            submenuDone(item.value)
          }
        }
        list.onCancel = () => submenuDone(undefined)

        return {
          render: (width: number) => [
            theme.fg('accent', theme.bold(` ${title}`)),
            '',
            ...(mode === 'list'
              ? list.render(width)
              : [
                  theme.fg('muted', ' Language code (enter to confirm, esc to go back):'),
                  ...input.render(width, theme)
                ])
          ],
          invalidate: () => {},
          handleInput: (data: string) => {
            if (mode === 'list') {
              list.handleInput(data)
            } else {
              input.handleInput(data)
            }
          }
        }
      }

      /** Submenu: models with configured auth (same source as the built-in /model selector). */
      const modelSubmenu = (currentValue: string, submenuDone: (value?: string) => void) => {
        const options = modelOptions(ctx)
        const list = new SelectListComponent(options, Math.min(options.length, 10), theme)
        const preselect = options.findIndex((o) => o.value === currentValue)
        if (preselect >= 0) list.setSelectedIndex(preselect)
        list.onSelect = (item) => submenuDone(item.value)
        list.onCancel = () => submenuDone(undefined)
        return {
          render: (width: number) => [
            theme.fg('accent', theme.bold(' Model')),
            '',
            ...list.render(width)
          ],
          invalidate: () => {},
          handleInput: (data: string) => list.handleInput(data)
        }
      }

      const items: MenuSettingItem[] = [
        {
          id: 'check',
          section: '输入与写作',
          label: 'Writing check & tutor',
          currentValue: cfg.check,
          values: ['off', 'on', 'context'],
          description:
            'Review learning-language prompts (spelling/grammar) and teach native-language ones (words, grammar, expression) while the agent works — "context" lets the review see the conversation'
        },
        {
          id: 'tutor',
          label: 'Writing tutor',
          currentValue: cfg.tutor ? 'on' : 'off',
          values: ['on', 'off'],
          description:
            'Teach prompts written in your native language (words, grammar, whole-sentence expression). Off restores the check-only behavior'
        },
        {
          id: 'input',
          label: 'Translate input',
          currentValue: cfg.inputTranslate,
          values: ['off', 'submit', 'preview'],
          description:
            'Translate native-language prompts into your learning language: "preview" shows a live translation above the editor while typing (0ms send); "submit" translates on Enter only'
        },
        {
          id: 'auto',
          section: '回复与思考',
          label: 'Auto-translate reply',
          currentValue: cfg.auto ? 'on' : 'off',
          values: ['on', 'off'],
          description: 'Translate every final assistant response automatically (translation only)'
        },
        {
          id: 'thinking',
          label: 'Thinking translate',
          currentValue: cfg.thinking,
          values: ['off', 'final', 'all'],
          description:
            'Translate model thinking blocks (translation only, no grammar notes): "final" = final reply only, "all" = every turn including tool calls'
        },
        {
          id: 'style',
          label: 'Reply card style',
          currentValue: cfg.style,
          values: ['bilingual', 'translated'],
          description:
            '"bilingual" renders paragraph-by-paragraph original + translation; "translated" renders translation only'
        },
        {
          id: 'context',
          label: 'Translation context',
          currentValue: cfg.context ? 'on' : 'off',
          values: ['on', 'off'],
          description:
            'Let host-model translations see the whole conversation (reuses session prompt cache; ignored when a standalone API endpoint is active)'
        },
        {
          id: 'native',
          section: '语言与接口',
          label: 'Native language',
          currentValue: cfg.native,
          description: 'Translation target and explanation language',
          submenu: (current, submenuDone) =>
            languageSubmenu('Native language', current, submenuDone)
        },
        {
          id: 'learning',
          label: 'Learning language',
          currentValue: cfg.learning,
          description: 'The language you are practicing',
          submenu: (current, submenuDone) =>
            languageSubmenu('Learning language', current, submenuDone)
        },
        {
          id: 'api',
          label: 'API endpoint',
          currentValue: formatActiveEndpointValue(cfg),
          description:
            'Standalone OpenAI-compatible API (DeepSeek, LM Studio, Ollama, custom) or "host (omp/pi)" to reuse your session model',
          submenu: (_current, submenuDone) =>
            createApiWizardComponent(ctx, cfg, tui, theme, (val, toTest) => {
              if (toTest) {
                pendingTest = toTest
                submenuDone(undefined)
                done(undefined)
              } else {
                submenuDone(val)
              }
            })
        },
        {
          id: 'model',
          label: 'Host model',
          currentValue: cfg.model ?? 'default',
          description:
            'Host omp/pi model used when API endpoint is "host (omp/pi)" — "default" follows the session model',
          submenu: (current, submenuDone) => modelSubmenu(current, submenuDone)
        }
      ]

      const menu = new SettingsMenuComponent(
        items,
        theme,
        (id, newValue) => {
          if (id === 'check') {
            applyCheckMode(ctx, cfg, newValue as Config['check'])
          } else if (id === 'input') {
            applyInputMode(ctx, cfg, newValue as InputTranslateMode)
          } else if (id === 'auto' || id === 'context' || id === 'tutor') {
            applyToggle(ctx, cfg, id, newValue === 'on')
          } else if (id === 'thinking') {
            applyThinkingMode(ctx, cfg, newValue as ThinkingTranslateMode)
          } else if (id === 'style') {
            applyTranslateStyle(ctx, cfg, newValue as TranslateStyle)
          } else if (id === 'native' || id === 'learning') {
            cfg[id] = newValue
            saveConfig(cfg)
          } else if (id === 'model') {
            cfg.model = newValue === 'default' ? undefined : newValue
            saveConfig(cfg)
            if (cfg.model) warnOnCacheMismatch(ctx, cfg)
          }
        },
        () => done(undefined)
      )

      return {
        render: (width: number) => menu.render(width),
        invalidate: () => menu.invalidate(),
        handleInput: (data: string) => {
          menu.handleInput(data)
          tui.requestRender()
        }
      }
    })
    if (pendingTest) {
      await runEndpointTestAndNotify(ctx, pendingTest.name, pendingTest.endpoint)
    }
  }

  pi.registerCommand('lang', {
    description:
      'Language learning: /lang opens the settings menu; /lang <key> <value> sets directly',
    getArgumentCompletions: (prefix) => {
      const argMatch = prefix.match(/^(\S+)\s+(\S*)$/)
      if (argMatch) {
        const [, key, partial] = argMatch
        const cfg = loadConfig()
        const savedEndpoints = Object.keys(cfg.endpoints ?? {})
        const candidates =
          key === 'api'
            ? [...new Set([...LANG_VALUE_COMPLETIONS.api, ...savedEndpoints])]
            : (LANG_VALUE_COMPLETIONS[key] ?? [])
        const values = candidates.filter((v) => v.toLowerCase().startsWith(partial.toLowerCase()))
        return values.length > 0 ? values.map((v) => ({ value: `${key} ${v}`, label: v })) : null
      }
      const keys = [
        'on',
        'off',
        'check',
        'input',
        'auto',
        'thinking',
        'style',
        'context',
        'tutor',
        'native',
        'learning',
        'api',
        'model'
      ].filter((k) => k.startsWith(prefix.trim().toLowerCase()))
      return keys.length > 0
        ? keys.map((k) => ({ value: k === 'on' || k === 'off' ? k : `${k} `, label: k }))
        : null
    },
    handler: async (args, ctx) => {
      const cfg = loadConfig()
      const parts = args.trim().split(/\s+/).filter(Boolean)
      const [sub, value, ...rest] = parts

      const show = () => {
        const backend = formatActiveEndpointValue(cfg)
        ctx.ui.notify(
          `learning=${cfg.learning}  native=${cfg.native}  api=${backend}  model=${cfg.model ?? 'default'}  check=${cfg.check}  tutor=${cfg.tutor ? 'on' : 'off'}  input=${cfg.inputTranslate}  auto=${cfg.auto ? 'on' : 'off'}  thinking=${cfg.thinking}  style=${cfg.style}  context=${cfg.context ? 'on' : 'off'}`,
          'info'
        )
      }

      if (!sub) {
        if (ctx.hasUI && ctx.mode === 'tui') {
          await openSettingsMenu(ctx, cfg)
        } else {
          show()
        }
        return
      }

      switch (sub) {
        case 'on':
        case 'off':
          applyCheckMode(ctx, cfg, sub)
          break
        case 'check':
          if (value !== 'on' && value !== 'off' && value !== 'context') {
            ctx.ui.notify('Usage: /lang check off|on|context', 'warning')
            return
          }
          applyCheckMode(ctx, cfg, value)
          break
        case 'auto':
        case 'context':
        case 'tutor':
          if (value !== 'on' && value !== 'off') {
            ctx.ui.notify(`Usage: /lang ${sub} on|off`, 'warning')
            return
          }
          applyToggle(ctx, cfg, sub, value === 'on')
          break
        case 'input': {
          const normalized: InputTranslateMode | undefined =
            value === 'on'
              ? 'preview'
              : value === 'off' || value === 'submit' || value === 'preview'
                ? value
                : undefined
          if (!normalized) {
            ctx.ui.notify('Usage: /lang input off|submit|preview (on = preview)', 'warning')
            return
          }
          applyInputMode(ctx, cfg, normalized)
          break
        }
        case 'thinking':
          if (value !== 'off' && value !== 'final' && value !== 'all') {
            ctx.ui.notify('Usage: /lang thinking off|final|all', 'warning')
            return
          }
          applyThinkingMode(ctx, cfg, value)
          break
        case 'style':
          if (value !== 'bilingual' && value !== 'translated') {
            ctx.ui.notify('Usage: /lang style bilingual|translated', 'warning')
            return
          }
          applyTranslateStyle(ctx, cfg, value)
          break
        case 'native':
        case 'learning':
          if (!value) {
            ctx.ui.notify(`Usage: /lang ${sub} <language code, e.g. en, zh-CN, ja>`, 'warning')
            return
          }
          cfg[sub] = value
          saveConfig(cfg)
          updateStatus(ctx, cfg)
          break
        case 'api': {
          if (!value) {
            if (ctx.hasUI && ctx.mode === 'tui') {
              await openApiPicker(ctx, cfg)
              show()
            } else {
              show()
            }
            return
          }
          if (value === 'host' || value === 'off') {
            cfg.activeEndpoint = undefined
            saveConfig(cfg)
            updateStatus(ctx, cfg)
            break
          }
          if (value === 'set') {
            const [name, baseUrl, model, apiKey] = rest
            if (!name || name === 'host' || !baseUrl || !model) {
              ctx.ui.notify(
                'Usage: /lang api set <name> <baseUrl> <model> [apiKey|$ENV_VAR]',
                'warning'
              )
              return
            }
            saveAndActivateEndpoint(cfg, name, {
              baseUrl,
              model,
              ...(apiKey ? { apiKey } : {}),
              stripThinking: true
            })
            updateStatus(ctx, cfg)
            break
          }
          if (value === 'test') {
            const targetName = rest[0] ?? cfg.activeEndpoint
            if (!targetName || !cfg.endpoints?.[targetName]) {
              ctx.ui.notify(
                'No active standalone endpoint to test. Configure one with /lang api or /lang api set …',
                'warning'
              )
              return
            }
            await runEndpointTestAndNotify(ctx, targetName, cfg.endpoints[targetName])
            return
          }
          if (value === 'remove') {
            const name = rest[0]
            if (!name || !cfg.endpoints?.[name]) {
              ctx.ui.notify(`Endpoint not found: ${name ?? '(missing name)'}`, 'warning')
              return
            }
            const next = { ...cfg.endpoints }
            delete next[name]
            cfg.endpoints = Object.keys(next).length > 0 ? next : undefined
            if (cfg.activeEndpoint === name) cfg.activeEndpoint = undefined
            saveConfig(cfg)
            updateStatus(ctx, cfg)
            break
          }
          if (cfg.endpoints?.[value]) {
            cfg.activeEndpoint = value
            saveConfig(cfg)
            updateStatus(ctx, cfg)
            break
          }
          ctx.ui.notify(
            `Endpoint "${value}" is not configured yet. Run /lang api (menu) or /lang api set ${value} <baseUrl> <model> [apiKey]`,
            'warning'
          )
          return
        }
        case 'model':
          if (!value) {
            if (ctx.hasUI && ctx.mode === 'tui') {
              await openModelPicker(ctx, cfg)
              show()
            } else {
              ctx.ui.notify(
                'Usage: /lang model <provider/id>, a unique model id, or default',
                'warning'
              )
            }
            return
          }
          if (value === 'default') {
            cfg.model = undefined
          } else {
            // pi CLI's -m semantics: provider-prefix interpretation first,
            // auth-aware tiebreak, then the whole reference as a raw model id
            // (OpenRouter-style). The full catalog shapes the errors, to tell
            // "needs /login" apart from "does not exist".
            const resolved = resolveModelReference(
              value,
              ctx.modelRegistry.getAvailable(),
              ctx.modelRegistry.getAll()
            )
            if (resolved.kind === 'ambiguous') {
              const refs = resolved.candidates.map((m) => `${m.provider}/${m.id}`).join(', ')
              ctx.ui.notify(`Ambiguous model id: ${value} — use one of: ${refs}`, 'warning')
              return
            }
            if (resolved.kind === 'needsAuth') {
              ctx.ui.notify(
                `No auth configured for ${resolved.model.provider}/${resolved.model.id} — run /login ${resolved.model.provider} first`,
                'warning'
              )
              return
            }
            if (resolved.kind === 'noAuthAnywhere') {
              const refs = resolved.candidates.map((m) => `${m.provider}/${m.id}`).join(', ')
              ctx.ui.notify(
                `No auth configured for any provider of ${value} (${refs}) — run /login first`,
                'warning'
              )
              return
            }
            if (resolved.kind === 'none') {
              ctx.ui.notify(
                `Model not found: ${value} (expected <provider>/<id> or a unique model id)`,
                'warning'
              )
              return
            }
            const found = resolved.model
            cfg.model = `${found.provider}/${found.id}`
            warnOnCacheMismatch(ctx, cfg)
          }
          saveConfig(cfg)
          updateStatus(ctx, cfg)
          break
        default:
          ctx.ui.notify(LANG_USAGE, 'warning')
          return
      }

      show()
    }
  })

  let lastSeenModel: string | undefined

  pi.on('session_start', (_event, ctx) => {
    const cfg = loadConfig()
    lastSeenModel = sessionModelKey(ctx)
    updateStatus(ctx, cfg)
    warnOnCacheMismatch(ctx, cfg)
  })

  // Switching the session model mid-session (/model) can also create the
  // mismatch. omp has no 'model_select'; the closest signal is 'agent_start',
  // which fires before *every* agent turn, so only warn when the session model
  // actually changed since it was last seen.
  const isOmp = isOmpRuntime(pi)
  if (isOmp) {
    pi.on('agent_start', (_event, ctx) => {
      const current = sessionModelKey(ctx)
      if (current === lastSeenModel) return
      lastSeenModel = current
      warnOnCacheMismatch(ctx, loadConfig())
    })
  } else {
    pi.on('model_select', (_event, ctx) => {
      warnOnCacheMismatch(ctx, loadConfig())
    })
  }
}
