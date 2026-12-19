import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { CREDENTIAL_REF } from '../lib/constants.js'
import { TokenStore } from '../lib/token-store.js'

const ACCESS = 'access-token-0123456789abcdef'
const REFRESH = 'refresh-token-0123456789abcdef'

function jwt(expMs, sub = 'user-12345678') {
  const encode = value => Buffer.from(JSON.stringify(value)).toString('base64url')
  return `${encode({ alg: 'none', typ: 'JWT' })}.${encode({ sub, exp: Math.floor(expMs / 1000) })}.signature`
}

async function missingAuthPath() {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'raccoon-token-test-'))
  return { dir, file: path.join(dir, 'missing-auth.json') }
}

function memoryCredentials(initial = null) {
  const holder = { value: initial }
  return {
    holder,
    async resolve(ref) {
      assert.equal(ref, CREDENTIAL_REF)
      return holder.value === null ? null : { value: holder.value }
    },
    async set(ref, value) {
      assert.equal(ref, CREDENTIAL_REF)
      holder.value = value
    },
    async unset(ref) {
      assert.equal(ref, CREDENTIAL_REF)
      holder.value = null
    },
  }
}

function fakeContext(credentials) {
  const warnings = []
  return {
    warnings,
    ctx: {
      get(name) { return name === 'credentials' ? credentials : undefined },
      logger: { warn(...args) { warnings.push(args.join(' ')) } },
    },
  }
}

test('saveWebLogin 保存两种令牌，status 不回显任何令牌，resolve 返回网页登录凭据', async () => {
  const { dir, file } = await missingAuthPath()
  const now = 1_800_000_000_000
  const access = jwt(now + 3600_000, 'alice@example.com')
  let refreshCalls = 0
  const credentials = memoryCredentials()
  const { ctx } = fakeContext(credentials)
  const tokens = new TokenStore(ctx, {
    env: { DSH_RACCOON_AUTH_PATH: file },
    now: () => now,
    refreshTokens: async () => { refreshCalls += 1; throw new Error('should not refresh') },
  })
  try {
    await tokens.saveWebLogin(access, REFRESH)
    const stored = JSON.parse(credentials.holder.value)
    assert.equal(stored.access_token, access)
    assert.equal(stored.refresh_token, REFRESH)
    assert.equal(stored.v, 1)

    const resolved = await tokens.resolve()
    assert.equal(resolved.token, access)
    assert.equal(resolved.refreshToken, REFRESH)
    assert.equal(resolved.source, 'credential')
    assert.equal(resolved.loginMethod, 'web')
    assert.equal(refreshCalls, 0)

    const status = await tokens.status()
    assert.equal(status.configured, true)
    assert.equal(status.source, 'credential')
    assert.equal(status.loginMethod, 'web')
    assert.equal(status.refreshable, true)
    assert.equal(status.expired, false)
    assert.equal(status.sourceLabel, 'DSH 凭据库（网页登录）')
    assert.equal(status.accountLabel, 'al…@example.com')
    assert.ok(!JSON.stringify(status).includes(access))
    assert.ok(!JSON.stringify(status).includes(REFRESH))
  } finally {
    await fs.rm(dir, { recursive: true, force: true })
  }
})

test('resolve 在到期前自动续期并轮换保存 refresh_token；并发调用只续期一次', async () => {
  const { dir, file } = await missingAuthPath()
  const now = 1_800_000_000_000
  const expiringAccess = jwt(now + 60_000)
  const freshAccess = jwt(now + 7200_000)
  const rotated = 'rotated-refresh-token-0123456789'
  let refreshCalls = 0
  let received = null
  const credentials = memoryCredentials()
  const { ctx } = fakeContext(credentials)
  const tokens = new TokenStore(ctx, {
    env: { DSH_RACCOON_AUTH_PATH: file },
    now: () => now,
    refreshTokens: async (refresh) => {
      refreshCalls += 1
      received = refresh
      await new Promise(resolve => setTimeout(resolve, 15))
      return { accessToken: freshAccess, refreshToken: rotated }
    },
  })
  try {
    await tokens.saveWebLogin(expiringAccess, REFRESH)
    const [first, second] = await Promise.all([tokens.resolve(), tokens.resolve()])
    assert.equal(refreshCalls, 1)
    assert.equal(received, REFRESH)
    assert.equal(first.token, freshAccess)
    assert.equal(second.token, freshAccess)
    assert.equal(first.refreshToken, rotated)
    const stored = JSON.parse(credentials.holder.value)
    assert.equal(stored.access_token, freshAccess)
    assert.equal(stored.refresh_token, rotated)

    // 续期后的新令牌仍在有效期内，后续 resolve 不再续期。
    const third = await tokens.resolve()
    assert.equal(third.token, freshAccess)
    assert.equal(refreshCalls, 1)
  } finally {
    await fs.rm(dir, { recursive: true, force: true })
  }
})

test('提前续期失败时，尚未过期的旧 access_token 仍可使用；已过期则报错', async () => {
  const { dir, file } = await missingAuthPath()
  let now = 1_800_000_000_000
  const credentials = memoryCredentials()
  const { ctx, warnings } = fakeContext(credentials)
  let failures = 0
  const tokens = new TokenStore(ctx, {
    env: { DSH_RACCOON_AUTH_PATH: file },
    now: () => now,
    refreshTokens: async () => {
      failures += 1
      throw Object.assign(new Error('续期服务不可用'), { code: 'TRANSPORT' })
    },
  })
  try {
    const nearlyExpired = jwt(now + 60_000)
    await tokens.saveWebLogin(nearlyExpired, REFRESH)
    const fallback = await tokens.resolve()
    assert.equal(fallback.token, nearlyExpired)
    assert.equal(failures, 1)
    assert.ok(warnings.length >= 1)

    now += 61_000 // 旧 access_token 现在已过期
    await assert.rejects(tokens.resolve(), error => error.code === 'TRANSPORT')
    assert.equal(failures, 2)
  } finally {
    await fs.rm(dir, { recursive: true, force: true })
  }
})

test('refreshAfterAuthFailure：其他调用已续期时直接复用；同一令牌则强制刷新一次', async () => {
  const { dir, file } = await missingAuthPath()
  const now = 1_800_000_000_000
  const oldAccess = jwt(now + 3600_000)
  const newAccess = jwt(now + 7200_000)
  const rotated = 'rotated-refresh-token-after-401-1234'
  let refreshCalls = 0
  const credentials = memoryCredentials()
  const { ctx } = fakeContext(credentials)
  const tokens = new TokenStore(ctx, {
    env: { DSH_RACCOON_AUTH_PATH: file },
    now: () => now,
    refreshTokens: async () => {
      refreshCalls += 1
      return { accessToken: newAccess, refreshToken: rotated }
    },
  })
  try {
    await tokens.saveWebLogin(oldAccess, REFRESH)
    // 并发请求拿到的失败令牌已经过时：直接返回当前有效凭据，不再刷新。
    const reused = await tokens.refreshAfterAuthFailure('stale-access-token-0123456789')
    assert.equal(reused.token, oldAccess)
    assert.equal(refreshCalls, 0)

    // 当前凭据正是被上游拒绝的令牌：强制刷新并保存轮换后的 refresh_token。
    const forced = await tokens.refreshAfterAuthFailure(oldAccess)
    assert.equal(refreshCalls, 1)
    assert.equal(forced.token, newAccess)
    assert.equal(forced.refreshToken, rotated)
    const stored = JSON.parse(credentials.holder.value)
    assert.equal(stored.access_token, newAccess)
    assert.equal(stored.refresh_token, rotated)

    // 再收到旧 access_token 的 401 时，直接使用已经保存的新令牌。
    const reusedAgain = await tokens.refreshAfterAuthFailure(oldAccess)
    assert.equal(refreshCalls, 1)
    assert.equal(reusedAgain.token, newAccess)
  } finally {
    await fs.rm(dir, { recursive: true, force: true })
  }
})

test('仍兼容旧版纯 access_token 凭据（不续期）；clear 后可回到本机登录态', async () => {
  const { dir, file } = await missingAuthPath()
  const now = 1_800_000_000_000
  const legacy = jwt(now - 60_000) // 即使已过期也不尝试刷新
  const local = jwt(now + 3600_000, 'local-user')
  let refreshCalls = 0
  const credentials = memoryCredentials(legacy)
  const { ctx } = fakeContext(credentials)
  const tokens = new TokenStore(ctx, {
    env: { DSH_RACCOON_AUTH_PATH: file },
    now: () => now,
    refreshTokens: async () => { refreshCalls += 1; throw new Error('no refresh for legacy') },
  })
  try {
    await fs.writeFile(file, JSON.stringify({ access_token: local }), 'utf8')
    const legacyResult = await tokens.resolve()
    assert.equal(legacyResult.token, legacy)
    assert.equal(legacyResult.refreshToken, null)
    assert.equal(legacyResult.loginMethod, 'local')
    assert.equal(legacyResult.sourceLabel, 'DSH 凭据库（本机导入）')
    assert.equal(refreshCalls, 0)

    const legacyStatus = await tokens.status()
    assert.equal(legacyStatus.configured, true)
    assert.equal(legacyStatus.refreshable, false)
    assert.equal(legacyStatus.expired, true)
    assert.equal(legacyStatus.sourceLabel, 'DSH 凭据库（本机导入）')
    assert.equal(legacyStatus.localAvailable, true)

    assert.equal(await tokens.clear(), true)
    const localResult = await tokens.resolve()
    assert.equal(localResult.token, local)
    assert.equal(localResult.source, 'local')
    assert.equal(localResult.loginMethod, 'local')
    const localStatus = await tokens.status()
    assert.equal(localStatus.configured, true)
    assert.equal(localStatus.refreshable, false)
    assert.equal(localStatus.sourceLabel, '本机小浣熊登录（只读）- 未导入')
  } finally {
    await fs.rm(dir, { recursive: true, force: true })
  }
})

test('凭据库中的 JSON 损坏时忽略它并回退本机登录态，不抛出异常', async () => {
  const { dir, file } = await missingAuthPath()
  const now = 1_800_000_000_000
  const credentials = memoryCredentials('{not valid json')
  const { ctx, warnings } = fakeContext(credentials)
  const tokens = new TokenStore(ctx, {
    env: { DSH_RACCOON_AUTH_PATH: file },
    now: () => now,
    refreshTokens: async () => { throw new Error('should not refresh') },
  })
  try {
    assert.equal(await tokens.resolve(), null)
    const status = await tokens.status()
    assert.equal(status.configured, false)
    assert.equal(status.localAvailable, false)
    assert.ok(warnings.length >= 1)
  } finally {
    await fs.rm(dir, { recursive: true, force: true })
  }
})
