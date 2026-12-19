# dsh-bm-connect-raccoon · 反代商汤

把**商汤小浣熊**的模型接入 DeepSeek Harness（DSH）的插件。它通过小浣熊网页端的登录授权获取凭据（也支持导入本机小浣熊桌面端 `raccoonoffice-desktop` 的登录态），并调用桌面端同款的模型接口。安装后，DSH 的模型选择器里会出现提供商 **「商汤小浣熊」**（provider id：`raccoon-office`），可以直接在 DSH 的会话里使用小浣熊的模型；设置侧边栏会多出 **「反代商汤」** 页面，用来管理账号、签到与默认模型。

> 非商汤官方插件。它使用你本机小浣熊桌面端的登录态调用桌面端自身的模型接口，请遵守小浣熊与 DSH 各自的服务条款。

## 功能

- **模型接入**：以小浣熊桌面端相同的接口（`/api/web/llm/v2/chat/completions`）流式转发对话，支持文本、工具调用与上游返回的推理内容（`reasoning_content` → DSH reasoning 块）。
- **模型目录**：启动或刷新时读取上游 `/api/web/llm/v2/model_catalog`，只展示 `visible !== false` 的模型；拉取失败时保留旧目录，首次失败时使用内置兜底目录并在设置页给出警告。
- **账号配置**（首次使用）：
  - **网页端登录（推荐）**：在「反代商汤」点击「网页端登录小浣熊」，浏览器打开商汤授权页，登录后授权页会回调本机 `127.0.0.1` 的随机端口。插件校验一次性 `state`、用授权码换取凭据，并把 `access_token` 与 `refresh_token` 存入 **DSH 凭据库**（引用名 `DSH_RACCOON_ACCESS_TOKEN`）。设置页只显示账号状态，不回显令牌。
  - **自动续期**：网页登录的凭据在 `access_token` 临近过期或过期时，用 `refresh_token` 向上游续期并轮换保存；调用模型遇到鉴权失败时也会尝试续期后重试一次。桌面端导入或手动粘贴的纯 `access_token` 没有 `refresh_token`，过期后需要重新登录/粘贴。
  - 「导入本机小浣熊登录态」：只读本机 `~/.office-raccoon/agent/config/auth.json` 里的 `access_token`，验证后保存到 DSH 凭据库；它只作为后备，不会自动续期。
  - 也可以手动粘贴 `access_token`，先验证再保存。
  - 凭据不写入插件自己的设置文件，也不会回显到设置页。清除凭据只清除 DSH 凭据库中本插件保存的项，不改动小浣熊桌面端的登录文件。
- **测试连接**：验证 token、测量延迟、拉取可用模型列表并显示上游默认模型；输入框有 token 时使用输入框的，否则使用当前生效凭据。
- **DSH 启动时自动签到**：开关默认开启。每次启动 DSH（插件加载完成）后，若今天还没有签到结论（成功/无可领取），插件会调用桌面端签到接口领取积分一次；当天已签到或已确认无可领取则跳过，不重复请求。自动签到失败不会在本次运行中重试（下次启动会再试），也可随时点击「立即签到」手动补签。状态和最近 20 条记录保存在 `~/.dsh/raccoon-office/checkin-state.json`。
- **默认模型**：在页面里选择小浣熊模型并保存后，插件会把它写入 DSH 的默认模型设置（`agentDefaultModel`），新会话默认使用该模型；也可以留空沿用 DSH 当前默认。当前 DSH 默认模型会显示在页面上。
- **设置页面**：「设置 → 反代商汤」。

## 环境要求

| 项目 | 要求 |
| --- | --- |
| DSH | `>=0.3.0-alpha.1`（覆盖 0.3.0 的全部预发布版本与正式版，以及 0.4 及以上版本） |
| Node.js | `>= 22.19.0`（运行插件的是 DSH 自带的 Electron-as-Node） |
| 小浣熊桌面端 | 可选。网页端登录不依赖本机安装小浣熊；只有「导入本机登录态」或只读后备才需要本机已登录 `raccoonoffice-desktop` |
| 浏览器 | 网页端登录时使用系统默认浏览器完成商汤授权 |
| 网络 | 能访问 `https://xiaohuanxiong.com` |

兼容性说明：从 0.3.0-alpha.1 起，DSH 用 `semver.satisfies(runtimeVersion, engines.dsh, { includePrerelease: true })` 检查插件清单；本插件使用的 LLM 适配器、webServer、凭据与设置插槽接口在该版本已全部存在。0.2.1 已在 0.3.0-rc.4 桌面版上运行验证，并逐版本核对过 0.3.0-alpha.1、rc.1、rc.2、rc.3、rc.4 的相关宿主包；0.3.0 新增网页端登录与自动续期，在 0.3.0-rc.4 桌面版实测登录、续期保存与连接测试。

插件**没有第三方运行时依赖、没有原生模块**，复制整个文件夹到其他电脑的受支持版本 DSH 上即可使用。

## 安装

在 DSH 的插件管理中使用「从本地目录安装」（`plugin_manager` 的 `install_bundle`），目标选择本文件夹的**绝对路径**，例如（其他电脑请换成该电脑上存放本文件夹的路径）：

```
D:\DeepSeek\dsh-bm-connect-raccoon
```

安装后确认插件已启用、无诊断错误，并且设置侧边栏出现「反代商汤」。插件清单声明了 `dsh.bundle.patch`、`dsh.client`、`./locale/*.json` 与 `./icon`，不需要手工改 profile。

也可用命令行验证：

```powershell
node --test
```

> 面向开发者：仓库中的 `dev/` 仅在开发时用来检查本机 DSH 安装结构，不参与运行。

## 首次配置

1. 打开 DSH → **设置** → 侧边栏 **反代商汤**。
2. 在「账号凭据」卡片点击 **网页端登录小浣熊**，在打开的浏览器页面完成商汤账号登录与授权。页面提示授权成功后回到 DSH，凭据来源会显示「DSH 凭据库（网页登录）」且「自动续期」为「支持，到期前自动续期」。
   - 如果浏览器没有自动打开，可点击 **打开授权页面** 或复制链接到浏览器；登录进行中可点 **取消登录**。
   - 若浏览器无法回调本机（例如防火墙/受限网络），可改用后备方式：点击 **导入本机小浣熊登录态**（或展开手动粘贴 `access_token` 后点 **验证并保存令牌**）。
3. 点击 **测试连接**，看到“连接正常”和可用模型数量即配置成功。
4. 在「默认模型」卡片选择模型并 **保存默认模型**（可选；留空不改动 DSH 默认模型）。
5. 「自动签到」卡片可开关「DSH 启动时自动签到」（默认开启）并保存；不需要自动签到时关闭即可。
6. 新建会话，在模型选择器里选择 **商汤小浣熊** 的模型即可对话。

可用的环境变量：

| 变量 | 用途 |
| --- | --- |
| `DSH_RACCOON_AUTH_PATH` | 覆盖本机小浣熊 `auth.json` 的路径（非标准安装位置时使用） |
| `DSH_HOME` | 覆盖 DSH 主目录（签到/设置状态文件存放位置，默认 `~/.dsh`） |
| `DSH_INSTALL_DIR` | DSH 宿主安装目录；桌面版已自动从 `DSH_INSTALL_DIR`、进程参数或可执行文件位置定位，通常无需手动设置 |

## 数据与文件位置

| 数据 | 位置 |
| --- | --- |
| 账号凭据 | DSH 凭据库，引用名 `DSH_RACCOON_ACCESS_TOKEN`；网页登录保存含 `access_token`、`refresh_token` 的 JSON，本机导入/手动粘贴为单个 `access_token` |
| 自动签到/默认模型设置 | `~/.dsh/raccoon-office/settings.json` |
| 签到状态与历史 | `~/.dsh/raccoon-office/checkin-state.json` |
| 本机小浣熊登录态（仅在导入或后备读取时只读访问） | `~/.office-raccoon/agent/config/auth.json` |

凭据实际存放在 DSH 自己的凭据库中（随 DSH 配置/密钥目录管理，不在本插件仓库或 `~/.dsh/raccoon-office` 下）；本插件的设置文件里不会出现令牌。

## 实现说明

- **宿主入口** `lib/index.js`：注册 `raccoon-office` LLM 适配器、挂载同源 HTTP 接口，并在设置加载完成后执行一次启动签到（`checkin.start()`）。`@deepseek-ai/dsh-llm` 通过 `DSH_INSTALL_DIR`、进程启动参数、`resourcesPath`、可执行文件相对位置等候选路径动态加载（兼容 `app.asar` 打包）；全部失败时退回内置最小底座并记录警告。
- **适配器** `lib/adapter.js`：继承宿主 `LlmAdapter`，实现 `providerInfo`、`listModels`、`resolveModel`、`stream`；把 DSH 消息转换为 OpenAI Chat Completions 格式，再把 SSE 解析为 DSH 的 `StreamChunk`（`block-start` / `text-delta` / `reasoning-delta` / `tool-call-delta` / `block-end` / `usage` / `finish`）。
- **上游** `lib/upstream.js`：统一附加桌面端请求头（`X-Client-Platform: desktop-windows`、`X-Client-Version: v1.0.35` 等）；Bearer 令牌只发往 `xiaohuanxiong.com`；超时、取消、鉴权失败分别映射为 `TIMEOUT` / `ABORTED` / `AUTH` 等错误。
- **路由** `lib/routes.js`：在 `webServer` 上注册 `/plugins/dsh-bm-connect-raccoon/*` 的同源接口（state、account/web-login/start|status|cancel、account/import-local、account/token、account/clear、connection/test、catalog/refresh、config、checkin/run），并额外校验来源（Origin/Referer 同源或回环地址），请求体大小受限。
- **设置页** `lib/client.js`：通过 `window.__ModuleLoader__.load` 注册 `settings.section`（侧边栏项「反代商汤」）及页内图标，不依赖其他浏览器模块；所有网络请求走上述同源接口。
- **网页端登录** `lib/web-login.js`：按小浣熊桌面端的授权方式打开 `https://xiaohuanxiong.com/code/authorize`，回调服务只监听 `127.0.0.1` 的临时端口；`state` 由加密随机数生成并以常量时间比对；授权码只通过 `POST /api/web/auth/v1/login_with_authorization_code` 交换一次，`refresh_token` 通过 `/api/web/auth/v1/refresh` 续期；令牌不写入日志、不返回设置页。
- **凭据** `lib/token-store.js`：优先解析 DSH 凭据库中的凭据（网页登录 JSON 或旧版纯 access_token），其次只读本机 `auth.json`。网页登录凭据在到期前 2 分钟开始自动续期（并发调用合并为一次、轮换后的凭据仅在未被用户清除/替换时写回），鉴权失败时尝试续期并重试一次；JWT 只用于显示脱敏账号标识与过期时间，不用于校验签名。
- **目录/签到/设置** `lib/catalog.js`、`lib/checkin.js`、`lib/settings.js`。

## 限制与注意事项

- 仅支持**文本输入**；包含图片、文件等非文本内容块的消息会被上游转换拒绝（`UNSUPPORTED_CONTENT`）。工具调用按 OpenAI function-calling 形式转发。
- 上游对话需返回 `text/event-stream`。非流式/异常响应会被报告为错误。
- 上游部分模型（如带 `-Work-` 的 `raccoon-*`）在目录中 `visible: false`，不会出现在可选列表里。
- 自动签到发生在每次 DSH 启动（插件加载）时，插件不运行定时器；关闭 DSH 期间不会签到，下次启动会再尝试。
- 通过本机 `auth.json` 导入或手动粘贴的 access_token 可能过期且没有可用于自动续期的 refresh token；过期后请重新点击「网页端登录小浣熊」，或重新导入/粘贴新 token。网页登录保存的凭据支持自动续期。
- 网页端登录使用本机回环地址接收回调；如果系统浏览器无法访问 `127.0.0.1`，请改用「导入本机小浣熊登录态」。登录页的授权行为与小浣熊上游一致，插件不会代填账号或密码。
- 上游可能对频繁请求限流（返回频率限制错误），这是账号/上游侧的限制；此时请稍后再试，不要高频重试。
- 上游接口与模型目录可能变化；模型列表以「刷新模型列表」后的实时目录为准。

## 卸载

在插件管理中禁用或卸载 `dsh-bm-connect-raccoon`。如需一并清理本插件保存的凭据与状态：在设置页点击「清除已保存凭据」（会清除 DSH 凭据库中的 `DSH_RACCOON_ACCESS_TOKEN`，不删除小浣熊网页端会话，也不影响桌面端自身登录），并删除 `~/.dsh/raccoon-office` 目录。若卸载时仍有网页登录在等待授权，插件会取消并关闭本地回调端口。

## 许可

[MIT](./LICENSE)
