/**
 * 接口地址配置 —— 本地联调只需要改这一个文件。
 *
 * 背景：
 * 微信小程序官方限制「不允许与本机 IP（127.0.0.1 / localhost）通信」，
 * 且开发者工具在「设置 → 代理 = 系统代理」时，代理软件（Clash / Surge 等）
 * 会把 127.0.0.1 的请求当成远端域名再转发一次，形成回环并最终超时。
 * 因此 develop 环境优先使用本机的**局域网 IP**。
 *
 * 真机调试的坑：电脑换网络（例如电脑连手机热点）后，局域网网段会整体变化，
 * 硬编码单个 IP 必然有一半场景连不上。所以这里改成**候选地址列表**：
 * 首次请求前逐个短超时探活，命中后就固定用这个地址，直到地址失效再重新探测。
 *
 * 换网络 / 换电脑后 IP 会变：
 *   1. 跑 `npm run dev:host` 自动写入当前默认网卡的地址（推荐）；
 *   2. 或直接改下面的 DEV_API_BASE_URLS；
 *   3. 或在不重新编译的前提下临时覆盖：
 *      wx.setStorageSync('__devApiHost', 'http://10.1.2.3:8080')
 *      wx.removeStorageSync('__devApiHost') // 恢复候选列表
 *   4. 旧键 apiBaseUrl 仍然兼容，但只在它是「单个地址」时生效。
 *
 * 怎么查到电脑当前的局域网地址（两种网络都要查一次）：
 *   - macOS：「系统设置 → 网络 → Wi-Fi / iPhone 热点 → 详细信息」里的 IP 地址，
 *     或命令行 `ipconfig getifaddr en0`（有线网卡常见为 en1 / en6）；
 *   - Windows：`ipconfig`，看「无线局域网适配器」下的 IPv4 地址；
 *   - 手机热点场景：iOS 热点网段通常是 172.20.10.x，Android 多为 192.168.x.x，
 *     电脑在热点里的地址就是手机给电脑分配的网关内网 IP。
 *   把查到的地址拼上后端端口（默认 8080）填进 DEV_API_BASE_URLS 即可。
 */

/** 体验版 / 正式版接口（必须 HTTPS 且已配置 request 合法域名）。 */
const PROD_API_BASE_URL = 'https://www.chengliuxiang.top/api'

/** 后端默认端口，脚本与文档共用一处常量。 */
const DEV_API_PORT = 8080

/**
 * 开发版候选地址，按顺序尝试（探活命中即缓存复用）：
 * 1. 电脑连手机热点时，电脑在热点网段里的地址（iOS 热点典型网段 172.20.10.x）；
 * 2. 电脑与手机连同一 Wi-Fi 时，电脑在该 Wi-Fi 网段里的地址；
 * 3. 127.0.0.1 —— 仅当开发者工具关闭代理、且系统允许回环访问时可用；
 * 4. 10.0.2.2 —— Android 模拟器访问宿主机 localhost 的固定别名。
 *
 * 换 Wi-Fi / 换机器 / 换热点后地址会变，务必跑一次 `npm run dev:host` 重新写入。
 */
const DEV_API_BASE_URLS = [
  // 场景 A：电脑连手机热点（iOS 热点网段 172.20.10.x）。`ipconfig getifaddr en0` 得到 172.20.10.2。
  'http://172.20.10.2:8080',
  // 场景 B：电脑与手机连同一 Wi-Fi（家用网段）。`ipconfig getifaddr en0` 得到 192.168.7.96。
  'http://192.168.7.96:8080',
  // 兜底：开发者工具关闭代理时，回环地址可用。
  'http://127.0.0.1:8080',
  // 兜底：Android 模拟器访问宿主机 localhost 的固定别名。
  'http://10.0.2.2:8080',
]

/**
 * 开发版允许通过缓存临时覆盖接口地址，避免改代码 / 重新编译。
 *
 * - `__devApiHost`：新的显式覆盖键，只接受单个 http(s) 地址；
 * - `apiBaseUrl`：历史键，保持兼容（旧文档与老习惯都在用它）。
 * 显式覆盖时只认覆盖值，不会偷偷回退到别的后端（避免把请求打到错误的环境）。
 */
const DEV_API_HOST_OVERRIDE_KEY = '__devApiHost'
const API_BASE_URL_STORAGE_KEY = 'apiBaseUrl'

/** 开发版超时要短一些：候选地址不可达时尽快切下一个，而不是干等 10s。 */
const DEV_REQUEST_TIMEOUT = 5000
const PROD_REQUEST_TIMEOUT = 10000

/** 探活超时：比正常请求还短，只用来判断「这个地址是否可达」。 */
const DEV_PROBE_TIMEOUT = 1200

/** 探活路径：后端公开的健康检查，不依赖登录态。 */
const DEV_PROBE_PATH = '/health'

/** 探活结果缓存有效期：换网络后最多 5 分钟自动重新探测。 */
const DEV_PROBE_TTL = 5 * 60 * 1000

/** 全部候选都探活失败后的负缓存时长：这段时间内不再重复探活。 */
const DEV_PROBE_FAILED_TTL = 15 * 1000

/** 去掉尾部斜杠，保证拼接出 http://host:port/path。 */
function normalizeBaseUrl(value) {
  if (typeof value !== 'string') return ''
  const trimmed = value.trim()
  if (!trimmed) return ''
  return trimmed.replace(/\/+$/, '')
}

/**
 * 计算本次请求可用的接口地址列表（纯函数，便于单测）。
 *
 * @param {{ envVersion?: string, override?: string }} options
 * @returns {string[]} 至少一项；环境未知时回退正式环境
 */
function resolveBaseUrlCandidates(options) {
  const source = options || {}
  const envVersion = source.envVersion === 'develop' || source.envVersion === 'trial'
    ? source.envVersion
    : 'release'

  if (envVersion !== 'develop') {
    return [PROD_API_BASE_URL]
  }

  const override = normalizeBaseUrl(source.override)
  if (override) {
    // 显式覆盖时只认用户指定的地址，避免悄悄切到别的后端。
    return [override]
  }

  const candidates = []
  DEV_API_BASE_URLS.forEach((item) => {
    const normalized = normalizeBaseUrl(item)
    if (normalized && candidates.indexOf(normalized) === -1) candidates.push(normalized)
  })
  return candidates.length ? candidates : [PROD_API_BASE_URL]
}

/** 请求超时时间（毫秒）。 */
function resolveRequestTimeout(envVersion) {
  return envVersion === 'develop' ? DEV_REQUEST_TIMEOUT : PROD_REQUEST_TIMEOUT
}

/** 探活超时时间（毫秒）。 */
function resolveProbeTimeout(envVersion) {
  return envVersion === 'develop' ? DEV_PROBE_TIMEOUT : PROD_REQUEST_TIMEOUT
}

module.exports = {
  PROD_API_BASE_URL,
  DEV_API_BASE_URLS,
  DEV_API_PORT,
  DEV_API_HOST_OVERRIDE_KEY,
  API_BASE_URL_STORAGE_KEY,
  DEV_REQUEST_TIMEOUT,
  DEV_PROBE_TIMEOUT,
  DEV_PROBE_PATH,
  DEV_PROBE_TTL,
  DEV_PROBE_FAILED_TTL,
  normalizeBaseUrl,
  resolveBaseUrlCandidates,
  resolveRequestTimeout,
  resolveProbeTimeout,
}
