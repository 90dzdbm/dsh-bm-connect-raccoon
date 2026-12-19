/**
 * 每日签到：DSH 启动时自动尝试一次 + 手动触发 + 状态持久化。
 * 状态文件位于 DSH 主目录下的 raccoon-office/checkin-state.json，跨重启保留。
 */
import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { UpstreamError, fetchGrant } from './upstream.js'

const MAX_HISTORY = 20

/** 本地日期键 YYYY-MM-DD。 */
export function localDayKey(now = Date.now()) {
  const date = new Date(now)
  const y = date.getFullYear()
  const m = String(date.getMonth() + 1).padStart(2, '0')
  const d = String(date.getDate()).padStart(2, '0')
  return `${y}-${m}-${d}`
}

/** 默认状态文件路径（可用 DSH_HOME 覆盖；否则 ~/.dsh）。 */
export function defaultStateDir(env = process.env) {
  const dshHome = typeof env.DSH_HOME === 'string' && env.DSH_HOME.trim()
    ? path.resolve(env.DSH_HOME.trim())
    : path.join(os.homedir(), '.dsh')
  return path.join(dshHome, 'raccoon-office')
}

function emptyState() {
  return { day: null, status: null, granted: false, message: '', popup: null, checkedAt: null, lastAttemptAt: null, history: [] }
}

function normalizeState(raw) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return emptyState()
  const state = { ...emptyState(), ...raw }
  if (!Array.isArray(state.history)) state.history = []
  return state
}

export class CheckinService {
  #tokens
  #fetchGrant
  #getConfig
  #now
  #extraHeaders
  #stateFile
  #state = null
  #loadPromise = null
  #inFlight = null
  #started = false
  #disposed = false
  #lastError = null

  constructor({ tokens, getConfig, fetchGrant: grant = fetchGrant, now = Date.now, extraHeaders = {}, stateDir = defaultStateDir() }) {
    this.#tokens = tokens
    this.#fetchGrant = grant
    this.#getConfig = getConfig
    this.#now = now
    this.#extraHeaders = extraHeaders
    this.#stateFile = path.join(stateDir, 'checkin-state.json')
  }

  #config() {
    const raw = this.#getConfig() || {}
    return {
      enabled: raw.autoCheckin === true,
    }
  }

  async #load() {
    if (this.#state) return this.#state
    if (!this.#loadPromise) {
      this.#loadPromise = (async () => {
        try {
          const text = await fs.readFile(this.#stateFile, 'utf8')
          this.#state = normalizeState(JSON.parse(text))
        } catch {
          this.#state = emptyState()
        }
        return this.#state
      })().finally(() => { this.#loadPromise = null })
    }
    return this.#loadPromise
  }

  async #persist(state) {
    const target = this.#stateFile
    const temp = `${target}.${process.pid}.${Date.now()}.tmp`
    try {
      await fs.mkdir(path.dirname(target), { recursive: true })
      await fs.writeFile(temp, JSON.stringify(state, null, 2), 'utf8')
      await fs.rename(temp, target)
      return true
    } catch {
      try { await fs.rm(temp, { force: true }) } catch { /* ignore */ }
      return false
    }
  }

  /** 读取最新状态并汇总界面需要的信息。 */
  async status() {
    const state = await this.#load()
    const config = this.#config()
    const now = this.#now()
    return {
      enabled: config.enabled,
      mode: 'startup',
      today: localDayKey(now),
      state: { ...state, history: Array.isArray(state.history) ? state.history.slice(0, MAX_HISTORY) : [] },
      running: this.#inFlight !== null,
      lastError: this.#lastError,
    }
  }

  /** 发起一次签到尝试；并发调用会共享同一次请求。成功返回结果，失败抛出带中文信息的错误并记录状态。 */
  async attempt(trigger = 'manual') {
    if (this.#inFlight) return this.#inFlight
    this.#inFlight = this.#doAttempt(trigger).finally(() => { this.#inFlight = null })
    return this.#inFlight
  }

  async #doAttempt(trigger) {
    const now = this.#now()
    const day = localDayKey(now)
    const state = await this.#load()
    try {
      const auth = await this.#tokens.resolve()
      if (!auth) {
        throw new UpstreamError('尚未配置小浣熊账号。请打开 设置 → 反代商汤，导入本机登录态或通过网页端登录。', { code: 'AUTH_MISSING' })
      }
      const grant = (token) => this.#fetchGrant(token, {
        extraHeaders: this.#extraHeaders,
        signal: AbortSignal.timeout(20000),
      })
      let result
      try {
        result = await grant(auth.token)
      } catch (error) {
        // 网页登录凭据遇到 401 时刷新一次并重试；没有 refresh_token 时保持原错误。
        if (error && error.code === 'AUTH' && typeof this.#tokens.refreshAfterAuthFailure === 'function') {
          const fresh = await this.#tokens.refreshAfterAuthFailure(auth.token)
          if (!fresh || !fresh.token) throw error
          result = await grant(fresh.token)
        } else {
          throw error
        }
      }
      const at = new Date(this.#now()).toISOString()
      const message = result.granted
        ? '签到成功，已领取今日积分。'
        : (result.popup || '今日没有可领取的积分（可能已经领取过）。')
      const entry = { day, at, status: result.granted ? 'success' : 'none', granted: result.granted, message, trigger }
      state.day = day
      state.status = result.granted ? 'success' : 'none'
      state.granted = result.granted
      state.message = message
      state.popup = result.popup || null
      state.checkedAt = at
      state.lastAttemptAt = now
      state.history = [entry, ...(Array.isArray(state.history) ? state.history : [])].slice(0, MAX_HISTORY)
      this.#state = state
      await this.#persist(state)
      this.#lastError = null
      return { ok: true, ...entry, state: await this.status() }
    } catch (error) {
      const at = new Date(this.#now()).toISOString()
      const info = {
        code: error && error.code ? error.code : 'CHECKIN_FAILED',
        message: error && error.message ? error.message : String(error),
      }
      state.day = day
      state.status = 'error'
      state.granted = false
      state.message = info.message
      state.popup = null
      state.checkedAt = at
      state.lastAttemptAt = now
      state.history = [{ day, at, status: 'error', granted: false, message: info.message, trigger }, ...(Array.isArray(state.history) ? state.history : [])].slice(0, MAX_HISTORY)
      this.#state = state
      await this.#persist(state)
      this.#lastError = info
      if (error && typeof error === 'object') error.checkinState = await this.status()
      throw error
    }
  }

  /**
   * DSH 启动时由插件入口调用：开启「DSH 启动时自动签到」且今天还没有结论时，
   * 自动尝试签到一次。同一个进程内只会自动触发一次；已签到/未开启直接跳过。
   * 返回 { ran, reason?, result?, error? }，不会抛出异常。
   */
  async start() {
    if (this.#disposed) return { ran: false, reason: 'stopped' }
    if (this.#started) return { ran: false, reason: 'already-started' }
    this.#started = true
    const config = this.#config()
    if (!config.enabled) return { ran: false, reason: 'disabled' }
    if (this.#inFlight) return { ran: false, reason: 'running' }
    const state = await this.#load()
    const today = localDayKey(this.#now())
    if (state.day === today && (state.status === 'success' || state.status === 'none')) {
      return { ran: false, reason: 'already-checked-in' }
    }
    try {
      const result = await this.attempt('startup')
      return { ran: true, result }
    } catch (error) {
      return { ran: true, error: error && error.message ? error.message : String(error) }
    }
  }

  stop() {
    this.#disposed = true
  }
}
