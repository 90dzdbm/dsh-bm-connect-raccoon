/**
 * 小浣熊 access_token 的读取、校验与保存。
 *
 * 解析顺序（每次操作实时解析，符合 DSH 凭据契约）：
 *   1. DSH 凭据库中由本插件保存的 DSH_RACCOON_ACCESS_TOKEN（通过设置页导入/粘贴得到）；
 *   2. 小浣熊桌面端在本机保存的登录态 auth.json（只读，作为后备）。
 * 本模块不打印、不写日志任何 token。
 */
import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { CREDENTIAL_REF, LOCAL_AUTH_RELATIVE } from './constants.js'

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
        ? '未找到小浣熊桌面端的登录文件；请先在该桌面端登录，或手动粘贴 access_token。'
        : '小浣熊桌面端的登录文件无法读取；请检查文件权限，或手动粘贴 access_token。',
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

  constructor(ctx, { env = process.env, now = Date.now, credentialRef = CREDENTIAL_REF } = {}) {
    this.#ctx = ctx
    this.#env = env
    this.#now = now
    this.#credentialRef = credentialRef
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

  /** 解析当前可用凭据。返回 null 表示既没有插件凭据，也没有可读的本机登录态。 */
  async resolve() {
    const credentials = this.#credentials()
    if (credentials && typeof credentials.resolve === 'function') {
      try {
        const resolved = await credentials.resolve(this.#credentialRef)
        if (resolved && typeof resolved.value === 'string' && resolved.value.trim()) {
          return { token: resolved.value.trim(), source: 'credential', sourceLabel: 'DSH 凭据库（插件）' }
        }
      } catch (error) {
        this.#warn(error)
      }
    }
    const local = await readLocalAuth(this.#env)
    if (local.ok) return { token: local.token, source: 'local', sourceLabel: '本机小浣熊登录（只读）- 未导入' }
    return null
  }

  /** 保存到 DSH 凭据库。只在凭据服务可用时成功。 */
  async save(input) {
    const token = normalizeToken(input)
    const credentials = this.#credentials()
    if (!credentials || typeof credentials.set !== 'function') {
      throw new TokenError('DSH 凭据服务不可用，无法保存账号凭据。', 'CREDENTIAL_SERVICE_UNAVAILABLE')
    }
    await credentials.set(this.#credentialRef, token)
    return token
  }

  /** 清除插件在 DSH 凭据库中保存的凭据（不会改动小浣熊桌面端自己的登录文件）。 */
  async clear() {
    const credentials = this.#credentials()
    if (!credentials || typeof credentials.unset !== 'function') return false
    await credentials.unset(this.#credentialRef)
    return true
  }

  /** 读取本机 auth.json 并原样给出 token（不保存）。 */
  async readLocalToken() {
    const local = await readLocalAuth(this.#env)
    if (!local.ok) throw new TokenError(local.error, 'LOCAL_AUTH_UNAVAILABLE')
    return local.token
  }

  /** 供设置页展示的安全状态（永不包含完整 token）。 */
  async status() {
    const resolved = await this.resolve()
    const local = await readLocalAuth(this.#env)
    if (!resolved) {
      return {
        configured: false,
        source: null,
        sourceLabel: null,
        expired: false,
        expiresAt: null,
        accountLabel: null,
        localAvailable: local.ok,
        localAuthError: local.ok ? null : local.error,
        checkedAt: new Date(this.#now()).toISOString(),
      }
    }
    const claims = decodeTokenClaims(resolved.token)
    const exp = claims && Number.isFinite(claims.exp) ? claims.exp : null
    const expired = exp !== null && exp * 1000 <= this.#now()
    return {
      configured: true,
      source: resolved.source,
      sourceLabel: resolved.sourceLabel,
      expired,
      expiresAt: exp === null ? null : new Date(exp * 1000).toISOString(),
      accountLabel: claims ? maskSubject(claims.sub || claims.email || claims.name) : null,
      localAvailable: local.ok,
      localAuthError: local.ok ? null : local.error,
      checkedAt: new Date(this.#now()).toISOString(),
    }
  }
}
