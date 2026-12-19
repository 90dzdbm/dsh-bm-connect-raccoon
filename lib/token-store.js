/**
 * 小浣熊登录态（access_token + 可选 refresh_token）的读取、校验、续期与保存。
 *
 * 解析顺序（每次操作实时解析，符合 DSH 凭据契约）：
 *   1. DSH 凭据库中由本插件保存的 DSH_RACCOON_ACCESS_TOKEN
 *      （本机导入：纯 access_token；网页端登录：JSON {access_token, refresh_token}）；
 *   2. 小浣熊桌面端在本机保存的登录态 auth.json（只读，作为后备）。
 * 本模块不打印、不写日志任何 token。
 */
import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { CREDENTIAL_REF, LOCAL_AUTH_RELATIVE, TOKEN_REFRESH_MARGIN_MS } from './constants.js'
import { refreshAccessToken } from './web-login.js'

export class TokenError extends Error {
  constructor(message, code = 'TOKEN_INVALID') {
    super(message)
    this.name = 'TokenError'
    this.code = code
  }
}

/** 本机小浣熊登录态文件路径；可用 DSH_RACCOON_AUTH_PATH 覆盖（便于测试/非标准安装）。 */
export function localAuthPath(env = process.env) {
  const override = env.DSH_RACCOON_AUTH_PATH
  if (typeof override === 'string' && override.trim()) return path.resolve(override.trim())
  return path.join(os.homedir(), ...LOCAL_AUTH_RELATIVE)
}

/**
 * 去掉首尾空白与可选的 "Bearer " 前缀，并做最基础的安全校验。
 * @throws {TokenError}
 */
export function normalizeToken(input) {
  if (typeof input !== 'string') throw new TokenError('access_token 必须是字符串。')
  let token = input.trim()
  token = token.replace(/^Bearer\s+/i, '').trim()
  if (!token) throw new TokenError('access_token 不能为空。')
  if (token.length < 16) throw new TokenError('access_token 长度过短，看起来不是有效的小浣熊登录凭据。')
  if (token.length > 8192) throw new TokenError('access_token 过长，请检查是否粘贴了多余内容。')
  // 可以放进 HTTP Authorization 头的可见 ASCII 字符
  if (!/^[\x21-\x7e]+$/.test(token)) {
    throw new TokenError('access_token 含有空白或不可见字符，请重新复制完整的凭据。')
  }
  return token
}

/** 尝试解析 JWT 的载荷；非 JWT 或损坏时返回 null（不抛异常）。 */
export function decodeTokenClaims(token) {
  try {
    const parts = String(token).split('.')
    if (parts.length !== 3 || !parts[1]) return null
    const payload = JSON.parse(Buffer.from(parts[1], 'base64url').toString('utf8'))
    return payload && typeof payload === 'object' && !Array.isArray(payload) ? payload : null
  } catch {
    return null
  }
}

/** 将 subject 之类的账号标识打码，仅用于界面展示。 */
export function maskSubject(subject) {
  if (typeof subject !== 'string' || !subject) return null
  const value = subject.trim()
  if (!value) return null
  if (value.includes('@')) {
    const [local, domain] = value.split('@')
    return `${local.slice(0, 2)}…@${domain}`
  }
  if (value.length <= 8) return `${value.slice(0, 2)}…`
  return `${value.slice(0, 6)}…${value.slice(-4)}`
}

/**
 * 只读本机 auth.json。返回对象不包含路径之外的敏感信息；失败时给出原因而不抛异常。
 * @returns {Promise<{ok: true, token: string, path: string} | {ok: false, reason: string, error: string, path: string}>}
 */
export async function readLocalAuth(env = process.env) {
  const file = localAuthPath(env)
  let text
  try {
    text = await fs.readFile(file, 'utf8')
  } catch (error) {
    const reason = error && error.code === 'ENOENT' ? 'missing' : 'unreadable'
    return {
      ok: false,
      reason,
      path: file,
      error: reason === 'missing'
        ? '未找到小浣熊桌面端的登录文件；请先在该桌面端登录，或在 DSH 中使用网页端登录。'
        : '小浣熊桌面端的登录文件无法读取；请检查文件权限，或在 DSH 中使用网页端登录。',
    }
  }
  let json
  try {
    json = JSON.parse(text)
  } catch {
    return { ok: false, reason: 'invalid', path: file, error: '小浣熊登录文件不是有效的 JSON；请在小浣熊桌面端重新登录。' }
  }
  const raw = json && typeof json === 'object' ? json.access_token : undefined
  if (typeof raw !== 'string' || !raw.trim()) {
    return { ok: false, reason: 'invalid', path: file, error: '小浣熊登录文件中没有 access_token；请先在该桌面端登录。' }
  }
  try {
    return { ok: true, token: normalizeToken(raw), path: file }
  } catch (error) {
    return { ok: false, reason: 'invalid', path: file, error: error.message }
  }
}

export class TokenStore {
  #ctx
  #env
  #now
  #credentialRef
  #refreshTokens
  #refreshInflight = null
  #generation = 0

  constructor(ctx, { env = process.env, now = Date.now, credentialRef = CREDENTIAL_REF, refreshTokens = refreshAccessToken } = {}) {
    this.#ctx = ctx
    this.#env = env
    this.#now = now
    this.#credentialRef = credentialRef
    this.#refreshTokens = refreshTokens
  }

  #credentials() {
    try {
      return typeof this.#ctx.get === 'function' ? this.#ctx.get('credentials') : undefined
    } catch {
      return undefined
    }
  }

  #warn(error) {
    try {
      const logger = this.#ctx.logger
      if (logger && typeof logger.warn === 'function') {
        logger.warn('raccoon: credential resolve failed: %s', error && error.message ? error.message : String(error))
      }
    } catch { /* 日志失败不影响主流程 */ }
  }

  /** 解析凭据库中的原始值；支持旧版纯 access_token，也支持网页登录保存的 JSON。 */
  async #readStoredCredential() {
    const credentials = this.#credentials()
    if (!credentials || typeof credentials.resolve !== 'function') return null
    let raw
    try {
      const resolved = await credentials.resolve(this.#credentialRef)
      raw = resolved && typeof resolved.value === 'string' ? resolved.value.trim() : ''
    } catch (error) {
      this.#warn(error)
      return null
    }
    if (!raw) return null
    let entry = null
    if (raw.startsWith('{')) {
      try {
        const json = JSON.parse(raw)
        if (json && typeof json === 'object' && !Array.isArray(json) && typeof json.access_token === 'string') {
          const token = normalizeToken(json.access_token)
          let refreshToken = null
          if (typeof json.refresh_token === 'string' && json.refresh_token.trim()) {
            try { refreshToken = normalizeToken(json.refresh_token) } catch { refreshToken = null }
          }
          entry = { token, refreshToken }
        }
      } catch {
        entry = null
      }
    } else {
      try { entry = { token: normalizeToken(raw), refreshToken: null } } catch { entry = null }
    }
    if (!entry) {
      this.#warn(new TokenError('DSH 凭据库中保存的小浣熊凭据无法解析，已忽略。'))
      return null
    }
    return { ...entry, generation: this.#generation }
  }

  #entryResult(entry) {
    const web = Boolean(entry.refreshToken)
    return {
      token: entry.token,
      refreshToken: entry.refreshToken || null,
      source: 'credential',
      sourceLabel: web ? 'DSH 凭据库（网页登录）' : 'DSH 凭据库（本机导入）',
      loginMethod: web ? 'web' : 'local',
    }
  }

  #tokenExp(entry) {
    const claims = decodeTokenClaims(entry.token)
    return claims && Number.isFinite(claims.exp) ? claims.exp * 1000 : null
  }

  #isExpiring(entry) {
    const exp = this.#tokenExp(entry)
    return exp !== null && exp <= this.#now() + TOKEN_REFRESH_MARGIN_MS
  }

  #isExpired(entry) {
    const exp = this.#tokenExp(entry)
    return exp !== null && exp <= this.#now()
  }

  /**
   * 用 refresh_token 续期（单一飞行：同一 refresh_token 的并发调用只发出一次上游请求）。
   * 只有 refresh 期间凭据未被其他保存/清除操作替换时，才把轮换后的新凭据写回凭据库。
   */
  async #refreshCredential(entry) {
    if (!entry.refreshToken) return null
    const existing = this.#refreshInflight
    if (existing && existing.refreshToken === entry.refreshToken) return existing.promise
    const generation = this.#generation
    const flight = { refreshToken: entry.refreshToken, promise: null }
    flight.promise = (async () => {
      const fresh = await this.#refreshTokens(entry.refreshToken)
      if (this.#generation === generation) {
        await this.saveWebLogin(fresh.accessToken, fresh.refreshToken || entry.refreshToken)
      }
      return fresh
    })().finally(() => {
      if (this.#refreshInflight === flight) this.#refreshInflight = null
    })
    this.#refreshInflight = flight
    return flight.promise
  }

  /**
   * 解析当前可用凭据。返回 null 表示既没有插件凭据，也没有可读的本机登录态。
   * 网页登录的 access_token 临近过期（或已过期）时自动用 refresh_token 续期并轮换保存。
   * 续期失败且旧 access_token 尚未过期时继续使用旧 token；已经过期则抛出错误（code=AUTH/TRANSPORT）。
   */
  async resolve() {
    const stored = await this.#readStoredCredential()
    if (stored) {
      if (stored.refreshToken && this.#isExpiring(stored)) {
        try {
          const fresh = await this.#refreshCredential(stored)
          if (this.#generation !== stored.generation) {
            const current = await this.#readStoredCredential()
            if (current) return this.#entryResult(current)
          }
          return this.#entryResult({ token: fresh.accessToken, refreshToken: fresh.refreshToken || stored.refreshToken })
        } catch (error) {
          if (!this.#isExpired(stored)) {
            this.#warn(error)
            return this.#entryResult(stored)
          }
          throw error
        }
      }
      return this.#entryResult(stored)
    }
    const local = await readLocalAuth(this.#env)
    if (local.ok) {
      return { token: local.token, refreshToken: null, source: 'local', sourceLabel: '本机小浣熊登录（只读）- 未导入', loginMethod: 'local' }
    }
    return null
  }

  /**
   * 上游返回 401 时的一次性补救：如果当前凭据仍不是失败时使用的 token（其他调用已续期），直接返回新 token；
   * 否则用 refresh_token 再续期一次。没有可续期凭据或续期失败时返回 null，由调用方呈现原始错误。
   */
  async refreshAfterAuthFailure(failedToken) {
    let stored = await this.#readStoredCredential()
    if (!stored || !stored.refreshToken) return null
    if (stored.token !== failedToken) return this.#entryResult(stored)
    try {
      const fresh = await this.#refreshCredential(stored)
      if (this.#generation !== stored.generation) {
        stored = await this.#readStoredCredential()
        return stored ? this.#entryResult(stored) : null
      }
      return this.#entryResult({ token: fresh.accessToken, refreshToken: fresh.refreshToken || stored.refreshToken })
    } catch (error) {
      this.#warn(error)
      return null
    }
  }

  /** 保存本机导入的纯 access_token 到 DSH 凭据库（会覆盖之前的网页登录凭据）。 */
  async save(input) {
    const token = normalizeToken(input)
    const credentials = this.#credentials()
    if (!credentials || typeof credentials.set !== 'function') {
      throw new TokenError('DSH 凭据服务不可用，无法保存账号凭据。', 'CREDENTIAL_SERVICE_UNAVAILABLE')
    }
    await credentials.set(this.#credentialRef, token)
    this.#generation += 1
    return token
  }

  /** 保存网页端登录得到的 access_token + refresh_token（JSON 存于同一个凭据引用）。 */
  async saveWebLogin(accessToken, refreshToken) {
    const access = normalizeToken(accessToken)
    if (typeof refreshToken !== 'string' || !refreshToken.trim()) {
      throw new TokenError('小浣熊网页登录未返回 refresh_token，无法保存可自动续期的登录态。', 'WEB_LOGIN_NO_REFRESH')
    }
    const refresh = normalizeToken(refreshToken)
    const credentials = this.#credentials()
    if (!credentials || typeof credentials.set !== 'function') {
      throw new TokenError('DSH 凭据服务不可用，无法保存账号凭据。', 'CREDENTIAL_SERVICE_UNAVAILABLE')
    }
    const payload = JSON.stringify({ v: 1, token_type: 'bearer', access_token: access, refresh_token: refresh })
    await credentials.set(this.#credentialRef, payload)
    this.#generation += 1
    return { accessToken: access, refreshToken: refresh }
  }

  /** 清除插件在 DSH 凭据库中保存的凭据（不会改动小浣熊桌面端自己的登录文件）。 */
  async clear() {
    const credentials = this.#credentials()
    if (!credentials || typeof credentials.unset !== 'function') return false
    await credentials.unset(this.#credentialRef)
    this.#generation += 1
    return true
  }

  /** 读取本机 auth.json 并原样给出 token（不保存）。 */
  async readLocalToken() {
    const local = await readLocalAuth(this.#env)
    if (!local.ok) throw new TokenError(local.error, 'LOCAL_AUTH_UNAVAILABLE')
    return local.token
  }

  /**
   * 供设置页展示的安全状态（永不包含完整 token）。只做本地读取与 JWT 解析，不触发网络请求；
   * 是否过期按当前时间实时计算，续期由下一次实际调用 resolve() 完成。
   */
  async status() {
    const stored = await this.#readStoredCredential()
    const local = await readLocalAuth(this.#env)
    const base = {
      localAvailable: local.ok,
      localAuthError: local.ok ? null : local.error,
      checkedAt: new Date(this.#now()).toISOString(),
    }
    const resolved = stored
      ? this.#entryResult(stored)
      : local.ok
        ? { token: local.token, source: 'local', sourceLabel: '本机小浣熊登录（只读）- 未导入', loginMethod: 'local' }
        : null
    if (!resolved) {
      return {
        configured: false,
        source: null,
        sourceLabel: null,
        loginMethod: null,
        refreshable: false,
        expired: false,
        expiresAt: null,
        accountLabel: null,
        ...base,
      }
    }
    const claims = decodeTokenClaims(resolved.token)
    const exp = claims && Number.isFinite(claims.exp) ? claims.exp : null
    const expired = exp !== null && exp * 1000 <= this.#now()
    return {
      configured: true,
      source: resolved.source,
      sourceLabel: resolved.sourceLabel,
      loginMethod: resolved.loginMethod || (resolved.source === 'credential' ? 'local' : 'local'),
      refreshable: Boolean(stored && stored.refreshToken),
      expired,
      expiresAt: exp === null ? null : new Date(exp * 1000).toISOString(),
      accountLabel: claims ? maskSubject(claims.sub || claims.email || claims.name) : null,
      ...base,
    }
  }
}
