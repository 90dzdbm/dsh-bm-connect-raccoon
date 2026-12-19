import test from 'node:test'
import assert from 'node:assert/strict'
import { createRaccoonAdapter, toTokenUsage } from '../lib/adapter.js'
import { PROVIDER_ID } from '../lib/constants.js'

class FakeAdapter {}
class FakeLlmError extends Error {
  constructor(message, code, options = {}) {
    super(message, options)
    this.code = code
  }
}

function makeOptions(overrides = {}) {
  return {
    provider: PROVIDER_ID,
    model: 'sn-test-model',
    messages: [{ role: 'user', content: [{ type: 'text', text: '你好' }] }],
    ...overrides,
  }
}

async function collect(stream) {
  const chunks = []
  for await (const chunk of stream) chunks.push(chunk)
  return chunks
}

test('adapter.stream：首次打开流遇到 AUTH 时强制续期一次并用新令牌重试', async () => {
  const openedTokens = []
  const refreshedWith = []
  const adapter = createRaccoonAdapter({
    LlmAdapter: FakeAdapter,
    LlmError: FakeLlmError,
    tokens: {
      async resolve() { return { token: 'old-access-token', source: 'credential', loginMethod: 'web' } },
      async refreshAfterAuthFailure(failed) {
        refreshedWith.push(failed)
        return { token: 'new-access-token', refreshToken: 'rotated-refresh-token' }
      },
    },
    catalog: { async getSnapshot() { return { models: [] } } },
    async openChatStream(token, body, options) {
      openedTokens.push({ token, body, hasSignal: 'signal' in options })
      if (token === 'old-access-token') throw Object.assign(new Error('登录态已过期'), { code: 'AUTH' })
      return {
        body: (async function* empty() {})(),
      }
    },
    parseSseData() {
      return (async function* events() {
        yield JSON.stringify({ choices: [{ index: 0, delta: { content: 'ok' }, finish_reason: 'stop' }] })
        yield '[DONE]'
      })()
    },
    newCallId() { return 'call-1' },
  })

  const chunks = await collect(adapter.stream(makeOptions({ signal: AbortSignal.timeout(5000) })))
  assert.ok(chunks.some(chunk => chunk.type === 'text-delta' && chunk.text === 'ok'))
  assert.ok(chunks.some(chunk => chunk.type === 'finish' && chunk.reason.kind === 'stop'))
  assert.deepEqual(refreshedWith, ['old-access-token'])
  assert.deepEqual(openedTokens.map(item => item.token), ['old-access-token', 'new-access-token'])
  assert.equal(openedTokens[0].body.model, 'sn-test-model')
  assert.equal(openedTokens[0].body.stream, true)
  assert.equal(openedTokens[0].hasSignal, true)
})

test('adapter.stream：没有 refreshAfterAuthFailure 或续期返回空时保留原始 AUTH 错误', async () => {
  const openedTokens = []
  const adapter = createRaccoonAdapter({
    LlmAdapter: FakeAdapter,
    LlmError: FakeLlmError,
    tokens: {
      async resolve() { return { token: 'old-access-token' } },
      async refreshAfterAuthFailure() { return null },
    },
    catalog: { async getSnapshot() { return { models: [] } } },
    async openChatStream(token) {
      openedTokens.push(token)
      throw Object.assign(new Error('登录态已过期，请重新登录'), { code: 'AUTH' })
    },
    parseSseData() { return (async function* empty() {})() },
  })

  await assert.rejects(
    collect(adapter.stream(makeOptions())),
    error => error instanceof FakeLlmError && error.code === 'AUTH' && /登录态已过期/.test(error.message),
  )
  assert.deepEqual(openedTokens, ['old-access-token'])
})

test('adapter.stream：非 AUTH 错误不会触发续期或重试', async () => {
  let refreshCalls = 0
  let openCalls = 0
  const adapter = createRaccoonAdapter({
    LlmAdapter: FakeAdapter,
    LlmError: FakeLlmError,
    tokens: {
      async resolve() { return { token: 'access-token' } },
      async refreshAfterAuthFailure() { refreshCalls += 1; return { token: 'should-not-be-used' } },
    },
    catalog: { async getSnapshot() { return { models: [] } } },
    async openChatStream() {
      openCalls += 1
      throw Object.assign(new Error('请求过于频繁'), { code: 'RATE_LIMIT' })
    },
    parseSseData() { return (async function* empty() {})() },
  })

  await assert.rejects(
    collect(adapter.stream(makeOptions())),
    error => error instanceof FakeLlmError && error.code === 'RATE_LIMIT',
  )
  assert.equal(refreshCalls, 0)
  assert.equal(openCalls, 1)
})

test('toTokenUsage 把 OpenAI usage 转为 DSH 计费结构（缓存 token 单独计数）', () => {
  const usage = toTokenUsage({
    prompt_tokens: 100,
    completion_tokens: 20,
    total_tokens: 120,
    prompt_tokens_details: { cached_tokens: 30 },
    completion_tokens_details: { reasoning_tokens: 7 },
  })
  assert.deepEqual(usage, {
    inputTokens: 70,
    outputTokens: 20,
    totalTokens: 120,
    cacheReadTokens: 30,
    reasoningTokens: 7,
  })
  assert.equal(toTokenUsage({}), null)
})
