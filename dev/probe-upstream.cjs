'use strict'
// Read-only upstream probe: prints only structure, never the token.
const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')

function readToken() {
  const p = path.join(os.homedir(), '.office-raccoon', 'agent', 'config', 'auth.json')
  const auth = JSON.parse(fs.readFileSync(p, 'utf8'))
  return auth.access_token
}

async function main() {
  const token = readToken()
  const mode = process.argv[2] || 'catalog'
  if (mode === 'catalog') {
    for (const headers of [
      { Authorization: `Bearer ${token}`, Accept: 'application/json' },
      { Authorization: `Bearer ${token}`, Accept: 'application/json', 'X-Client-Platform': 'desktop-windows', 'X-Client-Version': 'v1.0.35' },
    ]) {
      const res = await fetch('https://xiaohuanxiong.com/api/web/llm/v2/model_catalog', { headers })
      const text = await res.text()
      console.log('status:', res.status, '| content-type:', res.headers.get('content-type'), '| bytes:', text.length)
      console.log('request headers:', Object.keys(headers).join(', '))
      console.log('snippet:', text.slice(0, 1200))
    }
  } else if (mode === 'catalog-summary') {
    const res = await fetch('https://xiaohuanxiong.com/api/web/llm/v2/model_catalog', {
      headers: { Authorization: `Bearer ${token}`, Accept: 'application/json' },
    })
    const json = await res.json()
    console.log('top keys:', Object.keys(json).join(','), '| data keys:', Object.keys(json.data || {}).join(','))
    for (const cat of json.data.categories || []) {
      console.log('CATEGORY', JSON.stringify({ type: cat.type, default_models: cat.default_models, default_model: cat.default_model, keys: Object.keys(cat) }))
      for (const m of cat.models || []) {
        console.log('-', JSON.stringify({
          name: m.name, model_name: m.model_name, api_protocol: m.api_protocol, visible: m.visible, description: m.description,
          display_description: m.display_description, tags: m.tags, billing_category: m.billing_category, billing_status: m.billing_status,
          ability_level: m.ability_level, keys: Object.keys(m), params: m.params,
        }))
      }
    }
  } else if (mode === 'chat') {
    const body = {
      model: process.argv[3] || 'sn-deepseek-v4-1-flash-1214',
      stream: true,
      messages: [{ role: 'user', content: '只回复两个字：你好' }],
      max_tokens: 64,
    }
    const t0 = Date.now()
    const res = await fetch('https://xiaohuanxiong.com/api/web/llm/v2/chat/completions', {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${token}`,
        'Content-Type': 'application/json',
        Accept: 'text/event-stream',
        'X-Client-Platform': 'desktop-windows',
        'X-Client-Version': 'v1.0.35',
        'X-RACCOON-Session-ID': 'probe-' + Date.now().toString(36),
        'X-RACCOON-Turn-ID': 'turn-' + Date.now().toString(36),
      },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(120000),
    })
    console.log('status:', res.status, '| content-type:', res.headers.get('content-type'), '| elapsed:', Date.now() - t0)
    const text = await res.text()
    console.log('bytes:', text.length)
    console.log('first 1500 chars:\n' + text.slice(0, 1500))
    console.log('last 600 chars:\n' + text.slice(-600))
  } else if (mode === 'grant-info' || mode === 'setting') {
    const res = await fetch('https://xiaohuanxiong.com/api/web/office/v3/setting_info', {
      headers: { Authorization: `Bearer ${token}`, Accept: 'application/json', 'X-Client-Platform': 'desktop-windows' },
    })
    console.log('setting_info status:', res.status, res.headers.get('content-type'))
    console.log((await res.text()).slice(0, 600))
  } else if (mode === 'bills') {
    const res = await fetch('https://xiaohuanxiong.com/api/web/points/v2/bills?paging.limit=5&type=all', {
      headers: { Authorization: `Bearer ${token}`, Accept: 'application/json' },
    })
    console.log('bills status:', res.status, res.headers.get('content-type'))
    console.log((await res.text()).slice(0, 1200))
  }
}

main().catch((err) => {
  console.error('probe failed:', err && err.message)
  process.exitCode = 1
})
