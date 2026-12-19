/**
 * 设置页「反代商汤」使用的同源 HTTP 接口。
 *
 * 所有接口都注册在 DSH webServer 的 /plugins/dsh-bm-connect-raccoon 前缀下，
 * 由 DSH 自身的登录鉴权保护；额外校验 Origin/Host，拒绝跨站页面调用。
 * 任何响应都不包含完整的 access_token。
 */
import { PROVIDER_ID, PROVIDER_NAME, TEST_TIMEOUT_MS } from './constants.js'
import { normalizeToken } from './token-store.js'
import { parseCatalog } from './catalog.js'
import { fetchCatalogJson } from './upstream.js'
import { WebLoginManager } from './web-login.js'

export const ROUTE_PREFIX = '/plugins/dsh-bm-connect-raccoon'
const MAX_BODY_BYTES = 64 * 1024

export class RouteError extends Error {
  constructor(message, code = 'INVALID_REQUEST', status = 400) {
    super(message)
    this.name = 'RouteError'
    this.code = code
    this.status = status
  }
}

function sendJson(res, status, payload) {
  const body = JSON.stringify(payload)
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Content-Length': Buffer.byteLength(body),
    'Cache-Control': 'no-store',
  })
  res.end(body)
}

function bareHostname(value) {
  const host = String(value ?? '').trim().toLowerCase().replace(/^\[|\]$/g, '')
  return host
}

/** 只允许同源页面（DSH Web GUI 自身）调用；没有 Origin 头的本地客户端也允许。 */
export function isTrustedOrigin(req) {
  const origin = req.headers.origin
  if (origin === undefined || String(origin).trim() === '') return true
  try {
    const url = new URL(String(origin))
    const hostname = bareHostname(url.hostname)
    if (hostname === 'localhost' || hostname === '127.0.0.1' || hostname === '::1') return true
    const rawHost = req.headers.host
    if (typeof rawHost === 'string' && rawHost.trim() !== '') {
      if (hostname === bareHostname(new URL(`http://${rawHost}`).hostname)) return true
    }
    const local = req.socket && req.socket.localAddress
    if (typeof local === 'string' && local.trim() !== '' && hostname === bareHostname(local)) return true
    return false
  } catch {
    return false
  }
}

export async function readJsonBody(req) {
  const chunks = []
  let size = 0
  for await (const chunk of req) {
    const buffer = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk)
    size += buffer.length
    if (size > MAX_BODY_BYTES) {
      throw new RouteError('请求内容过大。', 'BODY_TOO_LARGE', 413)
    }
    chunks.push(buffer)
  }
  const text = Buffer.concat(chunks).toString('utf8').trim()
  if (text === '') return {}
  let parsed
  try {
    parsed = JSON.parse(text)
  } catch {
    throw new RouteError('请求内容不是有效的 JSON。', 'MALFORMED_BODY', 400)
  }
  if (parsed === null || typeof parsed !== 'object' || Array.isArray(parsed)) {
    throw new RouteError('请求内容必须是 JSON 对象。', 'MALFORMED_BODY', 400)
  }
  return parsed
}

/** 将内部错误转换为可安全返回给浏览器的 { status, error }。 */
export function describeError(error) {
  if (error instanceof RouteError) {
    return { status: error.status, error: { code: error.code, message: error.message } }
  }
  const code = error && typeof error.code === 'string' ? error.code : 'INTERNAL_ERROR'
  const message = error && typeof error.message === 'string' && error.message.trim()
    ? error.message
    : '操作失败，请稍后重试。'
  const hint = error && typeof error.hint === 'string' ? error.hint : undefined
  const errorBody = { code, message, ...(hint ? { hint } : {}) }
  switch (code) {
    case 'INVALID_REQUEST':
    case 'INVALID_RESPONSE':
      return { status: 400, error: errorBody }
    case 'TOKEN_INVALID':
    case 'LOCAL_AUTH_UNAVAILABLE':
      return { status: 400, error: errorBody }
    case 'AUTH':
    case 'AUTH_MISSING':
      return { status: 401, error: errorBody }
    case 'RATE_LIMIT':
      return { status: 429, error: errorBody }
    case 'TIMEOUT':
    case 'WEB_LOGIN_TIMEOUT':
      return { status: 504, error: errorBody }
    case 'WEB_LOGIN_UNAVAILABLE':
      return { status: 500, error: errorBody }
    case 'WEB_LOGIN_UNSUPPORTED':
      return { status: 503, error: errorBody }
    case 'WEB_LOGIN_CODE_INVALID':
    case 'WEB_LOGIN_INVALID_STATE':
      return { status: 400, error: errorBody }
    case 'WEB_LOGIN_TRANSPORT':
    case 'WEB_LOGIN_EXCHANGE_FAILED':
    case 'WEB_LOGIN_RESPONSE_INVALID':
    case 'WEB_LOGIN_SAVE_FAILED':
    case 'WEB_LOGIN_FAILED':
      return { status: 502, error: errorBody }
    case 'ABORTED':
      return { status: 499, error: errorBody }
    case 'CREDENTIAL_SERVICE_UNAVAILABLE':
      return { status: 503, error: errorBody }
    case 'TRANSPORT':
    case 'UPSTREAM':
    case 'MALFORMED_RESPONSE':
      return { status: 502, error: errorBody }
    default:
      return { status: 500, error: { code, message } }
  }
}

function selectionView(selection) {
  if (!selection || typeof selection !== 'object') return null
  if (typeof selection.provider !== 'string' || typeof selection.model !== 'string') return null
  return {
    provider: selection.provider,
    model: selection.model,
    ...(typeof selection.reasoningEffort === 'string' ? { reasoningEffort: selection.reasoningEffort } : {}),
  }
}

function visibleModels(snapshot) {
  return (snapshot && Array.isArray(snapshot.models) ? snapshot.models : []).filter(model => model && model.visible !== false)
}

/**
 * 创建全部路由处理函数（与 webServer 解耦，便于把 HTTP 层换成假对象做单元测试）。
 */
export function createHandlers({ tokens, catalog, checkin, settings, getDefaultSelection, logger, extraHeaders = {}, notifyCatalogChange = () => {} }) {
  const timeoutSignal = () => AbortSignal.timeout(TEST_TIMEOUT_MS)

  async function validateCatalog(token) {
    const json = await fetchCatalogJson(token, { extraHeaders, signal: timeoutSignal() })
    parseCatalog(json)
    return json
  }

  // 一次性 loopback 回调会话：浏览器完成小浣熊授权后，先把 token 兑换并校验模型目录，
  // 再保存到 DSH 凭据库。设置页只能拿到 authUrl 与会话状态，不会拿到 token。
  const webLogin = new WebLoginManager({
    tokens,
    validateCatalog,
    onValidated(json) {
      try { catalog.acceptValidated(json) } catch { /* validateCatalog 已校验过 */ }
      notifyCatalogChange()
    },
    logger,
  })

  async function buildState() {
    const [account, checkinStatus, catalogView, config] = await Promise.all([
      tokens.status(),
      checkin.status(),
      catalog.describe(),
      settings.snapshot(),
    ])
    return {
      provider: { id: PROVIDER_ID, name: PROVIDER_NAME },
      config,
      account,
      checkin: checkinStatus,
      catalog: catalogView,
      webLogin: webLogin.status(),
      defaultSelection: typeof getDefaultSelection === 'function' ? selectionView(getDefaultSelection()) : null,
    }
  }

  async function saveAccountFromToken(input) {
    const token = normalizeToken(input)
    webLogin.cancel()
    const json = await validateCatalog(token)
    await tokens.save(token)
    try {
      catalog.acceptValidated(json)
    } catch { /* 已在上面的 parseCatalog 校验过；这里不会失败 */ }
    notifyCatalogChange()
    return { ok: true, message: '账号凭据已保存到 DSH 凭据库。', state: await buildState() }
  }

  async function importLocal() {
    const token = await tokens.readLocalToken()
    return saveAccountFromToken(token)
  }

  async function clearAccount() {
    webLogin.cancel()
    const cleared = await tokens.clear()
    catalog.reset()
    notifyCatalogChange()
    return {
      ok: true,
      message: cleared
        ? '已清除插件保存的 DSH 凭据。'
        : 'DSH 凭据服务不可用，没有需要清除的插件凭据。',
      state: await buildState(),
    }
  }

  async function testConnection(body) {
    const started = Date.now()
    let auth = await tokens.resolve()
    if (!auth) {
      throw new RouteError(
        '尚未配置小浣熊账号。请先导入本机小浣熊登录态，或通过网页端登录小浣熊账号。',
        'AUTH_MISSING',
        400,
      )
    }
    let sourceLabel = auth.sourceLabel || (auth.source === 'local' ? '本机小浣熊登录（只读）' : 'DSH 凭据库（插件）')
    let json
    try {
      json = await fetchCatalogJson(auth.token, { extraHeaders, signal: timeoutSignal() })
    } catch (error) {
      if (error && error.code === 'AUTH' && typeof tokens.refreshAfterAuthFailure === 'function') {
        const fresh = await tokens.refreshAfterAuthFailure(auth.token)
        if (!fresh) throw error
        auth = fresh
        sourceLabel = fresh.sourceLabel || sourceLabel
        json = await fetchCatalogJson(auth.token, { extraHeaders, signal: timeoutSignal() })
      } else {
        throw error
      }
    }
    const parsed = parseCatalog(json)
    const latencyMs = Date.now() - started
    catalog.acceptValidated(json)
    notifyCatalogChange()
    const visible = visibleModels(parsed)
    return {
      ok: true,
      result: {
        sourceLabel,
        latencyMs,
        modelCount: visible.length,
        totalModelCount: parsed.models.length,
        defaultModel: parsed.defaultModel || null,
        models: visible.map(model => ({ id: model.id, name: model.name })),
      },
      state: await buildState(),
    }
  }

  async function refreshCatalog() {
    await catalog.refresh({ force: true })
    notifyCatalogChange()
    return { ok: true, message: '模型列表已刷新。', state: await buildState() }
  }

  async function updateConfig(body) {
    const patch = {}
    for (const key of ['autoCheckin', 'defaultModel']) {
      if (body && Object.prototype.hasOwnProperty.call(body, key)) patch[key] = body[key]
    }
    if (Object.keys(patch).length === 0) throw new RouteError('没有可保存的设置项。', 'INVALID_REQUEST', 400)
    let saveDefaultSelection = false
    if (Object.prototype.hasOwnProperty.call(patch, 'defaultModel')) {
      if (typeof patch.defaultModel !== 'string') throw new RouteError('默认模型必须是模型 ID 字符串。', 'INVALID_REQUEST', 400)
      const model = patch.defaultModel.trim()
      patch.defaultModel = model
      if (model !== '') {
        const service = typeof getDefaultSelection === 'function' ? getDefaultSelection(true) : null
        if (!service || typeof service.saveSelection !== 'function') {
          throw new RouteError('DSH 默认模型服务不可用，无法把该模型设为默认模型。', 'DEFAULT_MODEL_UNAVAILABLE', 503)
        }
        saveDefaultSelection = true
        const snapshot = await catalog.getSnapshot()
        if (!(snapshot.models || []).some(item => item && item.id === model && item.visible !== false)) {
          throw new RouteError('所选模型不在当前小浣熊模型列表中，请刷新模型列表后重试。', 'UNKNOWN_MODEL', 400)
        }
      }
    }
    if (saveDefaultSelection) {
      const service = getDefaultSelection(true)
      await service.saveSelection({ provider: PROVIDER_ID, model: patch.defaultModel })
    }
    await settings.update(patch)
    return { ok: true, message: '设置已保存。', state: await buildState() }
  }

  async function runCheckin() {
    const result = await checkin.attempt('manual')
    return { ok: true, message: result.message || '签到操作已完成。', result, state: await buildState() }
  }

  async function getState() {
    return { ok: true, state: await buildState() }
  }

  async function startWebLogin() {
    try {
      const view = await webLogin.start()
      return {
        ok: true,
        message: '已生成网页端登录授权地址，请在浏览器中完成小浣熊登录。',
        webLogin: view,
        state: await buildState(),
      }
    } catch (error) {
      if (error && typeof error.message === 'string' && error.code) {
        throw new RouteError(error.message, error.code, error.code === 'WEB_LOGIN_UNSUPPORTED' ? 503 : 500)
      }
      throw error
    }
  }

  async function webLoginStatus() {
    return { ok: true, webLogin: webLogin.status(), state: await buildState() }
  }

  async function cancelWebLogin() {
    const view = webLogin.cancel()
    return { ok: true, message: '已取消网页端登录。', webLogin: view, state: await buildState() }
  }

  return {
    buildState,
    state: getState,
    'account/import-local': importLocal,
    'account/web-login/start': startWebLogin,
    'account/web-login/status': webLoginStatus,
    'account/web-login/cancel': cancelWebLogin,
    'account/clear': clearAccount,
    'connection/test': testConnection,
    'catalog/refresh': refreshCatalog,
    config: updateConfig,
    'checkin/run': runCheckin,
    logger,
    dispose: () => webLogin.dispose(),
  }
}

/**
 * 把路由处理函数挂到 DSH webServer 上。返回一个 disposer。
 * @param {any} webCtx 具有 webServer 服务的 Cordis 上下文（ctx.inject(['webServer'], ...) 的回调参数）
 * @param {object} deps createHandlers 所需的依赖
 */
export function registerRoutes(webCtx, deps) {
  const handlers = createHandlers(deps)
  const routes = [
    ['GET', '/state', () => handlers.state()],
    ['POST', '/account/import-local', () => handlers['account/import-local']()],
    ['POST', '/account/web-login/start', () => handlers['account/web-login/start']()],
    ['GET', '/account/web-login/status', () => handlers['account/web-login/status']()],
    ['POST', '/account/web-login/cancel', () => handlers['account/web-login/cancel']()],
    ['POST', '/account/clear', () => handlers['account/clear']()],
    ['POST', '/connection/test', body => handlers['connection/test'](body)],
    ['POST', '/catalog/refresh', () => handlers['catalog/refresh']()],
    ['POST', '/config', body => handlers.config(body)],
    ['POST', '/checkin/run', () => handlers['checkin/run']()],
  ]
  const disposers = []
  for (const [method, path, run] of routes) {
    const dispose = webCtx.webServer.register({
      kind: 'exact',
      path: `${ROUTE_PREFIX}${path}`,
      handler: async (req, res) => {
        if (req.method !== method) {
          sendJson(res, 405, { ok: false, error: { code: 'METHOD_NOT_ALLOWED', message: `该接口只接受 ${method} 请求。` } })
          return
        }
        if (!isTrustedOrigin(req)) {
          sendJson(res, 403, { ok: false, error: { code: 'ORIGIN_NOT_ALLOWED', message: '请求来源不受信任。' } })
          return
        }
        try {
          const body = method === 'POST' ? await readJsonBody(req) : undefined
          const payload = await run(body)
          sendJson(res, 200, payload)
        } catch (error) {
          const { status, error: errorBody } = describeError(error)
          if (status >= 500 && deps.logger && typeof deps.logger.warn === 'function') {
            try { deps.logger.warn('raccoon: %s %s 失败：%s', method, path, errorBody.code) } catch { /* ignore */ }
          }
          try {
            sendJson(res, status, { ok: false, error: errorBody })
          } catch { /* 连接可能已断开 */ }
        }
      },
    })
    if (typeof dispose === 'function') disposers.push(dispose)
  }
  return () => {
    try { handlers.dispose() } catch { /* ignore */ }
    for (const dispose of disposers.splice(0)) {
      try { dispose() } catch { /* ignore */ }
    }
  }
}
