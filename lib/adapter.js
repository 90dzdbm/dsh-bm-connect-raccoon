/**
 * DSH LLM 适配器：把 DSH 的消息 / 流块协议翻译成小浣熊的 OpenAI 兼容接口。
 * 通过工厂注入 LlmAdapter / LlmError（来自宿主），所以本文件可以在纯 Node 下测试。
 */
import { randomUUID } from 'node:crypto'
import { PROVIDER_ID, PROVIDER_NAME } from './constants.js'
import { fetchCatalogJson } from './upstream.js'

const DEFAULT_TOOL_PARAMETERS = Object.freeze({ type: 'object', properties: {} })

function clipText(value, max = 200) {
  return String(value ?? '').replace(/\s+/g, ' ').trim().slice(0, max)
}

/** 把 DSH 的内容块数组拼成纯文本（忽略推理块、工具调用块等）。 */
export function textOf(content, separator = '\n') {
  if (typeof content === 'string') return content
  if (!Array.isArray(content)) return ''
  const parts = []
  for (const block of content) {
    if (block && block.type === 'text' && typeof block.text === 'string') parts.push(block.text)
  }
  return parts.join(separator)
}

function hasNonText(blocks) {
  return (blocks || []).some((block) => block && (block.type === 'image' || block.type === 'file'))
}

/**
 * 把 DSH 的 RequestMessage[] 映射为上游 chat/completions 的 messages。
 * 规则：system/developer 的文本合并进前导 system 消息；assistant 的 tool-call 块转为
 * OpenAI tool_calls；tool 结果转为 role:"tool"；图片/附件暂不支持，明确报错。
 */
export function serializeMessages(options, LlmError) {
  const out = []
  const pushSystem = (text) => {
    const value = String(text ?? '').trim()
    if (!value) return
    const last = out[out.length - 1]
    if (last && last.role === 'system') last.content = `${last.content}\n\n${value}`
    else out.push({ role: 'system', content: value })
  }

  if (typeof options.system === 'string' && options.system.trim()) pushSystem(options.system)

  for (const message of options.messages || []) {
    if (!message || typeof message !== 'object') continue
    const content = Array.isArray(message.content) ? message.content : (typeof message.content === 'string' ? [{ type: 'text', text: message.content }] : [])
    switch (message.role) {
      case 'system':
        pushSystem(textOf(content, '\n\n'))
        break
      case 'developer':
        // developer 消息在 DSH 中用于工具增删（tool-addition / tool-removal）；其文本按系统提示送入。
        pushSystem(textOf(content, '\n\n'))
        break
      case 'user': {
        if (hasNonText(content)) {
          throw new LlmError('当前小浣熊反代仅支持文本对话，无法发送图片或附件。', 'UNSUPPORTED_CONTENT')
        }
        const text = textOf(content, '\n')
        if (text.trim()) out.push({ role: 'user', content: text })
        break
      }
      case 'assistant': {
        const text = textOf(content, '\n')
        const toolCalls = []
        for (const block of content) {
          if (!block || block.type !== 'tool-call') continue
          if (typeof block.name !== 'string' || !block.name) continue
          let args = block.arguments
          if (typeof args !== 'string') {
            try { args = JSON.stringify(args ?? {}) } catch { args = '{}' }
          }
          const entry = { id: typeof block.id === 'string' && block.id ? block.id : `call_${randomUUID()}`, type: 'function', function: { name: block.name, arguments: args } }
          toolCalls.push(entry)
        }
        if (toolCalls.length > 0) out.push({ role: 'assistant', content: text || null, tool_calls: toolCalls })
        else if (text.trim()) out.push({ role: 'assistant', content: text })
        break
      }
      case 'tool': {
        if (hasNonText(content)) {
          throw new LlmError('当前小浣熊反代仅支持文本工具结果，无法发送图片或附件。', 'UNSUPPORTED_CONTENT')
        }
        if (typeof message.toolCallId !== 'string' || !message.toolCallId) {
          throw new LlmError('工具结果消息缺少 toolCallId。', 'INVALID_REQUEST')
        }
        out.push({ role: 'tool', tool_call_id: message.toolCallId, content: textOf(content, '\n') })
        break
      }
      default:
        break
    }
  }
  return out
}

/** 构造上游请求体（不含鉴权头）。 */
export function buildUpstreamRequest(options, LlmError) {
  if (!options || typeof options !== 'object') throw new LlmError('无效的模型请求。', 'INVALID_REQUEST')
  if (typeof options.model !== 'string' || !options.model.trim()) throw new LlmError('缺少模型 ID。', 'INVALID_REQUEST')
  if (options.provider !== PROVIDER_ID) throw new LlmError(`未知的模型提供方：${String(options.provider ?? '')}`, 'NO_ADAPTER')
  const messages = serializeMessages(options, LlmError)
  if (messages.length === 0) throw new LlmError('没有可发送给模型的消息内容。', 'INVALID_REQUEST')
  if (!messages.some((m) => m.role !== 'system')) throw new LlmError('没有可发送给模型的用户或助手消息。', 'INVALID_REQUEST')

  const body = { model: options.model, stream: true, messages }
  if (Number.isFinite(options.maxTokens) && options.maxTokens > 0) body.max_tokens = Math.floor(options.maxTokens)
  if (Number.isFinite(options.temperature)) body.temperature = options.temperature
  if (Array.isArray(options.stop) && options.stop.length > 0) body.stop = options.stop.filter((s) => typeof s === 'string' && s.length > 0)
  if (Array.isArray(options.tools) && options.tools.length > 0) {
    const tools = []
    for (const tool of options.tools) {
      if (!tool || typeof tool.name !== 'string' || !tool.name) continue
      tools.push({
        type: 'function',
        function: {
          name: tool.name,
          description: typeof tool.description === 'string' ? tool.description : '',
          parameters: tool.parameters && typeof tool.parameters === 'object' ? tool.parameters : DEFAULT_TOOL_PARAMETERS,
        },
      })
    }
    if (tools.length > 0) body.tools = tools
  }
  return body
}

function num(value) {
  return typeof value === 'number' && Number.isFinite(value) ? value : undefined
}

/** 把上游 usage 转为 DSH TokenUsage；没有有效数字时返回 null。 */
export function toTokenUsage(raw) {
  if (!raw || typeof raw !== 'object') return null
  const inputTokens = num(raw.prompt_tokens)
  const outputTokens = num(raw.completion_tokens)
  if (inputTokens === undefined && outputTokens === undefined) return null
  const promptDetails = raw.prompt_tokens_details
  const cached = promptDetails && num(promptDetails.cached_tokens)
  const prompt = Math.max(0, Math.floor(inputTokens ?? 0))
  const cacheRead = cached !== undefined ? Math.min(prompt, Math.max(0, Math.floor(cached))) : undefined
  // DSH's TokenUsage counts are disjoint: inputTokens excludes cache hits.
  const usage = {
    inputTokens: cacheRead !== undefined ? prompt - cacheRead : prompt,
    outputTokens: Math.max(0, Math.floor(outputTokens ?? 0)),
  }
  if (cacheRead !== undefined) usage.cacheReadTokens = cacheRead
  const total = num(raw.total_tokens)
  if (total !== undefined) usage.totalTokens = Math.max(0, Math.floor(total))
  else usage.totalTokens = usage.inputTokens + (usage.cacheReadTokens ?? 0) + usage.outputTokens
  const completionDetails = raw.completion_tokens_details
  const reasoning = completionDetails && num(completionDetails.reasoning_tokens)
  if (reasoning !== undefined) usage.reasoningTokens = Math.max(0, Math.floor(reasoning))
  return usage
}

function mapFinishReason(finishReason) {
  const value = String(finishReason ?? '').toLowerCase()
  if (value === 'length' || value === 'max_tokens' || value === 'max-tokens') return { kind: 'max-tokens' }
  return { kind: 'stop' }
}

/**
 * 把上游 OpenAI SSE data 字符串序列翻译为 DSH StreamChunk 序列。
 * @param {AsyncIterable<string>} events
 * @param {{LlmError: new (message: string, code: string, options?: object) => Error, newCallId?: () => string}} helpers
 */
export async function* translateOpenAIStream(events, { LlmError, newCallId = () => `call_${randomUUID().replace(/-/g, '')}` }) {
  let nextIndex = 0
  let open = null // 当前打开的文本/推理块 {kind,index,text}
  const toolBlocks = new Map() // 上游 tool_calls[].index → {index,id,name,args}
  let finishReasonRaw = null
  let usageRaw = null
  let sawDone = false
  let anyBlock = false

  const closeOpen = function* () {
    if (!open) return
    const block = open.kind === 'text' ? { type: 'text', text: open.text } : { type: 'reasoning', text: open.text }
    yield { type: 'block-end', index: open.index, block }
    open = null
  }

  const ensureBlock = function* (kind) {
    if (open && open.kind === kind) return
    yield* closeOpen()
    open = { kind, index: nextIndex++, text: '' }
    yield { type: 'block-start', index: open.index, blockType: kind === 'text' ? 'text' : 'reasoning' }
  }

  for await (const data of events) {
    const raw = String(data ?? '').trim()
    if (!raw) continue
    if (raw === '[DONE]') { sawDone = true; break }
    let json
    try {
      json = JSON.parse(raw)
    } catch {
      throw new LlmError('小浣熊返回了无法解析的事件数据。', 'MALFORMED_RESPONSE')
    }
    if (!json || typeof json !== 'object') continue

    if (json.error) {
      const errorText = typeof json.error === 'string' ? json.error : (json.error.message || json.error.code || '未知错误')
      const detail = clipText(errorText, 240)
      const authLike = /(unauthori[sz]ed|token|login|expired|未登录|登录失效|过期)/i.test(detail)
      throw new LlmError(`小浣熊对话请求失败：${detail}`, authLike ? 'AUTH' : 'SERVER')
    }
    if (json.code !== undefined && json.code !== 0 && json.code !== '0' && (json.message || json.msg)) {
      throw new LlmError(`小浣熊对话请求失败：${clipText(json.message || json.msg, 240)}`, 'SERVER')
    }
    if (json.usage && typeof json.usage === 'object') usageRaw = json.usage

    const choices = Array.isArray(json.choices) ? json.choices : []
    const choice = choices.find((c) => c && (c.index === 0 || c.index === undefined)) || choices[0]
    if (!choice || typeof choice !== 'object') continue
    const delta = (choice.delta && typeof choice.delta === 'object') ? choice.delta : (choice.message && typeof choice.message === 'object' ? choice.message : {})

    if (typeof delta.reasoning_content === 'string' && delta.reasoning_content.length > 0) {
      yield* ensureBlock('reasoning')
      open.text += delta.reasoning_content
      anyBlock = true
      yield { type: 'reasoning-delta', index: open.index, text: delta.reasoning_content }
    }

    if (typeof delta.content === 'string' && delta.content.length > 0) {
      yield* ensureBlock('text')
      open.text += delta.content
      anyBlock = true
      yield { type: 'text-delta', index: open.index, text: delta.content }
    }

    if (Array.isArray(delta.tool_calls) && delta.tool_calls.length > 0) {
      yield* closeOpen()
      for (const call of delta.tool_calls) {
        if (!call || typeof call !== 'object') continue
        const key = Number.isInteger(call.index) ? call.index : 0
        const fn = call.function && typeof call.function === 'object' ? call.function : {}
        const namePiece = typeof fn.name === 'string' ? fn.name : ''
        const argsPiece = typeof fn.arguments === 'string' ? fn.arguments : ''
        let state = toolBlocks.get(key)
        if (!state) {
          const id = typeof call.id === 'string' && call.id ? call.id : newCallId()
          state = { index: nextIndex++, id, name: '', args: '' }
          toolBlocks.set(key, state)
          anyBlock = true
          yield { type: 'block-start', index: state.index, blockType: 'tool-call' }
        } else if (typeof call.id === 'string' && call.id) {
          state.id = call.id
        }
        if (namePiece) state.name += namePiece
        state.args += argsPiece
        yield {
          type: 'tool-call-delta',
          index: state.index,
          id: state.id,
          ...(state.name ? { name: state.name } : {}),
          argumentsDelta: argsPiece,
        }
      }
    }

    if (choice.finish_reason !== undefined && choice.finish_reason !== null) finishReasonRaw = choice.finish_reason
  }

  yield* closeOpen()

  const truncated = mapFinishReason(finishReasonRaw).kind === 'max-tokens'
  const toolOrder = [...toolBlocks.values()].sort((a, b) => a.index - b.index)
  for (const state of toolOrder) {
    if (!state.name) throw new LlmError('小浣熊返回了缺少名称的工具调用。', 'INVALID_RESPONSE')
    let args = state.args
    if (!truncated) {
      if (!args.trim()) args = '{}'
      let parsed
      try {
        parsed = JSON.parse(args)
      } catch {
        throw new LlmError(`小浣熊返回的工具调用参数不是合法 JSON：${clipText(args, 120)}`, 'INVALID_TOOL_ARGUMENTS')
      }
      if (parsed === null || typeof parsed !== 'object' || Array.isArray(parsed)) {
        throw new LlmError('小浣熊返回的工具调用参数不是 JSON 对象。', 'INVALID_TOOL_ARGUMENTS')
      }
      args = JSON.stringify(parsed)
    }
    yield { type: 'block-end', index: state.index, block: { type: 'tool-call', id: state.id, name: state.name, arguments: args } }
  }

  if (!anyBlock) {
    if (sawDone || finishReasonRaw !== null) throw new LlmError('小浣熊返回了空响应，请重试或更换模型。', 'EMPTY_RESPONSE')
    throw new LlmError('小浣熊事件流提前结束，没有收到任何内容。', 'STREAM_CLOSED')
  }
  if (!sawDone && finishReasonRaw === null) {
    throw new LlmError('小浣熊事件流提前结束，回复可能不完整。', 'STREAM_CLOSED')
  }

  if (usageRaw) {
    const usage = toTokenUsage(usageRaw)
    if (usage) yield { type: 'usage', usage }
  }

  // FinishReason is an object ({ kind }), not a bare string.
  const reason = { kind: truncated ? 'max-tokens' : (toolOrder.length > 0 ? 'tool-calls' : 'stop') }
  yield { type: 'finish', reason }
}

function toLlmError(error, LlmError) {
  if (error instanceof LlmError) return error
  const code = error && error.code
  const message = error && error.message ? error.message : String(error)
  switch (code) {
    case 'AUTH': return new LlmError(message, 'AUTH', { cause: error })
    case 'RATE_LIMIT': return new LlmError(message, 'RATE_LIMIT', { cause: error })
    case 'TIMEOUT': return new LlmError(message, 'TIMEOUT', { cause: error })
    case 'ABORTED': return new LlmError(message, 'ABORTED', { cause: error })
    case 'TRANSPORT': return new LlmError(message, 'TRANSPORT', { cause: error })
    case 'MALFORMED_RESPONSE': return new LlmError(message, 'MALFORMED_RESPONSE', { cause: error })
    default: return new LlmError(message || '小浣熊请求失败。', 'SERVER', { cause: error })
  }
}

function modelDescription(model) {
  const tags = Array.isArray(model.tags) ? model.tags.filter((t) => typeof t === 'string' && t.trim()).slice(0, 4) : []
  return tags.length > 0 ? `小浣熊 · ${tags.join(' / ')}` : '商汤小浣熊'
}

/**
 * 创建 LlmAdapter 实例。
 * @param {{LlamaAdapter?: any, LlmAdapter: any, LlmError: any, tokens: any, catalog: any, openChatStream: Function, parseSseData: Function, extraHeaders?: Record<string,string> | (() => Record<string,string>), newCallId?: () => string}} deps
 */
export function createRaccoonAdapter({ LlmAdapter, LlmError, tokens, catalog, openChatStream, parseSseData, extraHeaders = {}, newCallId }) {
  return new (class RaccoonAdapter extends LlmAdapter {
    providerInfo(provider) {
      return { id: provider, name: PROVIDER_NAME }
    }

    async listModels(provider) {
      const snapshot = await catalog.getSnapshot()
      return (snapshot.models || []).filter((m) => m.visible !== false).map((m) => ({
        provider,
        id: m.id,
        name: m.name || m.id,
        ...(modelDescription(m) !== '商汤小浣熊' ? { description: modelDescription(m) } : {}),
        inputModalities: ['text'],
      }))
    }

    async resolveModel(provider, model, _signal) {
      const snapshot = await catalog.getSnapshot()
      const info = (snapshot.models || []).find((m) => m.id === model)
      const resolved = { provider, id: model, name: info && info.name ? info.name : model, inputModalities: ['text'] }
      if (info) {
        if (modelDescription(info) !== '商汤小浣熊') resolved.description = modelDescription(info)
        if (Number.isFinite(info.contextWindow) && info.contextWindow > 0) resolved.context = { contextWindow: info.contextWindow }
        if (Number.isFinite(info.maxTokens) && info.maxTokens > 0) resolved.defaultMaxTokens = info.maxTokens
      }
      return resolved
    }

    async *stream(options) {
      try {
        const body = buildUpstreamRequest(options, LlmError)
        const auth = await tokens.resolve()
        if (!auth || !auth.token) {
          throw new LlmError('尚未配置小浣熊账号。请打开 设置 → 反代商汤，导入本机登录态或通过网页端登录。', 'AUTH')
        }
        const headers = typeof extraHeaders === 'function' ? extraHeaders() : extraHeaders
        const open = (token) => openChatStream(token, body, { extraHeaders: headers, signal: options.signal })
        let response
        try {
          response = await open(auth.token)
        } catch (error) {
          // 网页登录凭据：上游在 token 到期前返回 401 时，刷新一次并重试打开流（此时尚未输出任何内容）。
          if (error && error.code === 'AUTH' && typeof tokens.refreshAfterAuthFailure === 'function') {
            const fresh = await tokens.refreshAfterAuthFailure(auth.token)
            if (!fresh || !fresh.token) throw error
            response = await open(fresh.token)
          } else {
            throw error
          }
        }
        yield* translateOpenAIStream(parseSseData(response.body), { LlmError, newCallId })
      } catch (error) {
        throw toLlmError(error, LlmError)
      }
    }
  })()
}

/**
 * 测试连接 / 验证凭据时用：用小浣熊 /model_catalog 校验给定 token。
 * @returns {Promise<{ok: true, models: number, defaultModel: string | null} | {ok: false, error: Error}>}
 */
export async function testConnectionToken(token, { fetchJson = fetchCatalogJson, extraHeaders = {}, signal, parseCatalog, catalog } = {}) {
  try {
    const raw = await fetchJson(token, { extraHeaders, signal: signal || AbortSignal.timeout(20000) })
    let parsed
    if (typeof parseCatalog === 'function') parsed = parseCatalog(raw)
    else if (catalog && typeof catalog.acceptValidated === 'function') parsed = catalog.acceptValidated(raw)
    const models = parsed ? parsed.models : (raw && Array.isArray(raw.data) ? raw.data : [])
    if (!Array.isArray(models)) throw new Error('模型目录响应格式无法识别。')
    return { ok: true, models: models.filter((m) => m && m.visible !== false).length, defaultModel: parsed && parsed.defaultModel ? parsed.defaultModel : null, parsed }
  } catch (error) {
    return { ok: false, error }
  }
}
