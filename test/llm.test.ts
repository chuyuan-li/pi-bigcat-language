import { expect, it } from 'vitest'
import {
  fauxAssistantMessage,
  fauxProvider,
  getCurrentSystemPrompt,
  getCurrentTools,
  InMemoryCredentialStore
} from '@earendil-works/pi-ai'
import {
  createExtensionRuntime,
  ExtensionRunner,
  ModelRegistry,
  ModelRuntime,
  SessionManager
} from '@earendil-works/pi-coding-agent'
import { fetchEndpointModels, runEndpointLlm, runLlm, testEndpointConnection } from '../src/llm.ts'

it('preserves the session prompt, tools, and cache options in contextual completions', async () => {
  const runtime = await ModelRuntime.create({
    credentials: new InMemoryCredentialStore(),
    modelsPath: null,
    refreshOnCreate: false
  })
  const faux = fauxProvider({ provider: 'language-tutor-test' })
  runtime.registerNativeProvider(faux.provider)
  const session = SessionManager.inMemory()
  const runner = new ExtensionRunner(
    [],
    createExtensionRuntime(),
    process.cwd(),
    session,
    new ModelRegistry(runtime)
  )
  let request: unknown
  faux.setResponses([
    (context, options) => {
      request = {
        systemPrompt: getCurrentSystemPrompt(context.messages),
        tools: getCurrentTools(context.messages).map((tool) => tool.name),
        roles: context.messages.map((message) => message.role),
        reasoning: options?.reasoning,
        sessionId: options?.sessionId
      }
      return fauxAssistantMessage('Translated.')
    }
  ])

  const text = await runLlm(
    runner.createContext(),
    faux.getModel(),
    'Translate the reply.',
    undefined,
    {
      systemPrompt: 'Keep project terminology.',
      messages: [{ role: 'user', content: 'Earlier request.', timestamp: 0 }],
      tools: [{ name: 'read', description: 'Read a file.', parameters: { type: 'object' } }],
      reasoning: 'medium'
    }
  )

  expect({ text, request }).toEqual({
    text: 'Translated.',
    request: {
      systemPrompt: 'Keep project terminology.',
      tools: ['read'],
      roles: ['system', 'user', 'user'],
      reasoning: 'medium',
      sessionId: session.getSessionId()
    }
  })
})

it('routes virtual models through the Pi model runtime', async () => {
  const runtime = await ModelRuntime.create({
    credentials: new InMemoryCredentialStore(),
    modelsPath: null,
    refreshOnCreate: false
  })
  const faux = fauxProvider({ provider: 'language-tutor-test' })
  runtime.registerNativeProvider(faux.provider)
  runtime.registerVirtualModel({
    provider: 'language-tutor-router',
    id: 'auto',
    name: 'Automatic language model',
    route: () => ({ model: faux.getModel(), thinkingLevel: 'off' })
  })
  await runtime.refresh({ allowNetwork: false })
  faux.setResponses([fauxAssistantMessage('Translated through the router.')])
  const registry = new ModelRegistry(runtime)
  const runner = new ExtensionRunner(
    [],
    createExtensionRuntime(),
    process.cwd(),
    SessionManager.inMemory(),
    registry
  )

  await expect(
    runLlm(runner.createContext(), registry.find('language-tutor-router', 'auto')!, 'Translate.')
  ).resolves.toBe('Translated through the router.')
})

it('does not return a translation when the completion is cancelled', async () => {
  const runtime = await ModelRuntime.create({
    credentials: new InMemoryCredentialStore(),
    modelsPath: null,
    refreshOnCreate: false
  })
  const faux = fauxProvider({ provider: 'language-tutor-test' })
  runtime.registerNativeProvider(faux.provider)
  const runner = new ExtensionRunner(
    [],
    createExtensionRuntime(),
    process.cwd(),
    SessionManager.inMemory(),
    new ModelRegistry(runtime)
  )
  const controller = new AbortController()
  controller.abort()
  faux.setResponses([fauxAssistantMessage('Should not be returned.')])

  await expect(
    runLlm(runner.createContext(), faux.getModel(), 'Translate.', controller.signal)
  ).resolves.toBeUndefined()
})

it.each(['error', 'aborted'] as const)(
  'does not return partial text from an %s completion',
  async (stopReason) => {
    const runtime = await ModelRuntime.create({
      credentials: new InMemoryCredentialStore(),
      modelsPath: null,
      refreshOnCreate: false
    })
    const faux = fauxProvider({ provider: 'language-tutor-test' })
    runtime.registerNativeProvider(faux.provider)
    const runner = new ExtensionRunner(
      [],
      createExtensionRuntime(),
      process.cwd(),
      SessionManager.inMemory(),
      new ModelRegistry(runtime)
    )
    faux.setResponses([fauxAssistantMessage('Partial translation.', { stopReason })])

    await expect(
      runLlm(runner.createContext(), faux.getModel(), 'Translate.')
    ).resolves.toBeUndefined()
  }
)

it('calls standalone OpenAI-compatible endpoints, resolves $ENV_VAR, and strips <think> tags', async () => {
  let capturedUrl = ''
  let capturedHeaders: Record<string, string> = {}
  let capturedBody: Record<string, unknown> = {}

  const mockFetch = (async (input: string | URL | Request, init?: RequestInit) => {
    capturedUrl = String(input)
    capturedHeaders = (init?.headers ?? {}) as Record<string, string>
    capturedBody = JSON.parse(String(init?.body ?? '{}')) as Record<string, unknown>
    return new Response(
      JSON.stringify({
        choices: [{ message: { content: '<think>reasoning</think>\n翻译后的结果' } }]
      }),
      { status: 200, headers: { 'Content-Type': 'application/json' } }
    )
  }) as typeof fetch

  const result = await runEndpointLlm(
    {
      baseUrl: 'https://api.deepseek.com',
      model: 'deepseek-chat',
      apiKey: '$DEEPSEEK_API_KEY',
      stripThinking: true
    },
    'Translate this.',
    undefined,
    { fetchImpl: mockFetch, env: { DEEPSEEK_API_KEY: 'sk-test-123' } }
  )

  expect(result).toBe('翻译后的结果')
  expect(capturedUrl).toBe('https://api.deepseek.com/v1/chat/completions')
  expect(capturedHeaders.Authorization).toBe('Bearer sk-test-123')
  expect(capturedBody).toMatchObject({
    model: 'deepseek-chat',
    stream: false,
    messages: [{ role: 'user', content: 'Translate this.' }]
  })
})

it('omits Authorization header for local LM Studio endpoints without an apiKey', async () => {
  let capturedHeaders: Record<string, string> = {}
  const mockFetch = (async (_input: string | URL | Request, init?: RequestInit) => {
    capturedHeaders = (init?.headers ?? {}) as Record<string, string>
    return new Response(JSON.stringify({ choices: [{ message: { content: 'OK' } }] }), {
      status: 200
    })
  }) as typeof fetch

  const testRes = await testEndpointConnection(
    { baseUrl: 'http://127.0.0.1:1234/v1', model: 'qwen2.5-7b-instruct' },
    { fetchImpl: mockFetch, env: {} }
  )

  expect(testRes.ok).toBe(true)
  expect(capturedHeaders.Authorization).toBeUndefined()
})

it('reports a clear error when a referenced env var is missing', async () => {
  const testRes = await testEndpointConnection(
    {
      baseUrl: 'https://api.deepseek.com/v1',
      model: 'deepseek-chat',
      apiKey: '$MISSING_DS_KEY'
    },
    { env: {} }
  )
  expect(testRes).toEqual({ ok: false, error: 'Missing environment variable MISSING_DS_KEY' })
})

it('discovers model IDs from GET /v1/models (LM Studio / Ollama)', async () => {
  let requestedUrl = ''
  const mockFetch = (async (input: string | URL | Request) => {
    requestedUrl = String(input)
    return new Response(JSON.stringify({ data: [{ id: 'qwen3-8b' }, { id: 'gemma-3-4b' }] }), {
      status: 200
    })
  }) as typeof fetch

  const models = await fetchEndpointModels('http://127.0.0.1:1234/v1', undefined, undefined, {
    fetchImpl: mockFetch,
    env: {}
  })

  expect(requestedUrl).toBe('http://127.0.0.1:1234/v1/models')
  expect(models).toEqual(['gemma-3-4b', 'qwen3-8b'])
})

it('applies official Hy-MT3 decoding params and translation ping for hy-mt3-1.8b', async () => {
  let capturedBody: Record<string, unknown> = {}
  const mockFetch = (async (_input: string | URL | Request, init?: RequestInit) => {
    capturedBody = JSON.parse(String(init?.body ?? '{}')) as Record<string, unknown>
    return new Response(JSON.stringify({ choices: [{ message: { content: '就绪。' } }] }), {
      status: 200
    })
  }) as typeof fetch

  const res = await testEndpointConnection(
    {
      baseUrl: 'http://127.0.0.1:1234/v1',
      model: 'hy-mt3-1.8b',
      extraBody: { temperature: 0.5 }
    },
    { fetchImpl: mockFetch, env: {} }
  )

  expect(res.ok).toBe(true)
  expect(capturedBody).toMatchObject({
    model: 'hy-mt3-1.8b',
    temperature: 0.5,
    top_p: 0.6,
    top_k: 20,
    repetition_penalty: 1.05
  })
  const messages = capturedBody.messages as Array<{ content: string }>
  expect(messages[0].content).toContain('将以下文本翻译为中文')
})
