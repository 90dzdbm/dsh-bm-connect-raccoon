/**
 * 小浣熊网页端 OAuth 登录（Authorization Code + PKCE 不需要，由桌面客户端登录页完成）。
 *
 * 与参考实现一致：
 *   GET  https://xiaohuanxiong.com/code/authorize
 *        ?login_source=desktop&desktop_callback=loopback
 *        &appname=办公小浣熊客户端&state=<随机值>&redirect=http://127.0.0.1:<port>/auth/callback
 *   POST .../api/web/auth/v1/login_with_authorization_code  { authorization_code }
 *   POST .../api/web/auth/v1/refresh                        { refresh_token }
 *
 * 本模块只在内存中保存授权码与一次性 state；任何 token 都不会写入日志或返回给设置页。
 */
import http from 'node:http'
import { randomBytes, randomUUID, timingSafeEqual } from 'node:crypto'
import {
  API_ORIGIN,
  WEB_AUTHORIZE_URL,
  TOKEN_EXCHANGE_URL,
  TOKEN_REFRESH_URL,
  WEB_LOGIN_APP_NAME,
  WEB_LOGIN_TIMEOUT_MS,
} from './constants.js'
import { UpstreamError } from './upstream.js'

export class WebLoginError extends Error {
  constructor(message, code = 'WEB_LOGIN_FAILED') {
    super(message)
    this.name = 'WebLoginError'
    this.code = code
  }
}

function asRecord(value) {
  return value && typeof value === 'object' && !Array.isArray(value) ? value : null
}

function cleanToken(input, label) {
  if (typeof input !== 'string') throw new Error(`${label} 不是字符串。`)
  let token = input.trim().replace(/^Bearer\s+/i, '').trim()
  if (!token || token.length < 16 || token.length > 8192 || !/^[\x21-\x7e]+$/.test(token)) {
    throw new Error(`${label} 格式无效。`)
  }
  return token
}

function upstreamMessage(body, response) {
  const record = asRecord(body) || {}
  const msg = record.message || record.msg || (asRecord(record.error) && (record.error.message || record.error.msg)) || record.error_description
  const text = typeof msg === 'string' && msg.trim() ? msg.trim() : `HTTP ${response.status}`
  return text.length > 300 ? `${text.slice(0, 300)}…` : text
}

function businessFailure(body, response) {
  if (!response.ok) return true
  const record = asRecord(body)
  if (!record) return true
  if (record.code === undefined || record.code === null) return false
  return record.code !== 0 && record.code !== 200 && record.code !== '0' && record.code !== '200'
}

async function readJson(response) {
  const text = await response.text()
  if (!text) return null
  try { return JSON.parse(text) } catch { return null }
}

function publicError(error, fallbackMessage) {
  if (error && typeof error.message === 'string' && error.message.trim()) {
    const message = error.message.trim()
    return message.length > 500 ? `${message.slice(0, 500)}…` : message
  }
  return fallbackMessage
}

function escapeHtml(value) {
  return String(value).replace(/[&<>"']/g, (ch) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[ch]))
}

function htmlPage(title, message, ok) {
  const color = ok ? '#18794e' : '#c93333'
  const safeTitle = escapeHtml(title)
  const safeMessage = escapeHtml(message)
  return [
    '<!doctype html><html lang="zh-CN"><head><meta charset="utf-8">',
    '<meta name="viewport" content="width=device-width, initial-scale=1">',
    `<title>${safeTitle}</title><style>body{margin:0;padding:40px 20px;background:#f6f7f9;color:#1f2328;font:15px/1.7 -apple-system,BlinkMacSystemFont,"Segoe UI","Microsoft YaHei",sans-serif;text-align:center}main{max-width:460px;margin:8vh auto;padding:28px 24px;background:#fff;border:1px solid #e1e4e8;border-radius:14px}h1{margin:0 0 10px;color:${color};font-size:20px}p{margin:0;color:#57606a;word-break:break-word}</style></head><body><main><h1>${safeTitle}</h1><p>${safeMessage}</p></main></body></html>`,
  ].join('')
}

/** 生成浏览器授权地址。state 与 redirect 都由调用方生成并校验。 */
export function buildAuthorizeUrl({ state, redirectUri, origin = API_ORIGIN }) {
  const url = new URL(origin.replace(/\/+$/, '') + '/code/authorize')
  url.searchParams.set('login_source', 'desktop')
  url.searchParams.set('desktop_callback', 'loopback')
  url.searchParams.set('appname', WEB_LOGIN_APP_NAME)
  url.searchParams.set('state', state)
  url.searchParams.set('redirect', redirectUri)
  return url.toString()
}

/**
 * 用浏览器回调里的授权码换取 access_token 与 refresh_token。
 * 返回的两种 token 只交给内存里的 TokenStore，不进入 route 响应。
 */
export async function exchangeCode(code, { fetchImpl = fetch, origin = API_ORIGIN, signal } = {}) {
  if (typeof code !== 'string' || !code.trim() || code.length > 8192) {
    throw new WebLoginError('授权码为空或格式不正确，请重新发起网页登录。', 'WEB_LOGIN_CODE_INVALID')
  }
  let response
  let body
  try {
    response = await fetchImpl(`${origin.replace(/\/+$/, '')}/api/web/auth/v1/login_with_authorization_code`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ authorization_code: code.trim() }),
      signal,
    })
    body = await readJson(response)
  } catch (error) {
    if (error && (error.name === 'AbortError' || error.name === 'TimeoutError')) {
      throw new WebLoginError('授权码兑换超时，请重新发起网页登录。', 'WEB_LOGIN_TIMEOUT')
    }
    throw new WebLoginError('无法连接小浣熊授权服务，请检查网络后重试。', 'WEB_LOGIN_TRANSPORT')
  }
  if (body && typeof body === 'object'
    && (body.code === 200035 || body.code === '200035' || body.biz_code === 'COMMON_AUTHORIZATION_CODE_NOT_FOUND')) {
    throw new WebLoginError('授权码已失效或已使用，请重新发起网页登录。', 'WEB_LOGIN_EXPIRED')
  }
  if (businessFailure(body, response)) {
    throw new WebLoginError(`小浣熊登录授权失败：${upstreamMessage(body, response)}`, 'WEB_LOGIN_EXCHANGE_FAILED')
  }
  const data = asRecord(body.data) || (asRecord(body) && body.access_token ? body : null)
  let accessToken
  let refreshToken
  try {
    if (!data) throw new Error('缺少 access_token')
    accessToken = cleanToken(data.access_token, 'access_token')
    if (data.refresh_token !== undefined && data.refresh_token !== null && data.refresh_token !== '') {
      refreshToken = cleanToken(data.refresh_token, 'refresh_token')
    }
  } catch (error) {
    throw new WebLoginError(`小浣熊授权响应异常：${error.message}`, 'WEB_LOGIN_RESPONSE_INVALID')
  }
  return { accessToken, refreshToken: refreshToken || null }
}

/**
 * 用 refresh_token 续期。失败时抛出带 code 的 UpstreamError，供凭据解析与调用方区分 AUTH/网络问题。
 */
export async function refreshAccessToken(refreshToken, { fetchImpl = fetch, origin = API_ORIGIN, signal } = {}) {
  const current = cleanToken(refreshToken, 'refresh_token')
  let response
  let body
  try {
    response = await fetchImpl(`${origin.replace(/\/+$/, '')}/api/web/auth/v1/refresh`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ refresh_token: current }),
      signal,
    })
    body = await readJson(response)
  } catch (error) {
    if (error && (error.name === 'AbortError' || error.name === 'TimeoutError')) {
      throw new UpstreamError('续期小浣熊登录态超时，请稍后重试。', { code: 'TIMEOUT' })
    }
    throw new UpstreamError('无法连接小浣熊登录态续期服务，请检查网络或系统代理后重试。', { code: 'TRANSPORT' })
  }
  const failedBusiness = businessFailure(body, response)
  if (failedBusiness) {
    const rejected = response.status === 401 || response.status === 403 || (response.ok && body && body.code !== undefined && body.code !== null)
    const detail = rejected ? '刷新令牌无效或已过期，请重新进行网页端登录。' : upstreamMessage(body, response)
    throw new UpstreamError(`小浣熊登录态续期失败：${detail}`, {
      code: rejected ? 'AUTH' : 'UPSTREAM',
      status: response.status,
    })
  }
  const data = asRecord(body.data) || (asRecord(body) && body.access_token ? body : null)
  let accessToken
  let nextRefresh = current
  try {
    if (!data) throw new Error('缺少 access_token')
    accessToken = cleanToken(data.access_token, 'access_token')
    if (data.refresh_token !== undefined && data.refresh_token !== null && data.refresh_token !== '') {
      nextRefresh = cleanToken(data.refresh_token, 'refresh_token')
    }
  } catch (error) {
    throw new UpstreamError(`小浣熊登录态续期响应异常：${error.message}`, { code: 'MALFORMED_RESPONSE', status: response.status })
  }
  return { accessToken, refreshToken: nextRefresh }
}

/**
 * 管理一次性的本机 loopback 回调与登录会话状态。同一时间只允许一个登录会话。
 * tokens 需提供 resolve/saveWebLogin/clear 与可选的 cancel；validateCatalog(accessToken) 返回原始目录 JSON；
 * onValidated(json) 在凭据已保存后接收已校验的目录（用于预热模型列表）。
 */
export class WebLoginManager {
  #tokens
  #validateCatalog
  #onValidated
  #fetchImpl
  #origin
  #timeoutMs
  #exchangeTimeoutMs
  #now
  #logger
  #session = null

  constructor({
    tokens,
    validateCatalog,
    onValidated,
    fetchImpl = fetch,
    origin = API_ORIGIN,
    timeoutMs = WEB_LOGIN_TIMEOUT_MS,
    exchangeTimeoutMs = 30000,
    now = Date.now,
    logger,
  } = {}) {
    this.#tokens = tokens
    this.#validateCatalog = validateCatalog
    this.#onValidated = onValidated
    this.#fetchImpl = fetchImpl
    this.#origin = origin
    this.#timeoutMs = timeoutMs
    this.#exchangeTimeoutMs = exchangeTimeoutMs
    this.#now = now
    this.#logger = logger
  }

  #warn(error) {
    try {
      if (this.#logger && typeof this.#logger.warn === 'function') {
        this.#logger.warn('raccoon: web login issue: %s', error && error.message ? error.message : String(error))
      }
    } catch { /* ignore */ }
  }

  #publicView(session = this.#session) {
    if (!session) {
      return { id: null, phase: 'idle', active: false, authUrl: null, startedAt: null, expiresAt: null, error: null }
    }
    return {
      id: session.id,
      phase: session.phase,
      active: session.phase === 'pending' || session.phase === 'exchanging',
      // state 只通过 authUrl 交给同一个设置页，由用户在浏览器中完成授权。
      authUrl: session.phase === 'pending' ? session.authUrl : null,
      startedAt: new Date(session.createdAt).toISOString(),
      expiresAt: new Date(session.expiresAt).toISOString(),
      error: session.error,
    }
  }

  status() {
    return this.#publicView()
  }

  #closeTransport(session) {
    if (session.timer) {
      clearTimeout(session.timer)
      session.timer = null
    }
    try {
      if (session.server.listening) {
        session.server.close()
        if (typeof session.server.closeIdleConnections === 'function') session.server.closeIdleConnections()
      }
    } catch { /* ignore */ }
  }

  #retire(session, abort = true) {
    if (!session) return
    if (abort && session.controller) {
      try { session.controller.abort() } catch { /* ignore */ }
    }
    this.#closeTransport(session)
  }

  async start() {
    if (!this.#tokens || typeof this.#tokens.saveWebLogin !== 'function') {
      throw new WebLoginError('当前账号存储不支持网页登录。', 'WEB_LOGIN_UNSUPPORTED')
    }
    // 同一时间只保留一个会话；发起新会话时旧会话作废。
    this.#retire(this.#session)
    const state = randomBytes(32).toString('hex')
    const server = http.createServer((req, res) => {
      void this.#handleCallback(session, req, res)
    })
    try {
      await new Promise((resolve, reject) => {
        const onError = (error) => reject(error)
        server.once('error', onError)
        server.listen(0, '127.0.0.1', () => {
          server.off('error', onError)
          resolve()
        })
      })
    } catch (error) {
      try { server.close() } catch { /* ignore */ }
      throw new WebLoginError(`无法在本机启动登录回调服务：${error && error.message ? error.message : '未知错误'}`, 'WEB_LOGIN_UNAVAILABLE')
    }
    const address = server.address()
    const port = address && typeof address === 'object' ? address.port : 0
    if (!port) {
      try { server.close() } catch { /* ignore */ }
      throw new WebLoginError('无法获取本机登录回调端口，请重试。', 'WEB_LOGIN_UNAVAILABLE')
    }
    const redirectUri = `http://127.0.0.1:${port}/auth/callback`
    const createdAt = this.#now()
    const session = {
      id: randomUUID(),
      state,
      server,
      redirectUri,
      authUrl: buildAuthorizeUrl({ state, redirectUri, origin: this.#origin }),
      phase: 'pending',
      createdAt,
      expiresAt: createdAt + this.#timeoutMs,
      error: null,
      timer: null,
      controller: null,
    }
    this.#session = session
    session.timer = setTimeout(() => {
      if (session.phase !== 'pending') return
      session.phase = 'error'
      session.error = { code: 'WEB_LOGIN_TIMEOUT', message: '网页登录等待超时，请重新发起登录。' }
      session.timer = null
      this.#retire(session)
    }, this.#timeoutMs)
    if (typeof session.timer.unref === 'function') session.timer.unref()
    return this.#publicView(session)
  }

  cancel() {
    const session = this.#session
    if (!session) return this.#publicView(null)
    if (session.phase === 'pending' || session.phase === 'exchanging') {
      session.phase = 'cancelled'
      session.error = null
      this.#retire(session)
    }
    return this.#publicView(session)
  }

  dispose() {
    this.cancel()
    this.#session = null
  }

  #respond(res, statusCode, title, message, ok, extraHeaders = {}) {
    try {
      if (res.headersSent || res.writableEnded) return
      const body = htmlPage(title, message, ok)
      res.writeHead(statusCode, {
        'Content-Type': 'text/html; charset=utf-8',
        'Content-Length': Buffer.byteLength(body),
        'Cache-Control': 'no-store',
        Connection: 'close',
        ...extraHeaders,
      })
      res.end(body)
    } catch { /* 浏览器可能已经关闭连接 */ }
  }

  async #handleCallback(session, req, res) {
    try {
      const url = new URL(req.url || '/', 'http://127.0.0.1')
      if (url.pathname !== '/auth/callback') {
        this.#respond(res, 404, '未找到', '请从 DSH 设置页的“反代商汤”重新发起网页登录。', false)
        return
      }
      if (req.method !== 'GET') {
        this.#respond(res, 405, '请求方式不支持', '请使用浏览器打开登录授权链接。', false, { Allow: 'GET' })
        return
      }
      if (this.#session !== session || session.phase !== 'pending') {
        this.#respond(res, 409, '登录会话已结束', '该登录请求已完成、已取消或已超时，请回到 DSH 重新发起登录。', false)
        return
      }
      const returnedState = url.searchParams.get('state') || ''
      const expected = session.state
      const sameLength = returnedState.length === expected.length
      const stateOk = sameLength && timingSafeEqual(Buffer.from(returnedState), Buffer.from(expected))
      if (!stateOk) {
        this.#respond(res, 400, '登录校验失败', 'state 参数不匹配，本次回调已拒绝。请回到 DSH 重新发起网页登录。', false)
        return
      }
      const code = url.searchParams.get('code') || url.searchParams.get('authorization_code') || ''
      if (!code.trim()) {
        const upstreamMsg = url.searchParams.get('error_description') || url.searchParams.get('error') || ''
        const detail = upstreamMsg ? `：${upstreamMsg.slice(0, 200)}` : ''
        this.#respond(res, 400, '未收到授权码', '小浣熊没有返回授权码' + detail + '。请回到 DSH 重新发起网页登录。', false)
        return
      }
      session.phase = 'exchanging'
      session.controller = new AbortController()
      const signal = AbortSignal.any
        ? AbortSignal.any([session.controller.signal, AbortSignal.timeout(this.#exchangeTimeoutMs)])
        : session.controller.signal
      let exchanged
      try {
        exchanged = await exchangeCode(code, { fetchImpl: this.#fetchImpl, origin: this.#origin, signal })
      } catch (error) {
        if (session.phase !== 'exchanging') return
        session.phase = 'error'
        session.error = { code: error && error.code ? error.code : 'WEB_LOGIN_FAILED', message: publicError(error, '授权码兑换失败，请重新发起网页登录。') }
        this.#retire(session)
        this.#respond(res, 502, '小浣熊登录失败', session.error.message + ' 请回到 DSH 重试。', false)
        return
      }
      if (this.#session !== session || session.phase !== 'exchanging') return
      try {
        const json = await this.#validateCatalog(exchanged.accessToken)
        if (this.#session !== session || session.phase !== 'exchanging') return
        await this.#tokens.saveWebLogin(exchanged.accessToken, exchanged.refreshToken || '')
        if (this.#session !== session || session.phase !== 'exchanging') return
        try { await this.#onValidated(json) } catch (error) { this.#warn(error) }
      } catch (error) {
        if (session.phase !== 'exchanging') return
        session.phase = 'error'
        session.error = { code: error && error.code ? error.code : 'WEB_LOGIN_SAVE_FAILED', message: publicError(error, '保存登录态或验证模型目录失败，请重试。') }
        this.#retire(session)
        this.#respond(res, 502, '小浣熊登录未完成', session.error.message + ' 请回到 DSH 查看详情。', false)
        return
      }
      if (this.#session !== session || session.phase !== 'exchanging') return
      session.phase = 'done'
      session.error = null
      this.#closeTransport(session)
      this.#respond(res, 200, '小浣熊登录成功', '授权已完成，账号与模型列表已保存到 DSH。现在可以关闭此页面并回到“反代商汤”设置。', true)
    } catch (error) {
      this.#warn(error)
      this.#respond(res, 500, '登录处理失败', '处理登录回调时发生意外错误，请回到 DSH 重新发起网页登录。', false)
    }
  }
}
