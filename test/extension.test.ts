import * as fs from 'node:fs'
import * as path from 'node:path'
import { afterAll, afterEach, beforeEach, expect, it, vi } from 'vitest'
import {
  fauxAssistantMessage,
  fauxProvider,
  getCurrentSystemPrompt,
  InMemoryCredentialStore
} from '@earendil-works/pi-ai'
import type { FauxProviderHandle } from '@earendil-works/pi-ai'
import {
  createAgentSession,
  DefaultResourceLoader,
  initTheme,
  ModelRuntime,
  SessionManager,
  SettingsManager
} from '@earendil-works/pi-coding-agent'
import type { AgentSession } from '@earendil-works/pi-coding-agent'
import languageTutor from '../language-learn.ts'

const { testHome } = await vi.hoisted(async () => {
  const tempFs = await import('node:fs')
  const tempOs = await import('node:os')
  const tempPath = await import('node:path')
  return {
    testHome: tempFs.mkdtempSync(tempPath.join(tempOs.tmpdir(), 'pi-language-tutor-test-'))
  }
})

vi.mock('node:os', async (importOriginal) => {
  const actual = await importOriginal<typeof import('node:os')>()
  return { ...actual, homedir: () => testHome }
})

let session: AgentSession
let faux: FauxProviderHandle
let notifications: string[]

beforeEach(async () => {
  fs.rmSync(path.join(testHome, '.pi'), { recursive: true, force: true })
  const runtime = await ModelRuntime.create({
    credentials: new InMemoryCredentialStore(),
    modelsPath: null,
    refreshOnCreate: false
  })
  faux = fauxProvider({
    provider: 'language-tutor-test',
    models: [{ id: 'faux-1' }, { id: 'faux-2' }]
  })
  runtime.registerNativeProvider(faux.provider)
  await runtime.refresh({ allowNetwork: false })
  const agentDir = path.join(testHome, '.pi', 'agent')
  const settings = SettingsManager.inMemory()
  const resources = new DefaultResourceLoader({
    cwd: testHome,
    agentDir,
    settingsManager: settings,
    extensionFactories: [languageTutor],
    noExtensions: true,
    noSkills: true,
    noPromptTemplates: true,
    noThemes: true,
    noContextFiles: true
  })
  await resources.reload()
  const result = await createAgentSession({
    cwd: testHome,
    agentDir,
    modelRuntime: runtime,
    model: faux.getModel(),
    resourceLoader: resources,
    sessionManager: SessionManager.inMemory(testHome),
    settingsManager: settings,
    noTools: 'all'
  })
  session = result.session
  if (result.extensionsResult.errors.length > 0) {
    throw new Error(`Extension load failed: ${JSON.stringify(result.extensionsResult.errors)}`)
  }
  notifications = []
  initTheme('dark', false)
  await session.bindExtensions({
    mode: 'tui',
    uiContext: {
      ...session.extensionRunner.getUIContext(),
      notify: (message) => notifications.push(message)
    }
  })
})

afterEach(() => session?.dispose())
afterAll(() => fs.rmSync(testHome, { recursive: true, force: true }))

it('renders the bilingual card created by /translate in Pi', async () => {
  session.sessionManager.appendMessage(fauxAssistantMessage('The result is ready.'))
  faux.setResponses([fauxAssistantMessage('{"t":["结果已经准备好了。"]}')])

  await session.prompt('/translate')

  const card = session.sessionManager
    .getBranch()
    .find((entry) => entry.type === 'custom' && entry.customType === 'lang-translation')
  expect(card?.type).toBe('custom')
  if (card?.type !== 'custom') throw new Error('Missing translation card')
  const component = session.extensionRunner.getEntryRenderer(card.customType)?.(
    card,
    { expanded: false },
    session.extensionRunner.getUIContext().theme
  )
  const rendered = component?.render(80).join('\n') ?? ''
  expect(rendered).toContain('The result is ready.')
  expect(rendered).toContain('结果已经准备好了。')
  expect(notifications).toEqual([])
})

it('warns immediately when a model change prevents context cache reuse', async () => {
  await session.prompt('/lang check context')
  await session.prompt('/lang model language-tutor-test/faux-1')
  notifications.length = 0

  await session.setModel(faux.getModel('faux-2')!)

  expect(notifications).toEqual([
    expect.stringContaining('the session model is language-tutor-test/faux-2')
  ])
})

it('automatically translates a settled reply once', async () => {
  await session.prompt('/lang check off')
  await session.prompt('/lang auto on')
  const source =
    'The result is ready and the updated function now handles every supported input without changing the public API.'
  faux.setResponses([
    fauxAssistantMessage(source),
    fauxAssistantMessage('{"t":["The updated function is ready."]}')
  ])

  await session.prompt('Explain the result.')

  const cards = () =>
    session.sessionManager
      .getBranch()
      .filter((entry) => entry.type === 'custom' && entry.customType === 'lang-translation')
  await expect.poll(cards).toHaveLength(1)
  expect(cards()[0]).toMatchObject({
    data: {
      segments: [{ kind: 'pair', src: source, dst: 'The updated function is ready.' }]
    }
  })
  await session.extensionRunner.emit({ type: 'agent_settled' })
  expect(cards()).toHaveLength(1)
  expect(faux.state.callCount).toBe(2)
})

it('replays the session prompt and request prefix when translating with context', async () => {
  await session.prompt('/lang check off')
  await session.prompt('/lang context on')
  const requests: { systemPrompt: string; roles: string[] }[] = []
  const reply = 'The result is ready.'
  faux.setResponses(
    [reply, '{"t":["结果已经准备好了。"]}'].map((text) => (context) => {
      requests.push({
        systemPrompt: getCurrentSystemPrompt(context.messages),
        roles: context.messages.map((message) => message.role)
      })
      return fauxAssistantMessage(text)
    })
  )

  await session.prompt('Explain the result.')
  await session.prompt('/translate')

  expect(requests).toHaveLength(2)
  expect(requests[0].systemPrompt).not.toBe('')
  expect(requests[1].systemPrompt).toBe(requests[0].systemPrompt)
  expect(requests.map((request) => request.roles)).toEqual([
    ['system', 'user'],
    ['system', 'user', 'user']
  ])
})

it('translates both thinking and reply in one card when thinking translation is enabled', async () => {
  await session.prompt('/lang check off')
  await session.prompt('/lang thinking final')
  notifications.length = 0

  session.sessionManager.appendMessage({
    ...fauxAssistantMessage('The patch fixes the race condition.'),
    content: [
      { type: 'thinking', thinking: 'I should check whether the lock is released on error.' },
      { type: 'text', text: 'The patch fixes the race condition.' }
    ]
  })
  faux.setResponses([
    fauxAssistantMessage('我应该检查出错时锁是否被释放。'),
    fauxAssistantMessage('{"t":["这个补丁修复了竞态条件。"]}')
  ])

  await session.prompt('/translate')

  const card = session.sessionManager
    .getBranch()
    .find((entry) => entry.type === 'custom' && entry.customType === 'lang-translation')
  expect(card?.type).toBe('custom')
  if (card?.type !== 'custom') throw new Error('Missing translation card')
  const component = session.extensionRunner.getEntryRenderer(card.customType)?.(
    card,
    { expanded: false },
    session.extensionRunner.getUIContext().theme
  )
  const rendered = component?.render(80).join('\n') ?? ''
  expect(rendered).toContain('思考译文')
  expect(rendered).toContain('我应该检查出错时锁是否被释放。')
  expect(rendered).toContain('The patch fixes the race condition.')
  expect(rendered).toContain('这个补丁修复了竞态条件。')
})

it('supports translated-only reply style and /translate thinking when thinking auto is off', async () => {
  await session.prompt('/lang check off')
  await session.prompt('/lang style translated')
  notifications.length = 0

  session.sessionManager.appendMessage({
    ...fauxAssistantMessage('Done updating the parser.'),
    content: [
      { type: 'thinking', thinking: 'Verify every edge case in the parser before replying.' },
      { type: 'text', text: 'Done updating the parser.' }
    ]
  })
  faux.setResponses([
    fauxAssistantMessage('已完成解析器更新。'),
    fauxAssistantMessage('回复前先核对解析器的每个边界情况。')
  ])

  await session.prompt('/translate')
  await session.prompt('/translate thinking')

  const cards = session.sessionManager
    .getBranch()
    .filter((entry) => entry.type === 'custom' && entry.customType === 'lang-translation')
  expect(cards).toHaveLength(2)
  expect(cards[0]).toMatchObject({ data: { text: '已完成解析器更新。' } })
  expect(
    (cards[0] as { data?: { segments?: unknown; thinking?: unknown } }).data?.segments
  ).toBeUndefined()
  expect((cards[0] as { data?: { thinking?: unknown } }).data?.thinking).toBeUndefined()
  expect(cards[1]).toMatchObject({ data: { thinking: '回复前先核对解析器的每个边界情况。' } })
})

it('configures and switches standalone API endpoints via /lang api commands', async () => {
  await session.prompt('/lang api set lmstudio http://127.0.0.1:1234/v1 qwen2.5-7b-instruct')
  expect(notifications.at(-1)).toContain('api=lmstudio (qwen2.5-7b-instruct)')

  await session.prompt('/lang api host')
  expect(notifications.at(-1)).toContain('api=host (omp/pi)')

  await session.prompt('/lang api lmstudio')
  expect(notifications.at(-1)).toContain('api=lmstudio (qwen2.5-7b-instruct)')
})

it('translates native-language user input into learning language when /lang input on', async () => {
  await session.prompt('/lang check off')
  await session.prompt('/lang input on')
  notifications.length = 0

  let seenUserPrompt = ''
  faux.setResponses([
    fauxAssistantMessage('How do I install and use it?'),
    (context) => {
      const lastUser = [...context.messages].reverse().find((m) => m.role === 'user')
      seenUserPrompt =
        typeof lastUser?.content === 'string'
          ? lastUser.content
          : Array.isArray(lastUser?.content)
            ? lastUser.content
                .filter((c): c is { type: 'text'; text: string } => c.type === 'text')
                .map((c) => c.text)
                .join('')
            : ''
      return fauxAssistantMessage('Run omp plugin install.')
    }
  ])

  await session.prompt('怎么安装使用', { source: 'interactive' })

  expect(seenUserPrompt).toBe('How do I install and use it?')
})
