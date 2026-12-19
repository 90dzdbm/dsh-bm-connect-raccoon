// 从 lib/client.js 内嵌的字典生成 locale/*.json，保证界面文字与元数据一致。
const fs = require('node:fs')
const path = require('node:path')

const root = path.resolve(__dirname, '..')
const source = fs.readFileSync(path.join(root, 'lib', 'client.js'), 'utf8')

function readDict(name) {
  const start = source.indexOf(`const ${name} = {`)
  if (start === -1) throw new Error(`dictionary ${name} not found`)
  const open = source.indexOf('{', start)
  let depth = 0
  let quote = null
  for (let i = open; i < source.length; i++) {
    const ch = source[i]
    if (quote) {
      if (ch === '\\') { i++; continue }
      if (ch === quote) quote = null
      continue
    }
    if (ch === "'" || ch === '"' || ch === '`') { quote = ch; continue }
    if (ch === '{') depth++
    else if (ch === '}') {
      depth--
      if (depth === 0) {
        return new Function(`return (${source.slice(open, i + 1)})`)()
      }
    }
  }
  throw new Error(`unterminated dictionary ${name}`)
}

const zh = readDict('ZH')
const en = readDict('EN')
zh.meta = {
  title: '反代商汤',
  description: '将商汤小浣熊（raccoonoffice-desktop）的模型接入 DSH：在设置侧栏「反代商汤」中网页登录或导入账号、自动续期并测试连接，支持启动时自动签到和默认模型选择。',
}
en.meta = {
  title: 'Raccoon proxy',
  description: 'Bring SenseTime Raccoon models into DSH. Sign in through the browser or import a local account, refresh credentials automatically and test the connection under Raccoon proxy in the settings sidebar, with check-in on DSH startup and default model selection.',
}

const outDir = path.join(root, 'locale')
fs.mkdirSync(outDir, { recursive: true })
fs.writeFileSync(path.join(outDir, 'zh.json'), JSON.stringify(zh, null, 2) + '\n', 'utf8')
fs.writeFileSync(path.join(outDir, 'en.json'), JSON.stringify(en, null, 2) + '\n', 'utf8')
console.log(`wrote locale/zh.json (${Object.keys(zh).length} keys) and locale/en.json (${Object.keys(en).length} keys)`)
