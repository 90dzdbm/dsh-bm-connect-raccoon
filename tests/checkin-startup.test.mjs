// 启动时自动签到（CheckinService.start）的行为测试。
// 运行：node --test
import { test } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { CheckinService, localDayKey } from '../lib/checkin.js'

const NOW = new Date(2026, 11, 19, 10, 30, 0).getTime()
const TODAY = localDayKey(NOW)
const YESTERDAY = localDayKey(NOW - 24 * 60 * 60 * 1000)

async function makeDir(t) {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'raccoon-checkin-'))
  t.after(() => fs.rm(dir, { recursive: true, force: true }))
  return dir
}

async function seed(dir, state) {
  await fs.writeFile(path.join(dir, 'checkin-state.json'), JSON.stringify(state), 'utf8')
}

const tokens = { resolve: async () => ({ token: 'test-token' }) }

function makeService(dir, options = {}) {
  const calls = []
  const impl = options.fetchGrant || (async () => ({ granted: true, popup: '' }))
  const service = new CheckinService({
    tokens: options.tokens || tokens,
    getConfig: options.getConfig || (() => ({ autoCheckin: true })),
    fetchGrant: async (...args) => { calls.push(args); return impl(...args) },
    now: () => NOW,
    stateDir: dir,
  })
  return { service, calls }
}

test('开关关闭时不执行启动签到，也没有定时器', async (t) => {
  const dir = await makeDir(t)
  const { service, calls } = makeService(dir, { getConfig: () => ({ autoCheckin: false }) })
  const outcome = await service.start()
  assert.deepEqual(outcome, { ran: false, reason: 'disabled' })
  assert.equal(calls.length, 0)
  const status = await service.status()
  assert.equal(status.enabled, false)
  assert.equal(status.mode, 'startup')
  assert.equal(status.nextRunAt, undefined)
})

test('开启时启动后自动签到一次并持久化，同一进程不重复触发', async (t) => {
  const dir = await makeDir(t)
  const { service, calls } = makeService(dir)
  const outcome = await service.start()
  assert.equal(outcome.ran, true)
  assert.equal(outcome.result.status, 'success')
  assert.equal(outcome.result.trigger, 'startup')
  assert.equal(calls.length, 1)
  assert.equal(calls[0][0], 'test-token')

  const saved = JSON.parse(await fs.readFile(path.join(dir, 'checkin-state.json'), 'utf8'))
  assert.equal(saved.day, TODAY)
  assert.equal(saved.status, 'success')
  assert.equal(saved.granted, true)
  assert.equal(saved.history[0].trigger, 'startup')
  assert.equal(saved.nextRetryAt, undefined)

  const second = await service.start()
  assert.deepEqual(second, { ran: false, reason: 'already-started' })
  assert.equal(calls.length, 1)
})

test('当天已成功签到（上次 DSH 运行留下的状态）时启动跳过', async (t) => {
  const dir = await makeDir(t)
  await seed(dir, { day: TODAY, status: 'success', granted: true, history: [] })
  const { service, calls } = makeService(dir)
  const outcome = await service.start()
  assert.deepEqual(outcome, { ran: false, reason: 'already-checked-in' })
  assert.equal(calls.length, 0)
})

test('当天已确认无可领取（status=none）时启动也跳过', async (t) => {
  const dir = await makeDir(t)
  await seed(dir, { day: TODAY, status: 'none', granted: false, history: [] })
  const { service, calls } = makeService(dir)
  const outcome = await service.start()
  assert.deepEqual(outcome, { ran: false, reason: 'already-checked-in' })
  assert.equal(calls.length, 0)
})

test('昨天签到过时今天启动会再次签到；无可领取也写入 none 记录', async (t) => {
  const dir = await makeDir(t)
  await seed(dir, { day: YESTERDAY, status: 'success', granted: true, history: [] })
  const { service, calls } = makeService(dir, { fetchGrant: async () => ({ granted: false, popup: '今日已领取' }) })
  const outcome = await service.start()
  assert.equal(outcome.ran, true)
  assert.equal(outcome.result.status, 'none')
  assert.equal(outcome.result.granted, false)
  assert.equal(outcome.result.message, '今日已领取')
  assert.equal(calls.length, 1)
})

test('当天上次失败不阻止本次启动重试；本次失败后同一进程不再重试', async (t) => {
  const dir = await makeDir(t)
  await seed(dir, { day: TODAY, status: 'error', message: '旧错误', history: [] })
  let count = 0
  const { service } = makeService(dir, {
    fetchGrant: async () => { count += 1; throw new Error('network down') },
  })
  const outcome = await service.start()
  assert.equal(outcome.ran, true)
  assert.equal(outcome.error, 'network down')
  assert.equal(count, 1)
  const status = await service.status()
  assert.equal(status.state.status, 'error')
  assert.equal(status.state.history[0].status, 'error')
  assert.equal(status.state.history[0].trigger, 'startup')
  const second = await service.start()
  assert.deepEqual(second, { ran: false, reason: 'already-started' })
  assert.equal(count, 1)
})

test('没有账号凭据时记录失败，不发起请求', async (t) => {
  const dir = await makeDir(t)
  let count = 0
  const { service } = makeService(dir, {
    tokens: { resolve: async () => null },
    fetchGrant: async () => { count += 1; return { granted: true } },
  })
  const outcome = await service.start()
  assert.equal(outcome.ran, true)
  assert.match(outcome.error, /尚未配置小浣熊账号/)
  assert.equal(count, 0)
  const state = JSON.parse(await fs.readFile(path.join(dir, 'checkin-state.json'), 'utf8'))
  assert.equal(state.status, 'error')
  assert.equal(state.history[0].trigger, 'startup')
})

test('手动“立即签到”不受启动开关影响，记录 trigger=manual', async (t) => {
  const dir = await makeDir(t)
  const { service, calls } = makeService(dir, { getConfig: () => ({ autoCheckin: false }) })
  const result = await service.attempt('manual')
  assert.equal(result.status, 'success')
  assert.equal(result.trigger, 'manual')
  assert.equal(calls.length, 1)
  const state = JSON.parse(await fs.readFile(path.join(dir, 'checkin-state.json'), 'utf8'))
  assert.equal(state.history[0].trigger, 'manual')
})

test('stop() 之后 start 不再执行', async (t) => {
  const dir = await makeDir(t)
  const { service, calls } = makeService(dir)
  service.stop()
  const outcome = await service.start()
  assert.deepEqual(outcome, { ran: false, reason: 'stopped' })
  assert.equal(calls.length, 0)
})
