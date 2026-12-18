/**
 * 插件自己的设置（DSH 启动时自动签到开关、默认模型）。
 *
 * 存在 DSH 主目录下的 raccoon-office/settings.json，而不是写回小浣熊桌面端
 * 或 DSH 的 profile 配置。设置文件只包含非敏感选项，凭据始终走 DSH 凭据库。
 */
import fs from 'node:fs/promises'
import path from 'node:path'
import { defaultStateDir } from './checkin.js'

export const DEFAULT_SETTINGS = Object.freeze({
  autoCheckin: true,
  defaultModel: '',
})

export const SETTINGS_KEYS = Object.freeze(Object.keys(DEFAULT_SETTINGS))

/** 规范化任意输入，永远返回一份完整、合法的设置。 */
export function normalizeSettings(raw) {
  const source = raw && typeof raw === 'object' && !Array.isArray(raw) ? raw : {}
  return {
    autoCheckin: typeof source.autoCheckin === 'boolean' ? source.autoCheckin : DEFAULT_SETTINGS.autoCheckin,
    defaultModel: typeof source.defaultModel === 'string' ? source.defaultModel.trim().slice(0, 200) : '',
  }
}

export function settingsFilePath(stateDir = defaultStateDir()) {
  return path.join(stateDir, 'settings.json')
}

export class SettingsStore {
  #file
  #data = { ...DEFAULT_SETTINGS }
  #loaded = null
  #listeners = new Set()
  #writeChain = Promise.resolve()

  constructor({ stateDir = defaultStateDir() } = {}) {
    this.#file = settingsFilePath(stateDir)
  }

  async #ensureLoaded() {
    if (!this.#loaded) {
      this.#loaded = (async () => {
        try {
          this.#data = normalizeSettings(JSON.parse(await fs.readFile(this.#file, 'utf8')))
        } catch {
          this.#data = { ...DEFAULT_SETTINGS }
        }
      })()
    }
    await this.#loaded
  }

  async snapshot() {
    await this.#ensureLoaded()
    return { ...this.#data }
  }

  onChange(listener) {
    if (typeof listener !== 'function') return () => {}
    this.#listeners.add(listener)
    return () => this.#listeners.delete(listener)
  }

  /**
   * 合并并持久化设置。只接受已知字段；未知字段和非法值抛出 Error（带中文信息）。
   * @param {Partial<{autoCheckin: boolean, defaultModel: string}>} patch
   */
  async update(patch) {
    await this.#ensureLoaded()
    if (!patch || typeof patch !== 'object' || Array.isArray(patch)) {
      throw new Error('设置内容格式不正确。')
    }
    const next = { ...this.#data }
    let changed = false
    if ('autoCheckin' in patch) {
      if (typeof patch.autoCheckin !== 'boolean') throw new Error('自动签到开关必须是布尔值。')
      next.autoCheckin = patch.autoCheckin
    }
    if ('checkinTime' in patch) throw new Error('已改为 DSH 启动时自动签到，不再支持自定义签到时间。')
    if ('defaultModel' in patch) {
      if (typeof patch.defaultModel !== 'string') throw new Error('默认模型必须是模型 ID 字符串。')
      const model = patch.defaultModel.trim()
      if (model.length > 200) throw new Error('默认模型 ID 过长。')
      next.defaultModel = model
    }
    for (const key of Object.keys(next)) if (next[key] !== this.#data[key]) changed = true
    if (!changed) return { ...this.#data, changed: false }
    this.#data = next
    const snapshot = this.#writeChain.then(() => this.#persist(next))
    this.#writeChain = snapshot.catch(() => {})
    await snapshot
    for (const listener of [...this.#listeners]) {
      try { listener({ ...next }) } catch { /* 监听器失败不影响保存结果 */ }
    }
    return { ...next, changed: true }
  }

  async #persist(data) {
    const target = this.#file
    const temp = `${target}.${process.pid}.${Date.now()}.tmp`
    await fs.mkdir(path.dirname(target), { recursive: true })
    try {
      await fs.writeFile(temp, JSON.stringify(data, null, 2), 'utf8')
      await fs.rename(temp, target)
    } catch (error) {
      try { await fs.rm(temp, { force: true }) } catch { /* ignore */ }
      throw error
    }
  }
}
