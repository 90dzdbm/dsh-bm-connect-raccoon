/**
 * 小浣熊模型目录：从上游实时拉取，规范化，缓存，并在网络失败时回退到旧快照或内置目录。
 */
import { CATALOG_TTL_MS } from './constants.js'
import { UpstreamError, fetchCatalogJson } from './upstream.js'

/** 内置兜底目录（仅 visible=true 的 9 个模型；来自 2026-12-19 的桌面端模型目录）。 */
export const FALLBACK_MODELS = Object.freeze([
  Object.freeze({ id: 'sn-sensenova-6-9-flash', name: 'SenseNova-6.9-Flash', visible: true, contextWindow: 1000000, maxTokens: 100000, tags: Object.freeze(['fast', 'vision', 'limited_free']) }),
  Object.freeze({ id: 'sn-sensenova-6-8-flash-lite', name: 'SenseNova-6.8-Flash-Lite', visible: true, contextWindow: 262144, maxTokens: 65536, tags: Object.freeze(['vision', 'fast', 'lite', 'limited_free']) }),
  Object.freeze({ id: 'sn-qwen4-max', name: 'Qwen4-Max', visible: true, contextWindow: 1000000, maxTokens: 100000, tags: Object.freeze(['vision']) }),
  Object.freeze({ id: 'sn-minimax-m4', name: 'MiniMax-M4', visible: true, contextWindow: 1000000, maxTokens: 262144, tags: Object.freeze(['vision']) }),
  Object.freeze({ id: 'sn-glm-5-4', name: 'GLM-5.4', visible: true, contextWindow: 1000000, maxTokens: 100000, tags: Object.freeze(['vision']) }),
  Object.freeze({ id: 'sn-kimi-k3-1-pro', name: 'Kimi-K3.1-Pro', visible: true, contextWindow: 1000000, maxTokens: 100000, tags: Object.freeze(['vision']) }),
  Object.freeze({ id: 'sn-glm-5-3-flash', name: 'GLM-5.3-Flash', visible: true, contextWindow: 1000000, maxTokens: 100000, tags: Object.freeze(['vision']) }),
  Object.freeze({ id: 'sn-deepseek-v4-1-flash-1017', name: 'DeepSeek-V4.1-Flash-1017', visible: true, contextWindow: 1000000, maxTokens: 100000, tags: Object.freeze([]) }),
  Object.freeze({ id: 'sn-deepseek-v4-1-flash-1214', name: 'DeepSeek-V4.1-Flash-1214', visible: true, contextWindow: 1000000, maxTokens: 100000, tags: Object.freeze([]) }),
].map(model => Object.freeze({ ...model, tags: [...model.tags] })))

function clip(value, length) {
  return String(value ?? '').replace(/\s+/g, ' ').trim().slice(0, length)
}

function positiveInt(value) {
  const number = typeof value === 'number' ? value : typeof value === 'string' && value.trim() !== '' ? Number(value) : NaN
  return Number.isSafeInteger(number) && number > 0 ? number : undefined
}

/**
 * 把上游 model_catalog JSON 规范化为内部目录。结构不符合预期时抛出 UpstreamError。
 * @returns {{models: Array<object>, defaultModel: string | null}}
 */
export function parseCatalog(json) {
  const data = json && typeof json === 'object' ? json.data : null
  const categories = data && Array.isArray(data.categories) ? data.categories : null
  if (!categories) {
    throw new UpstreamError('小浣熊模型目录格式无法识别（缺少 data.categories）。', { code: 'MALFORMED_RESPONSE' })
  }
  const chat = categories.find(category => category && category.type === 'chat')
    || categories.find(category => category && Array.isArray(category.models))
    || categories[0]
  if (!chat || !Array.isArray(chat.models)) {
    throw new UpstreamError('小浣熊模型目录中没有对话模型分类。', { code: 'MALFORMED_RESPONSE' })
  }
  const models = []
  const seen = new Set()
  for (const raw of chat.models) {
    if (!raw || typeof raw !== 'object') continue
    const idCandidate = typeof raw.model_name === 'string' && raw.model_name.trim()
      ? raw.model_name
      : raw.name
    if (typeof idCandidate !== 'string') continue
    const id = idCandidate.trim()
    if (!id || seen.has(id)) continue
    seen.add(id)
    const shortName = clip(typeof raw.description === 'string' && raw.description.trim() ? raw.description : id, 120) || id
    const params = raw.params && typeof raw.params === 'object' ? raw.params : {}
    const model = {
      id,
      name: shortName,
      visible: raw.visible !== false,
      contextWindow: positiveInt(params.context_window),
      maxTokens: positiveInt(params.max_tokens),
      tags: Array.isArray(raw.tags) ? raw.tags.filter(tag => typeof tag === 'string').slice(0, 12) : [],
      reasoning: !!(raw.thinking && raw.thinking.supported === true),
    }
    models.push(model)
  }
  if (models.length === 0) {
    throw new UpstreamError('小浣熊模型目录中没有可用模型。', { code: 'CATALOG_EMPTY' })
  }
  let defaultModel = null
  if (typeof chat.default_model === 'string' && models.some(model => model.id === chat.default_model)) {
    defaultModel = chat.default_model
  } else if (chat.default_models && typeof chat.default_models.chat === 'string'
    && models.some(model => model.id === chat.default_models.chat)) {
    defaultModel = chat.default_models.chat
  }
  return { models, defaultModel }
}

function errorInfo(error) {
  return {
    code: error && typeof error.code === 'string' ? error.code : 'CATALOG_FAILED',
    message: error && typeof error.message === 'string' ? error.message : String(error),
  }
}

function signature(models) {
  return models.filter(model => model.visible !== false).map(model => `${model.id}:${model.name}`).join('|')
}

function fallbackSnapshot(error) {
  return {
    models: FALLBACK_MODELS.map(model => ({ ...model, tags: [...model.tags] })),
    defaultModel: null,
    source: 'fallback',
    fetchedAt: null,
    lastError: error ? errorInfo(error) : null,
  }
}

export class CatalogService {
  #tokens
  #fetchJson
  #now
  #ttlMs
  #extraHeaders
  #snapshot = null
  #inflight = null
  #onChange

  constructor({ tokens, fetchJson = fetchCatalogJson, now = Date.now, ttlMs = CATALOG_TTL_MS, extraHeaders = {}, onChange = null }) {
    this.#tokens = tokens
    this.#fetchJson = fetchJson
    this.#now = now
    this.#ttlMs = ttlMs
    this.#extraHeaders = extraHeaders
    this.#onChange = typeof onChange === 'function' ? onChange : null
  }

  #notifyIfChanged(previous, next) {
    if (!this.#onChange) return
    if (!previous || signature(previous.models) !== signature(next.models)) {
      try { this.#onChange() } catch { /* 事件回调失败不影响目录刷新 */ }
    }
  }

  #commit(parsed, previous = this.#snapshot) {
    const next = {
      models: parsed.models,
      defaultModel: parsed.defaultModel ?? null,
      source: 'live',
      fetchedAt: this.#now(),
      lastError: null,
    }
    this.#snapshot = next
    this.#notifyIfChanged(previous, next)
    return next
  }

  /** 重新拉取上游目录；失败时抛错并保留旧快照。并发调用共享同一个请求。 */
  async refresh({ force = false } = {}) {
    if (!force && this.#snapshot && this.#now() - this.#snapshot.fetchedAt < this.#ttlMs) {
      return this.#snapshot
    }
    if (this.#inflight) return this.#inflight
    this.#inflight = (async () => {
      try {
        const auth = await this.#tokens.resolve()
        if (!auth) {
          throw new UpstreamError('尚未配置小浣熊账号。请打开 设置 → 反代商汤，导入本机登录态或通过网页端登录。', { code: 'AUTH_MISSING' })
        }
        let json
        try {
          json = await this.#fetchJson(auth.token, { extraHeaders: this.#extraHeaders })
        } catch (error) {
          // 网页登录凭据支持 refresh_token：上游提前判定 access_token 失效时，续期后只重试一次。
          if (error && error.code === 'AUTH' && typeof this.#tokens.refreshAfterAuthFailure === 'function') {
            const fresh = await this.#tokens.refreshAfterAuthFailure(auth.token)
            if (!fresh || !fresh.token) throw error
            json = await this.#fetchJson(fresh.token, { extraHeaders: this.#extraHeaders })
          } else {
            throw error
          }
        }
        const parsed = parseCatalog(json)
        return this.#commit(parsed)
      } finally {
        this.#inflight = null
      }
    })()
    return this.#inflight
  }

  /** 用刚通过验证的目录直接更新快照（保存新账号后调用，避免重复拉取）。 */
  acceptValidated(json) {
    const parsed = parseCatalog(json)
    return this.#commit(parsed)
  }

  /** 清除缓存（退出/更换凭据时调用）。 */
  reset() {
    this.#snapshot = null
  }

  /**
   * 给适配器与设置页用的快照。任何网络/鉴权失败都不会让这里抛错：
   * 有旧快照用旧快照，没有则用内置兜底目录，并在 lastError 里报告原因。
   */
  async getSnapshot() {
    if (this.#snapshot && this.#now() - this.#snapshot.fetchedAt < this.#ttlMs) return this.#snapshot
    try {
      return await this.refresh()
    } catch (error) {
      if (this.#snapshot) return { ...this.#snapshot, lastError: errorInfo(error) }
      return fallbackSnapshot(error)
    }
  }

  /** 给设置页的简洁视图：当前快照 + 是否有旧错误。 */
  async describe() {
    const snapshot = await this.getSnapshot()
    return {
      source: snapshot.source,
      fetchedAt: snapshot.fetchedAt ? new Date(snapshot.fetchedAt).toISOString() : null,
      defaultModel: snapshot.defaultModel ?? null,
      models: snapshot.models.map(model => ({
        id: model.id,
        name: model.name,
        visible: model.visible !== false,
        contextWindow: model.contextWindow ?? null,
        maxTokens: model.maxTokens ?? null,
        reasoning: model.reasoning === true,
        tags: Array.isArray(model.tags) ? model.tags : [],
      })),
      lastError: snapshot.lastError || null,
    }
  }
}
