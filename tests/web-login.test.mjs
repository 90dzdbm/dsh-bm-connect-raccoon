import test from 'node:test'
import assert from 'node:assert/strict'
import {
  WebLoginManager,
  buildAuthorizeUrl,
  exchangeCode,
  refreshAccessToken,
} from '../lib/web-login.js'
import { TOKEN_EXCHANGE_URL, TOKEN_REFRESH_URL } from '../lib/constants.js'

const ACCESS = 'access-token-0123456789abcdef'
const REFRESH = 'refresh-token-0123456789abcdef'

function jsonResponse(body, status = 200) {
  return new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } })
}

test('授权地址带一次性 state 与 loopback 回调参数', () => {
  const value = buildAuthorizeUrl({
    state: 'state-abc',
    redirectUri: 'http://127.0.0.1:43210/auth/callback',
    origin: 'https://example.test/',
  })
  const url = new URL(value)
  assert.equal(url.origin + url.pathname, 'https://example.test/code/authorize')
  assert.equal(url.searchParams.get('login_source'), 'desktop')
  assert.equal(url.searchParams.get('desktop_callback'), 'loopback')
  assert.equal(url.searchParams.get('appname'), '办公小浣熊客户端')
  assert.equal(url.searchParams.get('state'), 'state-abc')
  assert.equal(url.searchParams.get('redirect'), 'http://127.0.0.1:43210/auth/callback')
})

test('exchangeCode 使用正确的线上接口并返回两种令牌', async () => {
  assert.equal(TOKEN_EXCHANGE_URL, 'https://xiaohuanxiong.com/api/web/auth/v1/login_with_authorization_code')
  const calls = []
  const exchange = await exchangeCode('code-123', {
    origin: 'https://example.test',
    fetchImpl: async (url, init) => {
      calls.push({ url, init })
      return jsonResponse({ code: 0, data: { access_token: ACCESS, refresh_token: REFRESH } })
    },
  })
  assert.deepEqual(exchange, { accessToken: ACCESS, refreshToken: REFRESH })
  assert.equal(calls.length, 1)
  assert.equal(calls[0].url, 'https://example.test/api/web/auth/v1/login_with_authorization_code')
  assert.equal(calls[0].init.method, 'POST')
  assert.deepEqual(JSON.parse(calls[0].init.body), { authorization_code: 'code-123' })
})

test('exchangeCode 对失效授权码给出明确错误，且不会泄露上游原始响应', async () => {
  await assert.rejects(
    exchangeCode('code-used', {
      origin: 'https://example.test',
      fetchImpl: async () => jsonResponse({ biz_code: 'COMMON_AUTHORIZATION_CODE_NOT_FOUND', code: 200035, message: 'authorization_code_not_found_error' }),
    }),
    error => error.code === 'WEB_LOGIN_EXPIRED' && /授权码已失效或已使用/.test(error.message),
  )
})

test('refreshAccessToken 使用正确的线上接口并保留轮换后的 refresh_token', async () => {
  assert.equal(TOKEN_REFRESH_URL, 'https://xiaohuanxiong.com/api/web/auth/v1/refresh')
  const rotated = `${REFRESH}-rotated`
  const calls = []
  const fresh = await refreshAccessToken(REFRESH, {
    origin: 'https://example.test',
    fetchImpl: async (url, init) => {
      calls.push({ url, init })
      return jsonResponse({ code: 0, data: { access_token: `${ACCESS}-new`, refresh_token: rotated } })
    },
  })
  assert.deepEqual(fresh, { accessToken: `${ACCESS}-new`, refreshToken: rotated })
  assert.equal(calls[0].url, 'https://example.test/api/web/auth/v1/refresh')
  assert.equal(calls[0].init.method, 'POST')
  assert.deepEqual(JSON.parse(calls[0].init.body), { refresh_token: REFRESH })
})

test('refreshAccessToken 把业务失败归类为 AUTH 并给出重新登录的提示', async () => {
  await assert.rejects(
    refreshAccessToken(REFRESH, {
      origin: 'https://example.test',
      fetchImpl: async () => jsonResponse({ code: 100002, message: 'params_invalid_error' }),
    }),
    error => error.code === 'AUTH' && /重新进行网页端登录/.test(error.message),
  )
})

test('WebLoginManager：loopback 回调校验 state 后保存凭据并完成会话', async () => {
  const saved = []
  let validatedToken = null
  let validatedCount = 0
  let exchangeBody = null
  const manager = new WebLoginManager({
    tokens: {
      async saveWebLogin(access, refresh) {
        assert.equal(access, ACCESS)
        assert.equal(refresh, REFRESH)
        saved.push({ access, refresh })
      },
    },
    validateCatalog: async (token) => {
      validatedToken = token
      validatedCount += 1
      return { data: { categories: [{ type: 'chat', models: [] }] } }
    },
    onValidated: () => { validatedCount += 1 },
    fetchImpl: async (url, init) => {
      assert.match(String(url), /\/api\/web\/auth\/v1\/login_with_authorization_code$/)
      exchangeBody = JSON.parse(init.body)
      return jsonResponse({ code: 0, data: { access_token: ACCESS, refresh_token: REFRESH } })
    },
  })
  try {
    const view = await manager.start()
    assert.equal(view.phase, 'pending')
    assert.equal(view.active, true)
    assert.equal(view.error, null)
    const authUrl = new URL(view.authUrl)
    const state = authUrl.searchParams.get('state')
    const redirect = new URL(authUrl.searchParams.get('redirect'))
    assert.equal(redirect.hostname, '127.0.0.1')
    assert.equal(redirect.pathname, '/auth/callback')
    assert.ok(state && state.length >= 32)

    // 错误的 state 必须被拒绝，且不能终止本次合法会话。
    const bad = new URL(redirect)
    bad.searchParams.set('code', 'code-123')
    bad.searchParams.set('state', 'wrong-state')
    const rejected = await fetch(bad)
    assert.equal(rejected.status, 400)
    assert.match(await rejected.text(), /登录校验失败/)
    assert.equal(manager.status().phase, 'pending')

    const good = new URL(redirect)
    good.searchParams.set('code', 'code-123')
    good.searchParams.set('state', state)
    const accepted = await fetch(good)
    assert.equal(accepted.status, 200)
    assert.match(await accepted.text(), /小浣熊登录成功/)
    assert.equal(exchangeBody.authorization_code, 'code-123')
    assert.equal(validatedToken, ACCESS)
    assert.equal(validatedCount, 2)
    assert.equal(saved.length, 1)
    const final = manager.status()
    assert.equal(final.phase, 'done')
    assert.equal(final.active, false)
    assert.equal(final.authUrl, null)
    assert.equal(final.error, null)
  } finally {
    manager.dispose()
  }
})

test('WebLoginManager：回调缺少授权码时保持会话等待，交易所返回的 refresh_token 必须存在', async () => {
  const saved = []
  const manager = new WebLoginManager({
    tokens: {
      async saveWebLogin(access, refresh) {
        if (!refresh) throw Object.assign(new Error('未返回 refresh_token'), { code: 'WEB_LOGIN_NO_REFRESH' })
        saved.push({ access, refresh })
      },
    },
    validateCatalog: async () => ({}),
    onValidated: () => {},
    fetchImpl: async () => jsonResponse({ code: 0, data: { access_token: ACCESS } }),
  })
  try {
    const view = await manager.start()
    const authUrl = new URL(view.authUrl)
    const redirect = new URL(authUrl.searchParams.get('redirect'))
    const state = authUrl.searchParams.get('state')

    const missing = new URL(redirect)
    missing.searchParams.set('state', state)
    const noCode = await fetch(missing)
    assert.equal(noCode.status, 400)
    assert.match(await noCode.text(), /未收到授权码/)
    assert.equal(manager.status().phase, 'pending')

    redirect.searchParams.set('code', 'code-without-refresh')
    redirect.searchParams.set('state', state)
    const failed = await fetch(redirect)
    assert.equal(failed.status, 502)
    assert.equal(manager.status().phase, 'error')
    assert.match(manager.status().error.message, / refresh_token/)
    assert.equal(saved.length, 0)
  } finally {
    manager.dispose()
  }
})

test('WebLoginManager：取消、超时与重新发起都使旧回调失效', async () => {
  let currentNow = 1_000_000
  const manager = new WebLoginManager({
    tokens: { async saveWebLogin() {} },
    validateCatalog: async () => ({}),
    onValidated: () => {},
    now: () => currentNow,
    timeoutMs: 1000,
  })
  try {
    const first = await manager.start()
    const firstAuthUrl = new URL(first.authUrl)
    const firstRedirect = firstAuthUrl.searchParams.get('redirect')
    const cancelled = manager.cancel()
    assert.equal(cancelled.phase, 'cancelled')
    assert.equal(cancelled.active, false)
    assert.equal(cancelled.authUrl, null)
    await assert.rejects(fetch(firstRedirect))

    const second = await manager.start()
    const secondAuthUrl = new URL(second.authUrl)
    assert.notEqual(secondAuthUrl.searchParams.get('state'), firstAuthUrl.searchParams.get('state'))

    // 发起第三个会话后，第二个会话作废。
    const third = await manager.start()
    assert.equal(third.phase, 'pending')
    const oldCallback = new URL(secondAuthUrl.searchParams.get('redirect'))
    oldCallback.searchParams.set('code', 'late-code')
    oldCallback.searchParams.set('state', secondAuthUrl.searchParams.get('state'))
    await assert.rejects(fetch(oldCallback))

    // 超时后进入 error，且授权链接不再可用。
    currentNow += 1001
    // 触发 setTimeout（真实计时器），等待其执行。
    await new Promise(resolve => setTimeout(resolve, 1100))
    assert.equal(manager.status().phase, 'error')
    assert.equal(manager.status().error.code, 'WEB_LOGIN_TIMEOUT')
    assert.equal(manager.status().authUrl, null)
    const thirdAuthUrl = new URL(third.authUrl)
    await assert.rejects(fetch(thirdAuthUrl.searchParams.get('redirect')))
  } finally {
    manager.dispose()
  }
})
