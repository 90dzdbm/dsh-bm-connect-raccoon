// 设置模型测试：默认开启“DSH 启动时自动签到”，不再有签到时间字段。
import { test } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { DEFAULT_SETTINGS, normalizeSettings, SettingsStore } from '../lib/settings.js'

async function makeDir(t) {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'raccoon-settings-'))
  t.after(() => fs.rm(dir, { recursive: true, force: true }))
  return dir
}

test('默认设置：自动签到开启、不再包含 checkinTime', () => {
  assert.equal(DEFAULT_SETTINGS.autoCheckin, true)
  assert.equal(DEFAULT_SETTINGS.defaultModel, '')
  assert.equal('checkinTime' in DEFAULT_SETTINGS, false)
  assert.deepEqual(normalizeSettings({}), { autoCheckin: true, defaultModel: '' })
  assert.deepEqual(normalizeSettings({ autoCheckin: false }), { autoCheckin: false, defaultModel: '' })
})

test('旧版 settings.json 的 checkinTime 字段会被规范化丢弃', () => {
  const normalized = normalizeSettings({ autoCheckin: false, checkinTime: '09:00', defaultModel: 'sn-deepseek-v4-1-flash-1214' })
  assert.deepEqual(normalized, { autoCheckin: false, defaultModel: 'sn-deepseek-v4-1-flash-1214' })
  assert.equal('checkinTime' in normalized, false)
})

test('SettingsStore：全新目录使用默认值（开启启动签到）并可保存/持久化开关与默认模型', async (t) => {
  const dir = await makeDir(t)
  const store = new SettingsStore({ stateDir: dir })
  assert.deepEqual(await store.snapshot(), { autoCheckin: true, defaultModel: '' })

  const saved = await store.update({ defaultModel: 'sn-deepseek-v4-1-flash-1214' })
  assert.equal(saved.changed, true)
  assert.equal(saved.autoCheckin, true)
  assert.equal(saved.defaultModel, 'sn-deepseek-v4-1-flash-1214')

  const off = await store.update({ autoCheckin: false })
  assert.equal(off.changed, true)
  assert.equal(off.autoCheckin, false)

  const on = await store.update({ autoCheckin: true })
  assert.equal(on.changed, true)
  assert.equal(on.autoCheckin, true)

  const raw = JSON.parse(await fs.readFile(path.join(dir, 'settings.json'), 'utf8'))
  assert.deepEqual(raw, { autoCheckin: true, defaultModel: 'sn-deepseek-v4-1-flash-1214' })
  assert.equal('checkinTime' in raw, false)

  // 新实例模拟重启：读到持久化后的值
  const again = new SettingsStore({ stateDir: dir })
  assert.deepEqual(await again.snapshot(), { autoCheckin: true, defaultModel: 'sn-deepseek-v4-1-flash-1214' })
})

test('SettingsStore：拒绝自定义签到时间与其他非法输入', async (t) => {
  const dir = await makeDir(t)
  const store = new SettingsStore({ stateDir: dir })
  await assert.rejects(() => store.update({ checkinTime: '09:00' }), /不再支持自定义签到时间/)
  await assert.rejects(() => store.update({ autoCheckin: 'yes' }), /自动签到开关必须是布尔值/)
  await assert.rejects(() => store.update({ defaultModel: 123 }), /默认模型必须是模型 ID 字符串/)
  await assert.rejects(() => store.update(null), /设置内容格式不正确/)
  assert.deepEqual(await store.snapshot(), { autoCheckin: true, defaultModel: '' })
})

test('SettingsStore：旧版文件更新后不再写出 checkinTime，监听器收到不含旧字段的新值', async (t) => {
  const dir = await makeDir(t)
  await fs.writeFile(path.join(dir, 'settings.json'), JSON.stringify({ autoCheckin: false, checkinTime: '09:00', defaultModel: 'sn-glm-5-4' }), 'utf8')
  const store = new SettingsStore({ stateDir: dir })
  const seen = []
  store.onChange((value) => seen.push(value))
  assert.deepEqual(await store.snapshot(), { autoCheckin: false, defaultModel: 'sn-glm-5-4' })
  await store.update({ autoCheckin: true })
  const raw = JSON.parse(await fs.readFile(path.join(dir, 'settings.json'), 'utf8'))
  assert.deepEqual(raw, { autoCheckin: true, defaultModel: 'sn-glm-5-4' })
  assert.equal('checkinTime' in seen[0], false)
})
