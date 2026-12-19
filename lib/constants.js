/** 固定常量：插件 id、provider id、上游地址与客户端标识。 */

export const PLUGIN_ID = 'dsh-bm-connect-raccoon'

/** 注册到 DSH 的 provider 路由 id（模型选择器中显示为「商汤小浣熊」）。 */
export const PROVIDER_ID = 'raccoon-office'
export const PROVIDER_NAME = '商汤小浣熊'

/** DSH 凭据库中的引用名（POSIX 标识符格式）。 */
export const CREDENTIAL_REF = 'DSH_RACCOON_ACCESS_TOKEN'

export const API_ORIGIN = 'https://xiaohuanxiong.com'
export const CATALOG_URL = `${API_ORIGIN}/api/web/llm/v2/model_catalog`
export const CHAT_URL = `${API_ORIGIN}/api/web/llm/v2/chat/completions`
export const GRANT_URL = `${API_ORIGIN}/api/web/desktop/v1/login/points/grant`

/** 小浣熊网页端 OAuth：浏览器授权页、授权码兑换与 refresh_token 续期地址。 */
export const WEB_AUTHORIZE_URL = `${API_ORIGIN}/code/authorize`
export const TOKEN_EXCHANGE_URL = `${API_ORIGIN}/api/web/auth/v1/login_with_authorization_code`
export const TOKEN_REFRESH_URL = `${API_ORIGIN}/api/web/auth/v1/refresh`
export const WEB_LOGIN_APP_NAME = '办公小浣熊客户端'

/** 网页端登录：等待用户完成浏览器授权的超时（5 分钟）。 */
export const WEB_LOGIN_TIMEOUT_MS = 5 * 60 * 1000

/** 距离 access_token 过期不足该值时，提前用 refresh_token 续期。 */
export const TOKEN_REFRESH_MARGIN_MS = 2 * 60 * 1000

/** 桌面端 v1.0.35 的请求头标识（模型目录、签到与对话均使用）。 */
export const CLIENT_PLATFORM = 'desktop-windows'
export const CLIENT_VERSION = 'v1.0.35'

/** 模型目录缓存时长：10 分钟。 */
export const CATALOG_TTL_MS = 10 * 60 * 1000

/** 连接测试默认超时。 */
export const TEST_TIMEOUT_MS = 45 * 1000

/** 小浣熊桌面端在本机保存登录态的相对路径。 */
export const LOCAL_AUTH_RELATIVE = ['.office-raccoon', 'agent', 'config', 'auth.json']

/** 设置页内“反代商汤”菜单的槽位 id（同时用于页内图标）。 */
export const SETTINGS_SECTION_ID = PLUGIN_ID
