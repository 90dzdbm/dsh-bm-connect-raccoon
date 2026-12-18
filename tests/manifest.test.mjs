// 插件清单与版本一致性测试：确保引擎范围不会被误收紧，且各处版本号同步。
import { test } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs/promises'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')

test('manifest：engines.dsh 覆盖 0.3.0 起的所有预发布、正式及未来版本', async () => {
  const pkg = JSON.parse(await fs.readFile(path.join(root, 'package.json'), 'utf8'))
  assert.equal(pkg.name, 'dsh-bm-connect-raccoon')
  // 下界是 0.3.0 的首个发布版，且没有上界：0.3.0-alpha.1 / rc.1–rc.4 / 0.3.0 / 0.4+ 都能安装。
  assert.equal(pkg.engines.dsh, '>=0.3.0-alpha.1')
  assert.equal(pkg.engines.dsh.includes('rc.4'), false, '不能把 0.3.0 的早期预发布版本挡在外面')
  assert.equal(pkg.engines.node, '>=22.19.0')
  assert.equal(pkg.dsh.bundle.patch, './cordis.patch.yml')
  assert.deepEqual(pkg.dsh.client.inject, ['@deepseek-ai/dsh-client-ui-settings'])
})

test('manifest：exports / files 指向的入口与静态资源均存在', async () => {
  const pkg = JSON.parse(await fs.readFile(path.join(root, 'package.json'), 'utf8'))
  const staticFiles = [
    'lib/index.js', 'lib/client.js', 'lib/checkin.js', 'lib/settings.js', 'lib/routes.js',
    'cordis.patch.yml', 'icon.svg', 'README.md', 'LICENSE', 'locale/zh.json', 'locale/en.json',
  ]
  for (const rel of staticFiles) {
    const stat = await fs.stat(path.join(root, rel))
    assert.ok(stat.isFile(), `${rel} 应当存在`)
  }
  assert.equal(pkg.exports['.'], './lib/index.js')
  assert.equal(pkg.exports['./client'], './lib/client.js')
  assert.equal(pkg.exports['./icon'], './icon.svg')
  for (const dir of ['lib', 'locale']) {
    assert.ok(pkg.files.includes(dir), `${dir} 应包含在 npm files 中`)
  }
})

test('版本同步：package.json、客户端页脚与 locale 使用同一版本号', async () => {
  const pkg = JSON.parse(await fs.readFile(path.join(root, 'package.json'), 'utf8'))
  const footer = `dsh-bm-connect-raccoon · v${pkg.version}`
  assert.match(pkg.version, /^\d+\.\d+\.\d+$/)
  for (const loc of ['zh', 'en']) {
    const json = JSON.parse(await fs.readFile(path.join(root, 'locale', `${loc}.json`), 'utf8'))
    assert.equal(json['footer.version'], footer, `locale/${loc}.json 的页脚版本应与 package.json 一致`)
  }
  const client = await fs.readFile(path.join(root, 'lib', 'client.js'), 'utf8')
  const occurrences = client.split(`'footer.version': '${footer}'`).length - 1
  assert.equal(occurrences, 2, '中文与英文字典各应有一处页脚版本')
})

test('README：兼容性说明与 engines.dsh 保持一致', async () => {
  const readme = await fs.readFile(path.join(root, 'README.md'), 'utf8')
  assert.ok(readme.includes('`>=0.3.0-alpha.1`'), 'README 应写明支持的 DSH 版本范围')
  assert.equal(readme.includes('`^0.3.0-rc.4`'), false, 'README 不应残留旧的 rc.4 限制')
})
