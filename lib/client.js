/**
 * Client half of dsh-bm-connect-raccoon.
 *
 * Registers the 「反代商汤」 settings section in the DSH settings sidebar.
 * Every network action goes through the same-origin routes mounted by the
 * host half (lib/routes.js); the page never sees a full access token.
 */
window.__ModuleLoader__.load({
  id: 'dsh-bm-connect-raccoon',
  factory(require) {
    const React = require('react')
    const h = React.createElement
    const { useCallback, useEffect, useMemo, useRef, useState } = React

    const NS = 'dsh-bm-connect-raccoon'
    const SECTION_ID = 'raccoon-proxy'
    const API = '/plugins/dsh-bm-connect-raccoon'

    const ZH = {
      nav: '反代商汤',
      title: '反代商汤',
      subtitle: '把小浣熊账号中的模型接入 DSH。网页登录凭据存入 DSH 凭据库并自动续期，这里只显示账号状态，不回显令牌。',
      'common.loading': '正在读取状态…',
      'common.retry': '重试',
      'common.unknown': '未知',
      'common.dash': '—',
      'status.loading': '读取中',
      'status.configured': '已配置',
      'status.unconfigured': '未配置',
      'status.expired': '凭据已过期',
      'status.localOnly': '仅本机登录（未导入）',
      'status.lastChecked': '状态更新于 {time}',
      'account.title': '账号凭据',
      'account.desc': '首次使用请点击“网页端登录小浣熊”，在浏览器中完成登录；也可以导入本机小浣熊桌面端的登录态作为后备。凭据由 DSH 凭据库保管，不会在此页面回显。',
      'account.source': '当前凭据',
      'account.accountLabel': '账号标识',
      'account.expires': '有效期',
      'account.never': '未知',
      'account.expiresExpired': '{time}（已过期）',
      'account.importLocal': '导入本机小浣熊登录态',
      'account.renewal': '自动续期',
      'account.renewalAuto': '支持，到期前自动续期',
      'account.renewalNone': '不支持，需要重新登录',
      'account.renewalLocal': '由小浣熊桌面端管理',
      'account.webLogin': '网页端登录小浣熊',
      'account.webLoginAgain': '重新进行网页端登录',
      'account.webLoginStarting': '正在创建登录会话…',
      'account.webLoginTitle': '网页端登录',
      'account.webLoginStep': '打开授权页面，在浏览器中登录小浣熊账号。授权完成后会自动回到本设置页并保存凭据。',
      'account.openAuth': '打开授权页面',
      'account.copyAuth': '复制授权链接',
      'account.copied': '授权链接已复制。',
      'account.copyFailed': '复制失败，请点击“打开授权页面”或手动复制链接。',
      'account.webLoginWaiting': '正在等待浏览器完成登录…',
      'account.webLoginExchanging': '浏览器已返回，正在验证凭据并保存…',
      'account.webLoginCancel': '取消登录',
      'account.webLoginActive': '该授权链接只能完成一次登录，有效期至 {time}。',
      'account.webLoginFailed': '网页端登录失败：{message}',
      'account.test': '测试连接',
      'account.clear': '清除已保存凭据',
      'account.confirmClear': '再次点击确认清除',
      'account.localPath': '本机登录文件通常位于“用户目录\\.office-raccoon\\agent\\config\\auth.json”。',
      'account.localUnavailable': '本机登录不可用：{error}',
      'account.localAvailable': '已发现本机小浣熊登录态，可直接导入。',
      'account.testOpen': '正在测试连接…',
      'account.testOk': '连接正常',
      'account.testDetail': '{source} · 延迟 {latency} ms · {count} 个可用模型（目录共 {total} 个）',
      'account.testDefault': '上游默认模型：{model}',
      'checkin.title': '自动签到',
      'checkin.desc': 'DSH 每次启动时自动领取当日小浣熊积分；当天已签到或已确认无可领取时会自动跳过，不会重复请求。',
      'checkin.toggle': 'DSH 启动时自动签到',
      'checkin.save': '保存自动签到设置',
      'checkin.run': '立即签到',
      'checkin.running': '正在签到…',
      'checkin.next': '下次自动签到',
      'checkin.nextStartup': '下次启动 DSH 时',
      'checkin.off': '自动签到未开启',
      'checkin.today': '今日状态',
      'checkin.todaySuccess': '今日已签到，积分已领取。',
      'checkin.todayNone': '今日没有可领取的积分（可能已经领取过）。',
      'checkin.todayError': '上次签到失败：{message}',
      'checkin.todayPending': '今日尚未签到。',
      'checkin.history': '最近签到记录',
      'checkin.historyEmpty': '暂无签到记录。',
      'checkin.triggerManual': '手动',
      'checkin.triggerStartup': '启动自动',
      'checkin.resultSuccess': '已领取',
      'checkin.resultNone': '无可领取',
      'checkin.resultError': '失败',
      'model.title': '默认模型',
      'model.desc': '选择新会话默认使用的小浣熊模型。保存后同时更新 DSH 的默认模型选择；留空则不改动 DSH 当前默认模型。',
      'model.selectLabel': '小浣熊模型',
      'model.none': '不设置（沿用 DSH 当前默认模型）',
      'model.currentDsh': 'DSH 当前默认模型：{value}',
      'model.currentDshNone': 'DSH 当前默认模型：未设置',
      'model.save': '保存默认模型',
      'model.refresh': '刷新模型列表',
      'model.meta': '上下文 {context} · 最大输出 {max} · 推理 {reasoning}',
      'model.yes': '支持',
      'model.no': '不支持',
      'model.optionMissing': '{name}（{id}）',
      'model.currentMissing': '{id}（不在当前可用列表中）',
      'model.catalogMeta': '模型目录：{source} · 更新时间：{time}',
      'model.catalogError': '模型目录警告：{message}',
      'model.sourceLive': '上游实时目录',
      'model.sourceFallback': '内置兜底目录',
      'model.updatedUnknown': '尚未更新',
      'notice.loadFailed': '读取插件状态失败：{message}',
      'notice.importLocal': '已导入本机小浣熊登录态。',
      'notice.webLoginDone': '网页端登录完成，凭据已保存并支持自动续期。',
      'notice.cleared': '已清除插件保存的 DSH 凭据。',
      'notice.refreshed': '模型列表已刷新。',
      'notice.saved': '设置已保存。',
      'notice.checkinOk': '签到操作已完成。',
      'footer.tip': '所有接口只在 DSH 本机服务内可用，由 DSH 的登录鉴权保护；插件另外校验请求来源。',
      'footer.version': 'dsh-bm-connect-raccoon · v0.3.0',
    }

    const EN = {
      nav: 'Raccoon Proxy',
      title: 'Raccoon Proxy',
      subtitle: 'Connect SenseTime Raccoon models to DSH. Web-login credentials are kept in the DSH credential store, refreshed automatically, and never shown back here.',
      'common.loading': 'Loading status…',
      'common.retry': 'Retry',
      'common.unknown': 'Unknown',
      'common.dash': '—',
      'status.loading': 'Loading',
      'status.configured': 'Configured',
      'status.unconfigured': 'Not configured',
      'status.expired': 'Token expired',
      'status.localOnly': 'Local login only (not imported)',
      'status.lastChecked': 'Status updated at {time}',
      'account.title': 'Account credential',
      'account.desc': 'On first use, click "Sign in to Raccoon in browser" and finish the login in your browser. You can also import the login state of the local Raccoon Office desktop app as a fallback. Credentials are kept in the DSH credential store and never shown here.',
      'account.source': 'Current credential',
      'account.accountLabel': 'Account',
      'account.expires': 'Expires',
      'account.never': 'Unknown',
      'account.expiresExpired': '{time} (expired)',
      'account.importLocal': 'Import local Raccoon login',
      'account.renewal': 'Auto refresh',
      'account.renewalAuto': 'Supported (refreshed before expiry)',
      'account.renewalNone': 'Not supported (sign in again)',
      'account.renewalLocal': 'Managed by the desktop app',
      'account.webLogin': 'Sign in to Raccoon in browser',
      'account.webLoginAgain': 'Sign in in browser again',
      'account.webLoginStarting': 'Creating login session…',
      'account.webLoginTitle': 'Browser sign-in',
      'account.webLoginStep': 'Open the authorization page and sign in to your Raccoon account in the browser. This settings page will detect completion, save the credential, and continue automatically.',
      'account.openAuth': 'Open authorization page',
      'account.copyAuth': 'Copy authorization link',
      'account.copied': 'Authorization link copied.',
      'account.copyFailed': 'Copy failed. Click "Open authorization page" or copy the link manually.',
      'account.webLoginWaiting': 'Waiting for the browser to finish signing in…',
      'account.webLoginExchanging': 'Browser returned; validating the credential and saving…',
      'account.webLoginCancel': 'Cancel sign-in',
      'account.webLoginActive': 'This link can be used for one sign-in only and expires at {time}.',
      'account.webLoginFailed': 'Browser sign-in failed: {message}',
      'account.test': 'Test connection',
      'account.clear': 'Clear saved credential',
      'account.confirmClear': 'Click again to confirm',
      'account.localPath': 'The local login file is usually "User home\\.office-raccoon\\agent\\config\\auth.json".',
      'account.localUnavailable': 'Local login unavailable: {error}',
      'account.localAvailable': 'A local Raccoon login was found and can be imported.',
      'account.testOpen': 'Testing connection…',
      'account.testOk': 'Connection OK',
      'account.testDetail': '{source} · {latency} ms · {count} available models ({total} in catalog)',
      'account.testDefault': 'Upstream default model: {model}',
      'checkin.title': 'Auto check-in on startup',
      'checkin.desc': 'Collect Raccoon points automatically each time DSH starts. If today is already checked in (or nothing is available), startup skips it without another request.',
      'checkin.toggle': 'Auto check-in when DSH starts',
      'checkin.save': 'Save check-in setting',
      'checkin.run': 'Check in now',
      'checkin.running': 'Checking in…',
      'checkin.next': 'Next automatic check-in',
      'checkin.nextStartup': 'When DSH starts next time',
      'checkin.off': 'Auto check-in is off',
      'checkin.today': 'Today',
      'checkin.todaySuccess': 'Checked in today; points collected.',
      'checkin.todayNone': 'No points to collect today (they may already have been collected).',
      'checkin.todayError': 'Last check-in failed: {message}',
      'checkin.todayPending': 'Not checked in today yet.',
      'checkin.history': 'Recent check-ins',
      'checkin.historyEmpty': 'No check-in records yet.',
      'checkin.triggerManual': 'manual',
      'checkin.triggerStartup': 'startup',
      'checkin.resultSuccess': 'Collected',
      'checkin.resultNone': 'Nothing to collect',
      'checkin.resultError': 'Failed',
      'model.title': 'Default model',
      'model.desc': 'Choose the Raccoon model used by default for new sessions. Saving also updates the DSH default model selection; leaving it empty keeps the current DSH default.',
      'model.selectLabel': 'Raccoon model',
      'model.none': 'Not set (keep the current DSH default)',
      'model.currentDsh': 'Current DSH default: {value}',
      'model.currentDshNone': 'Current DSH default: not set',
      'model.save': 'Save default model',
      'model.refresh': 'Refresh model list',
      'model.meta': 'Context {context} · Max output {max} · Reasoning {reasoning}',
      'model.yes': 'supported',
      'model.no': 'not supported',
      'model.optionMissing': '{name} ({id})',
      'model.currentMissing': '{id} (not in the current available list)',
      'model.catalogMeta': 'Catalog: {source} · Updated: {time}',
      'model.catalogError': 'Catalog warning: {message}',
      'model.sourceLive': 'live upstream catalog',
      'model.sourceFallback': 'built-in fallback catalog',
      'model.updatedUnknown': 'not downloaded yet',
      'notice.loadFailed': 'Failed to read plugin state: {message}',
      'notice.importLocal': 'Local Raccoon login imported.',
      'notice.webLoginDone': 'Browser sign-in completed. The credential is saved and will refresh automatically.',
      'notice.cleared': 'The credential saved by the plugin was cleared.',
      'notice.refreshed': 'Model list refreshed.',
      'notice.saved': 'Settings saved.',
      'notice.checkinOk': 'Check-in finished.',
      'footer.tip': 'All endpoints live inside the local DSH service behind its login protection; the plugin also checks the request origin.',
      'footer.version': 'dsh-bm-connect-raccoon · v0.3.0',
    }

    const CSS = [
      '.rc-root{display:flex;flex-direction:column;gap:16px;max-width:760px;min-width:0;padding-bottom:28px;color:var(--dsw-alias-label-primary,#1f2328);font-size:14px;line-height:22px;}',
      '.rc-head{display:flex;flex-direction:column;gap:6px;}',
      '.rc-title{margin:0;font-size:20px;line-height:28px;font-weight:600;letter-spacing:.01em;}',
      '.rc-subtitle{margin:0;font-size:13px;line-height:20px;color:var(--dsw-alias-label-tertiary,#7a7f87);}',
      '.rc-banner{display:flex;align-items:flex-start;gap:8px;padding:9px 12px;border:1px solid transparent;border-radius:var(--dsw-radius-md,8px);font-size:13px;line-height:20px;word-break:break-word;}',
      '.rc-banner--ok{color:var(--dsw-alias-state-success-primary,#18794e);background:color-mix(in srgb,currentColor 9%,transparent);border-color:color-mix(in srgb,currentColor 24%,transparent);}',
      '.rc-banner--error{color:var(--dsw-alias-state-error-primary,#c93333);background:color-mix(in srgb,currentColor 8%,transparent);border-color:color-mix(in srgb,currentColor 24%,transparent);}',
      '.rc-banner__icon{flex:none;font-weight:700;line-height:20px;}',
      '.rc-card{display:flex;flex-direction:column;gap:12px;padding:16px 18px;border:1px solid var(--dsw-alias-settings-card-stroke,var(--dsw-alias-border-l3,rgba(127,127,127,.28)));border-radius:var(--dsw-radius-xl,16px);background:var(--dsw-alias-settings-card-fill,var(--dsw-alias-bg-layer-2,transparent));}',
      '.rc-card__head{display:flex;align-items:flex-start;justify-content:space-between;gap:12px;}',
      '.rc-card__heading{display:flex;flex-direction:column;gap:4px;min-width:0;}',
      '.rc-card__title{margin:0;font-size:14px;line-height:22px;font-weight:600;}',
      '.rc-card__desc{margin:0;font-size:12px;line-height:19px;color:var(--dsw-alias-label-tertiary,#7a7f87);}',
      '.rc-card__body{display:flex;flex-direction:column;gap:10px;}',
      '.rc-kv{display:flex;flex-direction:column;gap:6px;margin:0;}',
      '.rc-kv__row{display:flex;gap:12px;align-items:flex-start;}',
      '.rc-kv__key{flex:0 0 88px;margin:0;color:var(--dsw-alias-label-secondary,#5f6670);font-size:13px;line-height:20px;}',
      '.rc-kv__val{margin:0;flex:1;min-width:0;font-size:13px;line-height:20px;word-break:break-word;}',
      '.rc-muted{color:var(--dsw-alias-label-tertiary,#7a7f87);}',
      '.rc-mono{font-family:var(--ds-font-family-code,ui-monospace,SFMono-Regular,Menlo,Consolas,monospace);font-size:12px;}',
      '.rc-actions{display:flex;flex-wrap:wrap;align-items:center;gap:8px;}',
      '.rc-btn{display:inline-flex;align-items:center;justify-content:center;gap:6px;height:32px;padding:0 12px;border:1px solid var(--dsw-alias-border-l3,rgba(127,127,127,.3));border-radius:var(--dsw-radius-md,8px);background:transparent;color:inherit;font:inherit;font-size:13px;line-height:20px;white-space:nowrap;cursor:pointer;transition:background .15s,border-color .15s,opacity .15s;}',
      '.rc-btn:hover:not(:disabled){background:var(--dsw-alias-interactive-bg-hover,rgba(127,127,127,.1));}',
      '.rc-btn:focus-visible{outline:2px solid var(--dsw-alias-state-business-primary,#4169e1);outline-offset:1px;}',
      '.rc-btn:disabled{opacity:.5;cursor:default;}',
      '.rc-btn--primary{background:var(--dsw-alias-button-primary-fill,#4169e1);border-color:transparent;color:var(--dsw-alias-label-primary-foreground,#fff);}',
      '.rc-btn--primary:hover:not(:disabled){background:var(--dsw-alias-button-primary-hover,#2f56cd);}',
      '.rc-btn--danger{color:var(--dsw-alias-state-error-primary,#c93333);border-color:color-mix(in srgb,currentColor 32%,transparent);}',
      '.rc-btn--danger:hover:not(:disabled){background:var(--dsw-alias-interactive-bg-hover-danger,color-mix(in srgb,currentColor 8%,transparent));}',
      '.rc-btn__spinner{width:12px;height:12px;flex:none;border-radius:50%;border:2px solid currentColor;border-right-color:transparent;animation:rc-spin .8s linear infinite;}',
      '@keyframes rc-spin{to{transform:rotate(360deg);}}',
      '.rc-badge{display:inline-flex;align-items:center;gap:6px;height:22px;padding:0 8px;flex:none;border-radius:999px;font-size:12px;line-height:22px;white-space:nowrap;background:color-mix(in srgb,currentColor 11%,transparent);}',
      '.rc-badge--ok{color:var(--dsw-alias-state-success-primary,#18794e);}',
      '.rc-badge--warn{color:var(--dsw-alias-state-warn-label,#a76500);}',
      '.rc-badge--bad{color:var(--dsw-alias-state-error-primary,#c93333);}',
      '.rc-badge--neutral{color:var(--dsw-alias-label-tertiary,#7a7f87);}',
      '.rc-badge__dot{width:6px;height:6px;border-radius:50%;background:currentColor;}',
      '.rc-field{display:flex;flex-direction:column;gap:5px;}',
      '.rc-field__label{font-size:12px;line-height:18px;color:var(--dsw-alias-label-secondary,#5f6670);}',
      '.rc-input{height:32px;box-sizing:border-box;min-width:0;padding:0 10px;border:1px solid var(--dsw-alias-border-l4,rgba(127,127,127,.4));border-radius:var(--dsw-radius-md,8px);background:var(--dsw-alias-bg-layer-1,transparent);color:inherit;font:inherit;font-size:13px;line-height:20px;outline:none;}',
      '.rc-input::placeholder{color:var(--dsw-alias-label-tertiary,#9aa0a8);}',
      '.rc-input:focus-visible{border-color:var(--dsw-alias-state-business-primary,#4169e1);box-shadow:0 0 0 2px color-mix(in srgb,var(--dsw-alias-state-business-primary,#4169e1) 18%,transparent);}',
      '.rc-input option{background:var(--dsw-alias-bg-layer-2,Canvas);color:var(--dsw-alias-label-primary,CanvasText);}',
      '.rc-input--time{width:118px;}',
      '.rc-input--select{min-width:240px;max-width:100%;}',
      '.rc-weblogin{display:flex;flex-direction:column;gap:8px;padding:10px 12px;border:1px solid color-mix(in srgb,var(--dsw-alias-state-business-primary,#4169e1) 28%,transparent);border-radius:var(--dsw-radius-md,8px);background:color-mix(in srgb,var(--dsw-alias-state-business-primary,#4169e1) 6%,transparent);}',
      '.rc-weblogin__title{font-size:13px;line-height:20px;font-weight:600;}',
      '.rc-link-row{display:flex;flex-wrap:wrap;align-items:center;gap:8px;}',
      'a.rc-btn{box-sizing:border-box;text-decoration:none;}',
      '.rc-hint{margin:0;font-size:12px;line-height:18px;color:var(--dsw-alias-label-tertiary,#7a7f87);word-break:break-word;}',
      '.rc-hint--error{color:var(--dsw-alias-state-error-primary,#c93333);}',
      '.rc-switch-row{display:flex;align-items:center;justify-content:space-between;gap:12px;}',
      '.rc-switch-row__text{font-size:13px;line-height:20px;}',
      '.rc-switch{position:relative;flex:none;width:36px;height:20px;padding:0;border:none;border-radius:999px;background:var(--dsw-alias-border-l3,rgba(127,127,127,.4));cursor:pointer;transition:background .15s;}',
      '.rc-switch.is-on{background:var(--dsw-alias-state-business-primary,#4169e1);}',
      '.rc-switch:focus-visible{outline:2px solid var(--dsw-alias-state-business-primary,#4169e1);outline-offset:2px;}',
      '.rc-switch:disabled{opacity:.5;cursor:default;}',
      '.rc-switch__thumb{position:absolute;top:2px;left:2px;width:16px;height:16px;border-radius:50%;background:var(--dsw-alias-label-primary-foreground,#fff);box-shadow:0 1px 2px rgba(0,0,0,.22);transition:transform .15s;}',
      '.rc-switch.is-on .rc-switch__thumb{transform:translateX(16px);}',
      '.rc-checklist{display:flex;flex-direction:column;gap:5px;}',
      '.rc-line{display:flex;gap:12px;align-items:flex-start;font-size:13px;line-height:20px;}',
      '.rc-line__key{flex:0 0 88px;color:var(--dsw-alias-label-secondary,#5f6670);}',
      '.rc-line__val{flex:1;min-width:0;word-break:break-word;}',
      '.rc-history{list-style:none;margin:0;padding:0;display:flex;flex-direction:column;gap:4px;}',
      '.rc-history__item{display:flex;flex-wrap:wrap;gap:4px 10px;align-items:baseline;font-size:12px;line-height:19px;color:var(--dsw-alias-label-secondary,#5f6670);}',
      '.rc-history__time{flex:none;color:var(--dsw-alias-label-tertiary,#7a7f87);font-variant-numeric:tabular-nums;}',
      '.rc-history__status{flex:none;font-weight:500;}',
      '.rc-t-ok{color:var(--dsw-alias-state-success-primary,#18794e);}',
      '.rc-t-bad{color:var(--dsw-alias-state-error-primary,#c93333);}',
      '.rc-t-muted{color:var(--dsw-alias-label-tertiary,#7a7f87);}',
      '.rc-history__msg{flex:1 1 200px;min-width:0;word-break:break-word;}',
      '.rc-result{display:flex;flex-direction:column;gap:3px;padding:9px 12px;border-radius:var(--dsw-radius-md,8px);background:color-mix(in srgb,var(--dsw-alias-state-success-primary,#18794e) 8%,transparent);border:1px solid color-mix(in srgb,var(--dsw-alias-state-success-primary,#18794e) 24%,transparent);font-size:12px;line-height:19px;}',
      '.rc-result__title{font-weight:600;color:var(--dsw-alias-state-success-primary,#18794e);font-size:13px;line-height:20px;}',
      '.rc-loading{display:flex;align-items:center;gap:8px;padding:24px 4px;font-size:13px;color:var(--dsw-alias-label-tertiary,#7a7f87);}',
      '.rc-loading__spinner{width:14px;height:14px;flex:none;border-radius:50%;border:2px solid currentColor;border-right-color:transparent;animation:rc-spin .8s linear infinite;}',
      '.rc-error-box{display:flex;flex-direction:column;align-items:flex-start;gap:10px;padding:14px 16px;border-radius:var(--dsw-radius-xl,16px);border:1px solid color-mix(in srgb,var(--dsw-alias-state-error-primary,#c93333) 28%,transparent);background:color-mix(in srgb,var(--dsw-alias-state-error-primary,#c93333) 7%,transparent);font-size:13px;line-height:20px;color:var(--dsw-alias-state-error-primary,#c93333);}',
      '.rc-footer{display:flex;flex-direction:column;gap:2px;padding:0 2px;font-size:12px;line-height:18px;color:var(--dsw-alias-label-tertiary,#7a7f87);}',
      '@media (max-width:560px){.rc-kv__key,.rc-line__key{flex-basis:72px;}.rc-card{padding:14px;}.rc-input--select{min-width:0;width:100%;}}',
    ].join('\n')

    function isExpired(iso) {
      if (!iso) return false
      const time = new Date(iso).getTime()
      return Number.isFinite(time) && time <= Date.now()
    }

    function pad2(value) { return String(value).padStart(2, '0') }

    function formatTime(iso) {
      if (!iso) return ''
      const date = new Date(iso)
      if (Number.isNaN(date.getTime())) return String(iso)
      return `${date.getFullYear()}-${pad2(date.getMonth() + 1)}-${pad2(date.getDate())} ${pad2(date.getHours())}:${pad2(date.getMinutes())}`
    }

    function formatCount(value) {
      const number = Number(value)
      return Number.isFinite(number) && number > 0 ? number.toLocaleString('en-US') : null
    }

    function errorMessage(error) {
      if (error && typeof error.message === 'string' && error.message.trim()) return error.message
      return String(error)
    }

    function fallbackTranslate(key, params) {
      let text = ZH[key] ?? key
      if (params) {
        for (const name of Object.keys(params)) text = text.split(`{${name}}`).join(String(params[name]))
      }
      return text
    }

    async function request(method, path, body) {
      let response
      try {
        response = await fetch(`${API}${path}`, {
          method,
          credentials: 'same-origin',
          cache: 'no-store',
          headers: body === undefined ? undefined : { 'Content-Type': 'application/json' },
          body: body === undefined ? undefined : JSON.stringify(body),
        })
      } catch (error) {
        throw new Error(`无法连接到 DSH 服务：${errorMessage(error)}`)
      }
      let payload = null
      try { payload = await response.json() } catch { /* non-JSON error body */ }
      if (!response.ok || !payload || payload.ok === false) {
        const info = payload && payload.error ? payload.error : null
        let message = info && typeof info.message === 'string' ? info.message : `请求失败（HTTP ${response.status}）`
        if (info && typeof info.hint === 'string' && info.hint.trim()) message = `${message} ${info.hint}`
        const error = new Error(message)
        if (info && typeof info.code === 'string') error.code = info.code
        throw error
      }
      return payload
    }

    function RaccoonIcon(props) {
      const size = props && Number.isFinite(props.size) ? props.size : 18
      return h('svg', {
        width: size, height: size, viewBox: '0 0 24 24', fill: 'none', stroke: 'currentColor',
        strokeWidth: 1.6, strokeLinecap: 'round', strokeLinejoin: 'round', 'aria-hidden': true,
        style: { display: 'block' },
      },
        h('path', { d: 'M5.2 7 4 3.4l3.5 1.9' }),
        h('path', { d: 'M18.8 7 20 3.4l-3.5 1.9' }),
        h('path', { d: 'M4 11.2C4 7.7 6.7 5.4 12 5.4s8 2.3 8 5.8c0 3.9-3.5 7.2-8 7.2s-8-3.3-8-7.2Z' }),
        h('path', { d: 'M7.3 10.3c1.8-.6 3.3-.2 4.7 1.1 1.4-1.3 2.9-1.7 4.7-1.1-.3 2.4-1.9 3.7-4.7 4.2-2.8-.5-4.4-1.8-4.7-4.2Z', fill: 'currentColor', fillOpacity: 0.16 }),
        h('circle', { cx: 9.6, cy: 12, r: 0.85, fill: 'currentColor', stroke: 'none' }),
        h('circle', { cx: 14.4, cy: 12, r: 0.85, fill: 'currentColor', stroke: 'none' }),
        h('path', { d: 'm12 14.9-1.15.8h2.3Z', fill: 'currentColor', stroke: 'none' }),
      )
    }

    function Spinner() {
      return h('span', { className: 'rc-btn__spinner', 'aria-hidden': true })
    }

    function Button({ variant, busy, disabled, onClick, children, ariaLabel }) {
      const className = `rc-btn${variant ? ` rc-btn--${variant}` : ''}`
      return h('button', {
        type: 'button', className, onClick,
        disabled: Boolean(disabled || busy),
        'aria-busy': busy ? true : undefined,
        'aria-label': ariaLabel,
      }, busy ? h(Spinner) : null, h('span', null, children))
    }

    function Badge({ tone, children }) {
      return h('span', { className: `rc-badge rc-badge--${tone}` },
        h('span', { className: 'rc-badge__dot', 'aria-hidden': true }),
        h('span', null, children),
      )
    }

    function Banner({ kind, text }) {
      return h('div', { className: `rc-banner rc-banner--${kind}`, role: kind === 'error' ? 'alert' : 'status' },
        h('span', { className: 'rc-banner__icon', 'aria-hidden': true }, kind === 'error' ? '!' : '✓'),
        h('span', null, text),
      )
    }

    function Card({ title, desc, badge, children }) {
      return h('section', { className: 'rc-card' },
        h('div', { className: 'rc-card__head' },
          h('div', { className: 'rc-card__heading' },
            h('h3', { className: 'rc-card__title' }, title),
            desc ? h('p', { className: 'rc-card__desc' }, desc) : null,
          ),
          badge || null,
        ),
        h('div', { className: 'rc-card__body' }, children),
      )
    }

    function Switch({ checked, onChange, disabled, label }) {
      return h('button', {
        type: 'button', role: 'switch', 'aria-checked': checked ? true : false,
        'aria-label': label, disabled, className: `rc-switch${checked ? ' is-on' : ''}`,
        onClick: () => onChange(!checked),
      }, h('span', { className: 'rc-switch__thumb', 'aria-hidden': true }))
    }

    function checkinResultInfo(state, t) {
      if (!state || !state.status) return null
      if (state.status === 'error') return { key: 'checkin.resultError', className: 'rc-t-bad' }
      if (state.granted || state.status === 'success') return { key: 'checkin.resultSuccess', className: 'rc-t-ok' }
      return { key: 'checkin.resultNone', className: 'rc-t-muted' }
    }

    function triggerLabel(trigger, t) {
      if (trigger === 'startup' || trigger === 'auto' || trigger === 'scheduled') return t('checkin.triggerStartup')
      return t('checkin.triggerManual')
    }

    function RaccoonSection(props) {
      const t = props && typeof props.t === 'function' ? props.t : fallbackTranslate
      const [state, setState] = useState(null)
      const [phase, setPhase] = useState('loading')
      const [loadError, setLoadError] = useState(null)
      const [busy, setBusy] = useState('')
      const [notice, setNotice] = useState(null)
      const [autoCheckin, setAutoCheckin] = useState(false)
      const [defaultModel, setDefaultModel] = useState('')
      const [confirmClear, setConfirmClear] = useState(false)
      const [testResult, setTestResult] = useState(null)
      const [checkedAt, setCheckedAt] = useState(null)
      const alive = useRef(true)
      const busyRef = useRef(false)

      const adoptState = useCallback((next, syncForm) => {
        if (!next || typeof next !== 'object') return
        setState(next)
        setCheckedAt(new Date())
        if (syncForm && next.config) {
          setAutoCheckin(Boolean(next.config.autoCheckin))
          setDefaultModel(typeof next.config.defaultModel === 'string' ? next.config.defaultModel : '')
        }
      }, [])

      const load = useCallback(async (silent) => {
        if (!silent) { setPhase('loading'); setLoadError(null) }
        try {
          const payload = await request('GET', '/state')
          if (!alive.current) return
          adoptState(payload.state, !silent)
          setPhase('ready')
        } catch (error) {
          if (!alive.current || silent) return
          setLoadError(errorMessage(error))
          setPhase('error')
        }
      }, [adoptState])

      useEffect(() => {
        alive.current = true
        load(false)
        const timer = setInterval(() => {
          if (document.visibilityState === 'visible') load(true)
        }, 30000)
        return () => {
          alive.current = false
          clearInterval(timer)
        }
      }, [load])

      const refreshStateSilently = useCallback(async () => {
        try {
          const payload = await request('GET', '/state')
          if (alive.current) adoptState(payload.state, false)
        } catch { /* keep the previous state */ }
      }, [adoptState])

      const run = useCallback(async (key, action) => {
        if (busyRef.current) return
        busyRef.current = true
        setBusy(key)
        setNotice(null)
        try {
          await action()
        } catch (error) {
          if (alive.current) {
            setNotice({ kind: 'error', text: errorMessage(error) })
            await refreshStateSilently()
          }
        } finally {
          busyRef.current = false
          if (alive.current) setBusy('')
        }
      }, [refreshStateSilently])

      const onImportLocal = () => run('import', async () => {
        setTestResult(null)
        const payload = await request('POST', '/account/import-local', {})
        if (!alive.current) return
        adoptState(payload.state, false)
        setNotice({ kind: 'ok', text: typeof payload.message === 'string' ? payload.message : t('notice.importLocal') })
      })

      const onStartWebLogin = () => run('webLogin', async () => {
        setTestResult(null)
        const payload = await request('POST', '/account/web-login/start', {})
        if (!alive.current) return
        adoptState(payload.state, false)
        setNotice({ kind: 'ok', text: typeof payload.message === 'string' ? payload.message : t('account.webLoginWaiting') })
      })

      const onCancelWebLogin = () => run('webLoginCancel', async () => {
        const payload = await request('POST', '/account/web-login/cancel', {})
        if (!alive.current) return
        adoptState(payload.state, false)
        setNotice({ kind: 'ok', text: typeof payload.message === 'string' ? payload.message : t('notice.cleared') })
      })

      const onCopyAuthLink = async () => {
        const href = state && state.webLogin && typeof state.webLogin.authUrl === 'string' ? state.webLogin.authUrl : ''
        if (!href) return
        try {
          if (!navigator.clipboard || typeof navigator.clipboard.writeText !== 'function') throw new Error('clipboard unavailable')
          await navigator.clipboard.writeText(href)
          if (alive.current) setNotice({ kind: 'ok', text: t('account.copied') })
        } catch {
          if (alive.current) setNotice({ kind: 'error', text: t('account.copyFailed') })
        }
      }

      const webLoginView = (state && state.webLogin) || null
      const webLoginPhase = webLoginView && typeof webLoginView.phase === 'string' ? webLoginView.phase : 'idle'
      const webLoginActive = Boolean(webLoginView && webLoginView.active)
      const webLoginWaiting = webLoginActive && (webLoginPhase === 'pending' || webLoginPhase === 'exchanging')

      useEffect(() => {
        if (!webLoginWaiting) return
        let cancelled = false
        const timer = setInterval(async () => {
          try {
            const payload = await request('GET', '/account/web-login/status')
            if (cancelled || !alive.current) return
            const next = payload.webLogin || (payload.state && payload.state.webLogin) || null
            adoptState(payload.state, false)
            if (next && next.phase === 'done') {
              setNotice({ kind: 'ok', text: t('notice.webLoginDone') })
            }
          } catch { /* 短暂轮询失败不打断登录流程，下一轮继续 */ }
        }, 1200)
        return () => { cancelled = true; clearInterval(timer) }
      }, [webLoginView && webLoginView.id, webLoginPhase, webLoginWaiting, adoptState])

      const onClear = () => {
        if (!confirmClear) {
          setConfirmClear(true)
          setNotice(null)
          return
        }
        run('clear', async () => {
          setConfirmClear(false)
          setTestResult(null)
          const payload = await request('POST', '/account/clear', {})
          if (!alive.current) return
          adoptState(payload.state, false)
          setNotice({ kind: 'ok', text: typeof payload.message === 'string' ? payload.message : t('notice.cleared') })
        })
      }

      const onTest = () => run('test', async () => {
        setTestResult(null)
        const payload = await request('POST', '/connection/test', {})
        if (!alive.current) return
        setTestResult(payload.result || null)
        adoptState(payload.state, false)
      })

      const onRefreshCatalog = () => run('refresh', async () => {
        const payload = await request('POST', '/catalog/refresh', {})
        if (!alive.current) return
        adoptState(payload.state, false)
        setNotice({ kind: 'ok', text: typeof payload.message === 'string' ? payload.message : t('notice.refreshed') })
      })

      const onSaveCheckin = () => run('saveCheckin', async () => {
        const payload = await request('POST', '/config', { autoCheckin: Boolean(autoCheckin) })
        if (!alive.current) return
        adoptState(payload.state, true)
        setNotice({ kind: 'ok', text: typeof payload.message === 'string' ? payload.message : t('notice.saved') })
      })

      const onRunCheckin = () => run('checkin', async () => {
        const payload = await request('POST', '/checkin/run', {})
        if (!alive.current) return
        adoptState(payload.state, true)
        setNotice({ kind: 'ok', text: typeof payload.message === 'string' ? payload.message : t('notice.checkinOk') })
      })

      const onSaveModel = () => run('saveModel', async () => {
        const payload = await request('POST', '/config', { defaultModel: defaultModel.trim() })
        if (!alive.current) return
        adoptState(payload.state, true)
        setNotice({ kind: 'ok', text: typeof payload.message === 'string' ? payload.message : t('notice.saved') })
      })

      const account = (state && state.account) || {}
      const checkin = (state && state.checkin) || {}
      const checkinDay = checkin.state || {}
      const catalog = (state && state.catalog) || {}
      const models = useMemo(() => (Array.isArray(catalog.models) ? catalog.models : []).filter(model => model && model.visible !== false), [catalog.models])
      const history = Array.isArray(checkinDay.history) ? checkinDay.history.slice(0, 5) : []

      let badge = { tone: 'neutral', text: t('status.unconfigured') }
      if (phase === 'loading' && !state) badge = { tone: 'neutral', text: t('status.loading') }
      else if (account.configured && account.expired) badge = { tone: 'bad', text: t('status.expired') }
      else if (account.configured && account.source === 'local') badge = { tone: 'warn', text: t('status.localOnly') }
      else if (account.configured) badge = { tone: 'ok', text: t('status.configured') }

      const selected = models.find(model => model.id === defaultModel) || null
      const currentDsh = state && state.defaultSelection ? state.defaultSelection : null
      let currentDshText = t('model.currentDshNone')
      if (currentDsh) {
        const providerName = state.provider && currentDsh.provider === state.provider.id ? state.provider.name : currentDsh.provider
        const effort = currentDsh.reasoningEffort ? ` · ${currentDsh.reasoningEffort}` : ''
        currentDshText = t('model.currentDsh', { value: `${providerName} / ${currentDsh.model}${effort}` })
      }
      const catalogSource = catalog.source === 'live' ? t('model.sourceLive') : t('model.sourceFallback')
      const catalogTime = catalog.fetchedAt ? formatTime(catalog.fetchedAt) : t('model.updatedUnknown')

      let todayText = t('checkin.todayPending')
      let todayClass = 'rc-muted'
      if (checkinDay.day && checkin.today && checkinDay.day === checkin.today) {
        if (checkinDay.status === 'success') { todayText = t('checkin.todaySuccess'); todayClass = 'rc-t-ok' }
        else if (checkinDay.status === 'none') todayText = t('checkin.todayNone')
        else if (checkinDay.status === 'error') {
          todayText = t('checkin.todayError', { message: checkinDay.message || t('common.unknown') })
          todayClass = 'rc-t-bad'
        }
      }
      const nextRunText = checkin.enabled ? t('checkin.nextStartup') : t('checkin.off')
      const expiresAt = account.expiresAt || null
      const expiresText = expiresAt
        ? (isExpired(expiresAt) ? t('account.expiresExpired', { time: formatTime(expiresAt) }) : formatTime(expiresAt))
        : t('account.never')
      const renewalText = account.refreshable
        ? t('account.renewalAuto')
        : (account.source === 'credential' ? t('account.renewalNone') : t('account.renewalLocal'))

      let body
      if (phase === 'loading' && !state) {
        body = h('div', { className: 'rc-loading' }, h('span', { className: 'rc-loading__spinner', 'aria-hidden': true }), h('span', null, t('common.loading')))
      } else if (phase === 'error' && !state) {
        body = h('div', { className: 'rc-error-box', role: 'alert' },
          h('span', null, t('notice.loadFailed', { message: loadError || t('common.unknown') })),
          h(Button, { onClick: () => load(false) }, t('common.retry')),
        )
      } else if (!state) {
        body = h('div', { className: 'rc-loading' }, h('span', { className: 'rc-loading__spinner', 'aria-hidden': true }), h('span', null, t('common.loading')))
      } else {
        body = h(React.Fragment, null,
          h('div', { className: 'rc-head' },
            h('h2', { className: 'rc-title' }, t('title')),
            h('p', { className: 'rc-subtitle' }, t('subtitle')),
          ),

          notice ? h(Banner, { kind: notice.kind, text: notice.text }) : null,

          h(Card, {
            title: t('account.title'), desc: t('account.desc'),
            badge: h(Badge, { tone: badge.tone }, badge.text),
          },
            h('dl', { className: 'rc-kv' },
              h('div', { className: 'rc-kv__row' }, h('dt', { className: 'rc-kv__key' }, t('account.source')), h('dd', { className: 'rc-kv__val' }, account.sourceLabel || t('status.unconfigured'))),
              h('div', { className: 'rc-kv__row' }, h('dt', { className: 'rc-kv__key' }, t('account.accountLabel')), h('dd', { className: 'rc-kv__val' }, account.accountLabel || t('common.dash'))),
              h('div', { className: 'rc-kv__row' }, h('dt', { className: 'rc-kv__key' }, t('account.expires')), h('dd', { className: 'rc-kv__val' }, expiresText)),
              h('div', { className: 'rc-kv__row' }, h('dt', { className: 'rc-kv__key' }, t('account.renewal')), h('dd', { className: 'rc-kv__val' }, renewalText)),
            ),
            webLoginWaiting
              ? h('div', { className: 'rc-weblogin', role: 'status' },
                  h('div', { className: 'rc-weblogin__title' }, t('account.webLoginTitle')),
                  h('p', { className: 'rc-hint' }, t('account.webLoginStep')),
                  webLoginView.authUrl
                    ? h('div', { className: 'rc-link-row' },
                        h('a', { className: 'rc-btn rc-btn--primary', href: webLoginView.authUrl, target: '_blank', rel: 'noopener noreferrer' }, t('account.openAuth')),
                        h(Button, { onClick: onCopyAuthLink }, t('account.copyAuth')),
                        h(Button, { busy: busy === 'webLoginCancel', disabled: Boolean(busy) && busy !== 'webLoginCancel', onClick: onCancelWebLogin }, t('account.webLoginCancel')),
                      )
                    : null,
                  h('p', { className: 'rc-hint' }, webLoginPhase === 'exchanging' ? t('account.webLoginExchanging') : t('account.webLoginWaiting')),
                  webLoginView.expiresAt
                    ? h('p', { className: 'rc-hint' }, t('account.webLoginActive', { time: formatTime(webLoginView.expiresAt) }))
                    : null,
                )
              : null,
            webLoginPhase === 'error' && !webLoginActive
              ? h('p', { className: 'rc-hint rc-hint--error', role: 'alert' }, t('account.webLoginFailed', { message: (webLoginView && webLoginView.error && webLoginView.error.message) || t('common.unknown') }))
              : null,
            h('div', { className: 'rc-actions' },
              webLoginWaiting
                ? null
                : h(Button, { variant: 'primary', busy: busy === 'webLogin', disabled: Boolean(busy) && busy !== 'webLogin', onClick: onStartWebLogin }, busy === 'webLogin' ? t('account.webLoginStarting') : (account.configured ? t('account.webLoginAgain') : t('account.webLogin'))),
              h(Button, { busy: busy === 'import', disabled: Boolean(busy) && busy !== 'import', onClick: onImportLocal }, busy === 'import' ? t('common.loading') : t('account.importLocal')),
              h(Button, { busy: busy === 'test', disabled: Boolean(busy) && busy !== 'test', onClick: onTest }, busy === 'test' ? t('account.testOpen') : t('account.test')),
              account.source === 'credential'
                ? h(Button, { variant: 'danger', busy: busy === 'clear', disabled: Boolean(busy) && busy !== 'clear', onClick: onClear }, busy === 'clear' ? t('common.loading') : (confirmClear ? t('account.confirmClear') : t('account.clear')))
                : null,
            ),
            account.localAvailable
              ? h('p', { className: 'rc-hint' }, t('account.localAvailable'))
              : (account.localAuthError ? h('p', { className: 'rc-hint rc-hint--error' }, t('account.localUnavailable', { error: account.localAuthError })) : null),
            h('p', { className: 'rc-hint' }, t('account.localPath')),
            testResult
              ? h('div', { className: 'rc-result', role: 'status' },
                  h('div', { className: 'rc-result__title' }, t('account.testOk')),
                  h('div', null, t('account.testDetail', { source: testResult.sourceLabel || '', latency: testResult.latencyMs, count: testResult.modelCount, total: testResult.totalModelCount })),
                  testResult.defaultModel ? h('div', { className: 'rc-muted' }, t('account.testDefault', { model: testResult.defaultModel })) : null,
                )
              : null,
          ),

          h(Card, {
            title: t('checkin.title'), desc: t('checkin.desc'),
            badge: h(Badge, { tone: checkin.enabled ? 'ok' : 'neutral' }, checkin.enabled ? t('status.configured') : t('checkin.off')),
          },
            h('div', { className: 'rc-switch-row' },
              h('span', { className: 'rc-switch-row__text' }, t('checkin.toggle')),
              h(Switch, { checked: autoCheckin, onChange: setAutoCheckin, disabled: Boolean(busy), label: t('checkin.toggle') }),
            ),
            h('div', { className: 'rc-actions' },
              h(Button, { variant: 'primary', busy: busy === 'saveCheckin', disabled: Boolean(busy) && busy !== 'saveCheckin', onClick: onSaveCheckin }, busy === 'saveCheckin' ? t('common.loading') : t('checkin.save')),
              h(Button, { busy: busy === 'checkin', disabled: Boolean(busy) && busy !== 'checkin', onClick: onRunCheckin }, busy === 'checkin' ? t('checkin.running') : t('checkin.run')),
            ),
            h('div', { className: 'rc-checklist' },
              h('div', { className: 'rc-line' }, h('span', { className: 'rc-line__key' }, t('checkin.today')), h('span', { className: `rc-line__val ${todayClass}` }, todayText)),
              h('div', { className: 'rc-line' }, h('span', { className: 'rc-line__key' }, t('checkin.next')), h('span', { className: 'rc-line__val' }, nextRunText)),
            ),
            history.length > 0
              ? h('div', { className: 'rc-field' },
                  h('span', { className: 'rc-field__label' }, t('checkin.history')),
                  h('ul', { className: 'rc-history' },
                    history.map((entry, index) => {
                      const info = checkinResultInfo(entry, t)
                      return h('li', { key: `${entry.at || ''}-${index}`, className: 'rc-history__item' },
                        h('span', { className: 'rc-history__time' }, formatTime(entry.at)),
                        h('span', { className: 'rc-history__status ' + (info ? info.className : '') }, info ? t(info.key) : t('common.unknown')),
                        h('span', { className: 'rc-t-muted' }, `· ${triggerLabel(entry.trigger, t)}`),
                        entry.message ? h('span', { className: 'rc-history__msg' }, entry.message) : null,
                      )
                    }),
                  ),
                )
              : h('p', { className: 'rc-hint' }, t('checkin.historyEmpty')),
          ),

          h(Card, { title: t('model.title'), desc: t('model.desc') },
            h('div', { className: 'rc-field' },
              h('label', { className: 'rc-field__label', htmlFor: 'rc-model-select' }, t('model.selectLabel')),
              h('select', {
                id: 'rc-model-select', className: 'rc-input rc-input--select', value: defaultModel,
                onChange: event => setDefaultModel(event.target.value),
              },
                h('option', { value: '' }, t('model.none')),
                selected ? null : (defaultModel ? h('option', { value: defaultModel }, t('model.currentMissing', { id: defaultModel })) : null),
                models.map(model => h('option', { key: model.id, value: model.id },
                  model.name && model.name !== model.id ? `${model.name} · ${model.id}` : model.id,
                )),
              ),
            ),
            selected
              ? h('div', { className: 'rc-hint' },
                  t('model.meta', {
                    context: formatCount(selected.contextWindow) || t('common.dash'),
                    max: formatCount(selected.maxTokens) || t('common.dash'),
                    reasoning: t(selected.reasoning ? 'model.yes' : 'model.no'),
                  }),
                )
              : null,
            h('div', { className: 'rc-actions' },
              h(Button, { variant: 'primary', busy: busy === 'saveModel', disabled: Boolean(busy) && busy !== 'saveModel', onClick: onSaveModel }, busy === 'saveModel' ? t('common.loading') : t('model.save')),
              h(Button, { busy: busy === 'refresh', disabled: Boolean(busy) && busy !== 'refresh', onClick: onRefreshCatalog }, busy === 'refresh' ? t('common.loading') : t('model.refresh')),
            ),
            h('p', { className: 'rc-hint' }, currentDshText),
            h('p', { className: 'rc-hint' }, t('model.catalogMeta', { source: catalogSource, time: catalogTime })),
            catalog.lastError
              ? h('p', { className: 'rc-hint rc-hint--error' }, t('model.catalogError', { message: catalog.lastError.message || t('common.unknown') }))
              : null,
          ),

          h('div', { className: 'rc-footer' },
            h('span', null, t('footer.tip')),
            h('span', null, t('footer.version')),
          ),
        )
      }

      return h('div', { className: 'rc-root' },
        h('style', null, CSS),
        body,
      )
    }

    return {
      inject: ['slots', 'locale'],
      apply(ctx) {
        let t = fallbackTranslate
        try {
          ctx.effect(() => ctx.locale.register(NS, { zh: ZH, en: EN }), 'raccoon-proxy: locale dictionaries')
          if (typeof ctx.locale.bind === 'function') t = ctx.locale.bind(NS)
        } catch { /* locale registration is best effort; the page still renders */ }

        ctx.slots.inject('settings.section', () => ctx.slots.register({
          name: 'settings.section',
          id: SECTION_ID,
          order: 45,
          label: () => t('nav'),
          inject: () => ({ t }),
        }, RaccoonSection))

        ctx.slots.inject('settings.section.icon', () => ctx.slots.register({
          name: 'settings.section.icon',
          id: SECTION_ID,
        }, RaccoonIcon))
      },
    }
  },
})
