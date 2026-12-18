/**
 * 小浣熊网页接口的最小客户端：模型目录、每日积分领取、对话流。
 * 这里不依赖任何 DSH 主机包，便于脱离宿主做单元测试。
 */
import { randomUUID } from 'node:crypto'
import {
  CATALOG_URL,
  CHAT_URL,
  CLIENT_PLATFORM,
  CLIENT_VERSION,
  GRANT_URL,
} from './constants.js'

export class UpstreamError extends Error {
  /**
   * @param {string} message 面向用户的中文错误信息（不含 token）。
   * @param {{code?: string, status?: number, hint?: string}} [details]
   */
  constructor(message, details = {}) {
    super(message)
    this.name = 'UpstreamError'
    this.code = details.code || 'UPSTREAM'
    if (details.status !== undefined) this.status = details.status
    if (details.hint) this.hint = details.hint
  }
}

function clip(value, length) {
  return String(value ?? '').replace(/\s+/g, ' ').trim().slice(0, length)
}

/** 从上游错误响应里提取可展示的信息（会裁剪长度）。 */
export function extractUpstreamMessage(text) {
  const raw = String(text ?? '').trim()
  if (!raw) return ''
  try {
    const json = JSON.parse(raw)
    if (json && typeof json === 'object') {
      if (typeof json.message === 'string' && json.message.trim()) return clip(json.message, 240)
      if (typeof json.msg === 'string' && json.msg.trim()) return clip(json.msg, 240)
      if (typeof json.detail === 'string' && json.detail.trim()) return clip(json.detail, 240)
      const error = json.error
      if (typeof error === 'string') return clip(error, 240)
      if (error && typeof error === 'object' && typeof error.message === 'string') return clip(error.message, 240)
      if (typeof json.biz_code === 'string' && json.biz_code !== 'OK') return clip(json.biz_code, 120)
      if (typeof json.code === 'number' && json.code !== 0) return clip(`code ${json.code}`, 120)
    }
  } catch {
    // 不是 JSON：返回裁剪后的纯文本
  }
  return clip(raw.replace(/<[^>]*>/g, ' '), 240)
}

function looksLikeAuthFailure(status, detail, code) {
  if (status === 401 || status === 403) return true
  if (code === 401 || code === 403) return true
  return /(^|[^a-z])(unauthori[sz]ed|token|login|not\s*login|expired|invalid\s*credential|未登录|登录失效|登录过期|重新登录)/i.test(detail || '')
}

function authError() {
  return new UpstreamError(
    '小浣熊登录凭据无效或已过期。请重新登录小浣熊桌面端后导入账号，或粘贴新的 access_token。',
    { code: 'AUTH', status: 401, hint: '导入本机登录态，或更新 access_token' },
  )
}

/** 把上游非 2xx 响应转为带中文提示的错误。 */
export function errorFromHttp(status, text, action = '请求') {
  const detail = extractUpstreamMessage(text)
  if (looksLikeAuthFailure(status, detail)) return authError()
  if (status === 429) {
    return new UpstreamError('小浣熊接口触发了频率限制，请稍候再试。', { code: 'RATE_LIMIT', status })
  }
  if (status >= 500) {
    return new UpstreamError(`小浣熊服务暂时不可用（HTTP ${status}）。${detail ? `详情：${detail}` : ''}`.trim(), {
      code: 'UPSTREAM', status,
    })
  }
  return new UpstreamError(
    `小浣熊${action}失败（HTTP ${status}）${detail ? `：${detail}` : ''}`,
    { code: 'UPSTREAM', status },
  )
}

function networkError(error, action) {
  if (error && (error.name === 'AbortError' || error.name === 'TimeoutError' || error.code === 'ABORT_ERR')) {
    const timeout = error.name === 'TimeoutError'
    return new UpstreamError(
      timeout ? `小浣熊${action}超时，请检查网络后重试。` : `小浣熊${action}已取消。`,
      { code: timeout ? 'TIMEOUT' : 'ABORTED' },
    )
  }
  if (error instanceof UpstreamError) return error
  const causeCode = error && error.cause && (error.cause.code || error.cause.name)
  const detail = clip(causeCode || (error && error.message) || '网络错误', 120)
  return new UpstreamError(
    `无法连接小浣熊服务（${action}）：${detail}`,
    { code: 'TRANSPORT', hint: '请确认本机网络能访问 xiaohuanxiong.com' },
  )
}

function codeOf(json) {
  if (!json || typeof json !== 'object') return undefined
  return json.code ?? json.biz_code
}

function bizNotOk(json) {
  if (!json || typeof json !== 'object') return false
  let bad = false
  if ('code' in json && json.code !== 0 && json.code !== '0' && json.code !== undefined) bad = true
  if ('biz_code' in json && json.biz_code !== 'OK' && json.biz_code !== 'ok' && json.biz_code !== undefined) bad = true
  return bad
}

function businessError(json, action) {
  const detail = extractUpstreamMessage(JSON.stringify(json))
  if (looksLikeAuthFailure(undefined, detail, codeOf(json))) return authError()
  return new UpstreamError(
    `小浣熊${action}失败：${detail || '接口返回了未成功的业务状态'}`,
    { code: 'UPSTREAM' },
  )
}

/**
 * 发起一个返回 JSON 的上游请求。
 * 网络层的失败统一变成 UpstreamError；HTTP 非 2xx 不会抛出原始响应体（避免向日志泄露信息）。
 */
async function fetchJson(url, { method = 'GET', token, action, signal, extraHeaders = {}, body } = {}) {
  const headers = {
    ...extraHeaders,
    Authorization: `Bearer ${token}`,
    Accept: 'application/json',
    'X-Client-Platform': CLIENT_PLATFORM,
    'X-Client-Version': CLIENT_VERSION,
  }
  if (body !== undefined) headers['Content-Type'] = 'application/json'
  let response
  try {
    response = await fetch(url, { method, headers, body, signal })
  } catch (error) {
    throw networkError(error, action)
  }
  let text = ''
  try {
    text = await response.text()
  } catch (error) {
    throw networkError(error, action)
  }
  if (!response.ok) throw errorFromHttp(response.status, text, action)
  let json
  try {
    json = JSON.parse(text)
  } catch {
    throw new UpstreamError(`小浣熊${action}返回了无法解析的数据。`, { code: 'MALFORMED_RESPONSE' })
  }
  if (bizNotOk(json)) throw businessError(json, action)
  return json
}

/** 拉取原始模型目录 JSON（由 catalog.js 负责结构校验与规范化）。 */
export async function fetchCatalogJson(token, options = {}) {
  return fetchJson(CATALOG_URL, {
    token,
    action: '获取模型目录',
    signal: options.signal,
    extraHeaders: options.extraHeaders,
  })
}

function normalizePopup(popup) {
  if (popup === null || popup === undefined) return null
  if (typeof popup === 'string') return clip(popup, 500) || null
  try {
    return clip(JSON.stringify(popup), 500) || null
  } catch {
    return null
  }
}

/**
 * 查询/领取今日积分（桌面端登录积分）。同一个接口：POST 空对象。
 * @returns {Promise<{granted: boolean, popup: string | null, message: string | null}>}
 */
export async function fetchGrant(token, options = {}) {
  const json = await fetchJson(GRANT_URL, {
    method: 'POST',
    token,
    action: '每日签到',
    signal: options.signal,
    extraHeaders: options.extraHeaders,
    body: '{}',
  })
  const data = json && typeof json.data === 'object' && json.data !== null ? json.data : {}
  return {
    granted: data.granted === true,
    popup: normalizePopup(data.popup),
    message: typeof json.message === 'string' ? clip(json.message, 120) : null,
  }
}

function headerSafe(value, pattern) {
  return typeof value === 'string' && pattern.test(value) ? value : undefined
}

/**
 * 发起流式对话请求。成功时返回原始 Response；任何非 2xx、非 SSE 或网络错误都在这里抛出 UpstreamError。
 * 调用者负责消费 response.body（见 parseSseData）。
 */
export async function openChatStream(token, body, options = {}) {
  const sessionId = headerSafe(options.sessionId, /^[\x21-\x7e]{1,160}$/) || `dsh-${randomUUID()}`
  const turnId = headerSafe(options.turnId, /^[\x21-\x7e]{1,160}$/) || `turn-${randomUUID()}`
  const headers = {
    ...options.extraHeaders,
    Authorization: `Bearer ${token}`,
    'Content-Type': 'application/json',
    Accept: 'text/event-stream',
    'X-Client-Platform': CLIENT_PLATFORM,
    'X-Client-Version': CLIENT_VERSION,
    'X-RACCOON-Session-ID': sessionId,
    'X-RACCOON-Turn-ID': turnId,
  }
  let response
  try {
    response = await fetch(CHAT_URL, {
      method: 'POST',
      headers,
      body: JSON.stringify(body),
      signal: options.signal,
    })
  } catch (error) {
    throw networkError(error, '对话请求')
  }
  if (!response.ok) {
    let text = ''
    try { text = (await response.text()).slice(0, 8192) } catch { /* ignore */ }
    throw errorFromHttp(response.status, text, '对话请求')
  }
  const contentType = (response.headers.get('content-type') || '').toLowerCase()
  if (!contentType.includes('text/event-stream')) {
    let text = ''
    try { text = (await response.text()).slice(0, 8192) } catch { /* ignore */ }
    let detail = extractUpstreamMessage(text)
    let code
    try {
      const json = JSON.parse(text)
      code = codeOf(json)
      if (json && json.error && looksLikeAuthFailure(undefined, detail, code)) throw authError()
    } catch (error) {
      if (error instanceof UpstreamError) throw error
    }
    throw new UpstreamError(
      `小浣熊对话接口没有返回事件流${detail ? `：${detail}` : `（content-type: ${contentType || '未知'}）`}`,
      { code: 'MALFORMED_RESPONSE', status: response.status },
    )
  }
  return response
}

/**
 * 把 SSE 字节流解析为 data 事件序列（多行 data: 按 SSE 规范用换行连接，忽略注释与 event/id/retry 行）。
 * @param {ReadableStream<Uint8Array> | ArrayBuffer | Uint8Array} body
 * @returns {AsyncGenerator<string>}
 */
export async function* parseSseData(body) {
  const decoder = new TextDecoder('utf-8')
  let buffer = ''
  let dataLines = []

  const feedLines = function* (flushEnd = false) {
    let newline
    while ((newline = buffer.indexOf('\n')) >= 0) {
      let line = buffer.slice(0, newline)
      buffer = buffer.slice(newline + 1)
      if (line.endsWith('\r')) line = line.slice(0, -1)
      yield* handleLine(line)
    }
    if (flushEnd) {
      let rest = buffer.replace(/\r$/, '')
      buffer = ''
      if (rest) yield* handleLine(rest)
      yield* handleLine('')
    }
  }

  const handleLine = function* (line) {
    if (line === '') {
      if (dataLines.length > 0) {
        const data = dataLines.join('\n')
        dataLines = []
        yield data
      }
      return
    }
    if (line.startsWith(':')) return
    if (line.startsWith('data:')) {
      dataLines.push(line.slice(5).replace(/^ /, ''))
    }
    // event: / id: / retry: 字段对本协议无用途，忽略
  }

  let iterable
  if (body instanceof Uint8Array) iterable = [body]
  else if (body instanceof ArrayBuffer) iterable = [new Uint8Array(body)]
  else iterable = body

  for await (const chunk of iterable) {
    buffer += decoder.decode(chunk, { stream: true })
    yield* feedLines(false)
  }
  buffer += decoder.decode()
  yield* feedLines(true)
}
