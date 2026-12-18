/**
 * dsh-bm-connect-raccoon — DeepSeek Harness 宿主入口。
 *
 * 职责：
 *   1. 注册 `raccoon-office` LLM 适配器（商汤小浣熊 / 小浣熊桌面端模型）；
 *   2. 挂载设置页「反代商汤」使用的同源 HTTP 接口；
 *   3. DSH 启动（插件加载）后按设置自动签到一次（settings.json 的 autoCheckin 开关）；
 *   4. 通过 DSH `agentDefaultModel` 服务把用户选择的模型设为默认模型。
 *
 * 依赖的宿主模块（LlmAdapter / LlmError / attributionHeaders）在运行时按
 * DSH_INSTALL_DIR 动态解析，找不到时退回等价的最小实现，保证插件在纯 Node
 * 测试与未打包的 DSH 安装下也能加载。
 */
import path from 'node:path'
import fs from 'node:fs'
import { pathToFileURL } from 'node:url'
import { createRequire } from 'node:module'
import { PLUGIN_ID, PROVIDER_ID, PROVIDER_NAME } from './constants.js'
import { TokenStore } from './token-store.js'
import { CatalogService } from './catalog.js'
import { CheckinService, defaultStateDir } from './checkin.js'
import { SettingsStore, DEFAULT_SETTINGS } from './settings.js'
import { createRaccoonAdapter } from './adapter.js'
import { registerRoutes } from './routes.js'
import { openChatStream, parseSseData } from './upstream.js'

export const name = PLUGIN_ID
/** 宿主 LLM 服务由 Cordis 注入；webServer / credentials / agentDefaultModel 按需探测。 */
export const inject = ['llm']

/** 最小可用的 LlmAdapter 底座：仅当无法加载宿主实现时兜底。 */
class FallbackLlmAdapter {
  providerInfo(provider) { return { id: provider, name: provider } }
  listModels() { return Promise.resolve([]) }
  resolveModel(provider, model) { return Promise.resolve({ provider, id: model, name: model }) }
  async prepareCall(provider, model, signal) {
    return { model: await this.resolveModel(provider, model, signal), stream: options => this.stream(options) }
  }
  stream() { throw new Error('stream() must be implemented by the adapter') }
}

class FallbackLlmError extends Error {
  constructor(message, code, options = {}) {
    super(message, options)
    this.name = 'LlmError'
    this.code = code
  }
}

/**
 * 列出候选的宿主 `dsh-llm` 入口（按优先级）。
 *
 * 宿主服务进程里 `DSH_INSTALL_DIR` 不一定存在（例如桌面版把宿主代码放在
 * `resources/app.asar/dsh`），因此另外从命令行参数、Electron 的
 * `resourcesPath` 与可执行文件位置推导安装目录。这些来源都是只读探测，
 * 不依赖任何第三方包，便于插件复制到其他电脑后直接使用。
 */
export function hostLlmCandidates(env = process.env, runtime = process) {
  const candidates = []
  const seen = new Set()
  const addEntry = (entry) => {
    if (typeof entry !== 'string' || entry.length === 0) return
    const normalized = path.normalize(entry)
    if (seen.has(normalized)) return
    // `.asar` 虚拟文件系统里的路径在 Electron 中可由 existsSync 探测；普通
    // Node 下探测不到但 import 会失败并回退，因此这里只做轻量去重。
    if (!fs.existsSync(normalized) && !normalized.includes('.asar')) return
    seen.add(normalized)
    candidates.push(pathToFileURL(normalized).href)
  }
  // scopeDir 指向 `.../@deepseek-ai`（dsh-llm 所在的目录）。
  const addScope = (scopeDir) => addEntry(path.join(scopeDir, 'dsh-llm', 'lib', 'index.js'))

  const installDir = typeof env.DSH_INSTALL_DIR === 'string' && env.DSH_INSTALL_DIR.trim()
    ? env.DSH_INSTALL_DIR.trim()
    : null
  if (installDir) addScope(path.resolve(installDir, '..'))

  const argv = Array.isArray(runtime && runtime.argv) ? runtime.argv : []
  for (const raw of argv) {
    if (typeof raw !== 'string' || raw.length === 0) continue
    const arg = raw.replaceAll('\\', '/')
    const marker = '/@deepseek-ai/'
    const at = arg.lastIndexOf(marker)
    if (at !== -1) {
      addScope(path.normalize(arg.slice(0, at + marker.length - 1)))
      continue
    }
    const asarAt = arg.indexOf('app.asar')
    if (asarAt !== -1) {
      const appRoot = arg.slice(0, asarAt + 'app.asar'.length)
      addScope(path.join(appRoot, 'dsh', 'node_modules', '@deepseek-ai'))
    }
  }

  const resourcesPath = runtime && typeof runtime.resourcesPath === 'string' ? runtime.resourcesPath : null
  if (resourcesPath) {
    addScope(path.join(resourcesPath, 'app.asar', 'dsh', 'node_modules', '@deepseek-ai'))
    addScope(path.join(resourcesPath, 'app', 'dsh', 'node_modules', '@deepseek-ai'))
  }
  if (runtime && typeof runtime.execPath === 'string' && runtime.execPath.length > 0) {
    const exeDir = path.dirname(runtime.execPath)
    addScope(path.join(exeDir, 'resources', 'app.asar', 'dsh', 'node_modules', '@deepseek-ai'))
    addScope(path.join(exeDir, 'resources', 'app', 'dsh', 'node_modules', '@deepseek-ai'))
  }

  candidates.push('@deepseek-ai/dsh-llm')
  try {
    const requireFromHere = createRequire(import.meta.url)
    const resolved = requireFromHere.resolve('@deepseek-ai/dsh-llm')
    if (resolved) candidates.push(pathToFileURL(resolved).href)
  } catch { /* 未解析到同版本宿主包时忽略 */ }
  return [...new Set(candidates)]
}

/** 动态加载宿主的 dsh-llm 模块。返回 { LlmAdapter, LlmError, attributionHeaders, source }。 */
export async function loadHostLlm({ env = process.env, logger = null, runtime = process } = {}) {
  let attempts = 0
  let firstError = null
  for (const specifier of hostLlmCandidates(env, runtime)) {
    attempts += 1
    try {
      const mod = await import(specifier)
      if (mod && typeof mod.LlmAdapter === 'function' && typeof mod.LlmError === 'function') {
        return {
          LlmAdapter: mod.LlmAdapter,
          LlmError: mod.LlmError,
          attributionHeaders: typeof mod.attributionHeaders === 'function' ? mod.attributionHeaders : () => ({}),
          source: specifier,
        }
      }
    } catch (error) {
      if (firstError === null) firstError = error
      /* 尝试下一个候选 */
    }
  }
  if (logger && typeof logger.warn === 'function') {
    const detail = firstError && firstError.message ? `（${firstError.message}）` : ''
    logger.warn('raccoon: 无法加载宿主的 @deepseek-ai/dsh-llm（已尝试 %d 个候选%s），使用内置的最小适配器底座。', attempts, detail)
  }
  return { LlmAdapter: FallbackLlmAdapter, LlmError: FallbackLlmError, attributionHeaders: () => ({}), source: 'fallback' }
}

function currentDefaultService(ctx) {
  try {
    return typeof ctx.get === 'function' ? ctx.get('agentDefaultModel') : undefined
  } catch {
    return undefined
  }
}

/**
 * Cordis 插件入口。导出 `inject = ['llm']` 后宿主会在 llm 服务就绪后调用本函数。
 * @param {any} ctx Cordis 插件上下文
 */
export function apply(ctx) {
  const logger = ctx.logger || { warn() {}, info() {} }
  const env = process.env
  const stateDir = defaultStateDir(env)
  let stopped = false
  const sharedHeaders = {}

  const tokens = new TokenStore(ctx, { env })
  let currentConfig = { ...DEFAULT_SETTINGS }
  const settings = new SettingsStore({ stateDir })

  let catalog = null
  let checkin = null
  catalog = new CatalogService({ tokens, extraHeaders: sharedHeaders })
  checkin = new CheckinService({
    tokens,
    getConfig: () => currentConfig,
    extraHeaders: sharedHeaders,
    stateDir,
  })

  const getDefault = (asService = false) => {
    const service = currentDefaultService(ctx)
    if (asService) return service
    try {
      return service && typeof service.currentSelection === 'function' ? service.currentSelection() : null
    } catch {
      return null
    }
  }

  const catalogListeners = new Set()
  const notifyCatalogChange = () => {
    try {
      if (typeof ctx.emit === 'function') ctx.emit('llm/models-updated', PROVIDER_ID)
    } catch { /* 事件无人监听时忽略 */ }
    for (const listener of catalogListeners) {
      try { listener() } catch { /* ignore */ }
    }
  }

  // 设置文件异步加载（不能阻塞 apply）；加载后执行一次“DSH 启动时自动签到”。
  const startStartupCheckin = () => {
    if (stopped) return
    Promise.resolve(checkin.start()).then((outcome) => {
      if (!outcome || !outcome.ran) return
      if (outcome.error) logger.warn('raccoon: 启动自动签到失败：%s', outcome.error)
      else logger.info('raccoon: 启动自动签到已执行：%s', (outcome.result && outcome.result.message) || '已完成')
    }).catch((error) => {
      logger.warn('raccoon: 启动自动签到异常：%s', error && error.message ? error.message : String(error))
    })
  }
  settings.onChange((next) => { currentConfig = { ...next } })
  settings.snapshot().then((cfg) => {
    currentConfig = { ...cfg }
    startStartupCheckin()
  }).catch((error) => {
    logger.warn('raccoon: 读取设置失败，使用默认设置：%s', error && error.message ? error.message : String(error))
    startStartupCheckin()
  })

  // 宿主 webServer 就绪后挂载设置页接口；webServer 不可用时设置页按钮会给出说明。
  if (typeof ctx.inject === 'function') {
    try {
      ctx.inject(['webServer'], (webCtx) => {
        webCtx.effect(() => {
          const disposeRoutes = registerRoutes(webCtx, {
            tokens,
            catalog,
            checkin,
            settings,
            getDefaultSelection: getDefault,
            logger,
            extraHeaders: sharedHeaders,
            notifyCatalogChange,
          })
          return () => { try { disposeRoutes() } catch { /* ignore */ } }
        })
      })
    } catch (error) {
      logger.warn('raccoon: 无法挂载设置页接口：%s', error && error.message ? error.message : String(error))
    }
  }

  // 注册 LLM 适配器（宿主 dsh-llm 模块动态加载）。
  loadHostLlm({ env, logger }).then((sdk) => {
    if (stopped) return
    try {
      Object.assign(sharedHeaders, sdk.attributionHeaders() || {})
    } catch { /* ignore */ }
    const adapter = createRaccoonAdapter({
      LlmAdapter: sdk.LlmAdapter,
      LlmError: sdk.LlmError,
      tokens,
      catalog,
      openChatStream,
      parseSseData,
      extraHeaders: sharedHeaders,
    })
    const register = () => {
      try {
        ctx.effect(() => {
          const handle = ctx.llm.registerAdapter([PROVIDER_ID], adapter)
          return () => { try { handle() } catch { /* ignore */ } }
        })
        logger.info('raccoon: 已注册 LLM 适配器 %s（%s），宿主模块来源：%s', PROVIDER_ID, PROVIDER_NAME, sdk.source)
      } catch (error) {
        logger.warn('raccoon: 注册 LLM 适配器失败：%s', error && error.message ? error.message : String(error))
      }
    }
    if (typeof ctx.inject === 'function') ctx.inject(['llm'], register)
    else register()
  }).catch((error) => {
    logger.warn('raccoon: 初始化 LLM 适配器失败：%s', error && error.message ? error.message : String(error))
  })

  ctx.effect(() => () => {
    stopped = true
    try { checkin.stop() } catch { /* ignore */ }
    catalogListeners.clear()
  })
}
