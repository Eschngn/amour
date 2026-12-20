// 微信小程序 envVersion：develop 开发版，trial 体验版，release 正式版。
// 接口地址与超时策略集中在 utils/api-config.js，本文件只负责发请求。
const {
  API_BASE_URL_STORAGE_KEY,
  DEV_API_HOST_OVERRIDE_KEY,
  DEV_PROBE_FAILED_TTL,
  DEV_PROBE_PATH,
  DEV_PROBE_TTL,
  PROD_API_BASE_URL,
  resolveBaseUrlCandidates,
  resolveProbeTimeout,
  resolveRequestTimeout,
} = require('./api-config')

// 与后端约定的请求端标识，所有实际网络请求（含探活与上传）都必须携带。
const CLIENT_TYPE_HEADER = 'X-Client-Type'
const CLIENT_TYPE = 'miniprogram'

function getWechatEnvVersion() {
  try {
    const accountInfo = wx.getAccountInfoSync()
    const envVersion = accountInfo && accountInfo.miniProgram && accountInfo.miniProgram.envVersion
    if (envVersion === 'develop' || envVersion === 'trial' || envVersion === 'release') return envVersion
  } catch (error) {
    // 兼容旧版本基础库或非微信运行环境，回退到正式环境。
  }
  return 'release'
}

/**
 * 开发版读取本地缓存的地址覆盖。
 *
 * 支持两个键，换网络时不用重新编译：
 * - `__devApiHost`（推荐）：单个 http(s) 地址，立即生效；
 * - `apiBaseUrl`（兼容旧文档）：同上，优先级低于 `__devApiHost`。
 */
function readBaseUrlOverride(envVersion) {
  if (envVersion !== 'develop') return ''
  const keys = [DEV_API_HOST_OVERRIDE_KEY, API_BASE_URL_STORAGE_KEY]
  for (let i = 0; i < keys.length; i += 1) {
    try {
      const stored = wx.getStorageSync(keys[i])
      if (typeof stored === 'string' && stored.trim()) return stored
    } catch (error) {
      // 读取失败按「没有覆盖」处理，继续用候选列表。
    }
  }
  return ''
}

/** 本次请求可用的接口地址列表；第一个是首选地址。 */
function getApiBaseUrlCandidates() {
  const envVersion = getWechatEnvVersion()
  return resolveBaseUrlCandidates({
    envVersion,
    override: readBaseUrlOverride(envVersion),
  })
}

/**
 * 探活成功的地址缓存。
 *
 * 缓存是请求层的模块级状态：整个小程序生命周期只探一次，
 * 换网络后由 TTL 兜底重新探测，用户也可以在开发者工具里清缓存手动触发。
 */
let probedBaseUrl = ''
let probedAt = 0
/**
 * 全部候选都探活失败的时间戳。
 *
 * 后端没启动时，如果每次请求都先把候选轮流探一遍，用户要白等好几秒才看到错误。
 * 这里做个短时负缓存：15 秒内不再重复探活，直接用默认项发真实请求，
 * 让页面尽快展示错误提示（真实请求自身仍带候选回退）。
 */
let probeFailedAt = 0

function resetProbedBaseUrl() {
  probedBaseUrl = ''
  probedAt = 0
  probeFailedAt = 0
}

function isProbeCacheFresh() {
  return Boolean(probedBaseUrl) && Date.now() - probedAt < DEV_PROBE_TTL
}

/**
 * 短超时探活单个候选地址。
 *
 * 判定标准（宽松一点，避免把「后端活着但接口 404」误判为不可达）：
 * 只要拿到任意 HTTP 响应就算可达；只有连接层失败 / 超时才继续试下一个。
 * `/health` 不存在时后端会回 404，这同样说明「这个地址能连到后端」。
 */
function probeBaseUrl(baseUrl, timeout) {
  return new Promise((resolve) => {
    wx.request({
      url: `${baseUrl}${DEV_PROBE_PATH}`,
      method: 'GET',
      timeout,
      header: { [CLIENT_TYPE_HEADER]: CLIENT_TYPE },
      success: (response) => {
        const statusCode = (response && response.statusCode) || 0
        // 网关层 5xx 说明是代理挡在前面，真身没通，继续试下一个。
        resolve(GATEWAY_STATUS_CODES.indexOf(statusCode) === -1 && statusCode > 0)
      },
      fail: () => resolve(false),
    })
  })
}

/**
 * 首次请求前按顺序探活候选地址，命中后缓存复用。
 *
 * 返回 { baseUrl, probed }：
 * - probed=true 表示探测命中了某个地址（后续请求直接用它发真实请求）；
 * - probed=false 表示全部不可达，回退到候选列表的第一项（默认项），
 *   由真实请求把更具体的失败原因暴露给页面。
 */
function resolveProbedBaseUrl(candidates, envVersion) {
  if (envVersion !== 'develop' || candidates.length <= 1) {
    return Promise.resolve({ baseUrl: candidates[0] || PROD_API_BASE_URL, probed: false })
  }

  const cached = isProbeCacheFresh() && candidates.indexOf(probedBaseUrl) !== -1
  if (cached) return Promise.resolve({ baseUrl: probedBaseUrl, probed: true })

  // 刚确认过全都不可达：别再探一遍，直接用默认项发请求，尽快暴露真实错误。
  if (probeFailedAt && Date.now() - probeFailedAt < DEV_PROBE_FAILED_TTL) {
    return Promise.resolve({ baseUrl: candidates[0], probed: false })
  }

  const probeTimeout = resolveProbeTimeout(envVersion)
  const tryProbe = index => {
    if (index >= candidates.length) {
      probeFailedAt = Date.now()
      return Promise.resolve({ baseUrl: candidates[0], probed: false })
    }
    const baseUrl = candidates[index]
    return probeBaseUrl(baseUrl, probeTimeout).then((ok) => {
      if (!ok) return tryProbe(index + 1)
      probedBaseUrl = baseUrl
      probedAt = Date.now()
      return { baseUrl, probed: true }
    })
  }
  return tryProbe(0)
}

function getApiBaseUrl() {
  if (probedBaseUrl) return probedBaseUrl
  return getApiBaseUrlCandidates()[0] || PROD_API_BASE_URL
}

class ApiError extends Error {
  constructor(message, statusCode, errorCode) {
    super(message)
    this.name = 'ApiError'
    this.statusCode = statusCode
    this.errorCode = errorCode || ''
  }
}

function clearStoredAuth() {
  // 认证模块负责同时清理 token、用户资料和校验缓存。
  // 使用延迟 require 避免 request.js 与 auth.js 初始化时互相依赖。
  const auth = require('./auth')
  if (auth && typeof auth.clearAuth === 'function') {
    auth.clearAuth()
    return
  }
  wx.removeStorageSync('amour_token')
  wx.removeStorageSync('amour_username')
  wx.removeStorageSync('amour_display_name')
  wx.removeStorageSync('amour_avatar')
  wx.removeStorageSync('amour_email')
  wx.removeStorageSync('amour_password_set')
}

function parseResponseBody(data) {
  if (typeof data !== 'string') return data
  try {
    return JSON.parse(data)
  } catch (error) {
    return null
  }
}

function buildRequestHeader() {
  const header = { [CLIENT_TYPE_HEADER]: CLIENT_TYPE }
  const token = wx.getStorageSync('amour_token')
  if (typeof token === 'string' && token.trim()) {
    const normalizedToken = token.trim()
    header.Authorization = /^bearer\s+/i.test(normalizedToken)
      ? normalizedToken
      : `Bearer ${normalizedToken}`
  }
  return header
}

/** 连接层面的失败（没拿到 HTTP 响应），值得换下一个候选地址重试。 */
function isRetryableTransportError(error) {
  const message = (error && (error.errMsg || error.message)) || ''
  // 4xx/5xx 已经拿到响应，不换地址；只有网络层失败才切换。
  return /request:fail|timeout|ERR_|网络/i.test(message)
}

/**
 * 网关层的 5xx：看起来是「拿到了 HTTP 响应」，实际根本没到业务后端。
 *
 * 典型场景：开发者工具「代理 = 系统代理」时，Clash / Surge 之类会把局域网请求
 * 也过一遍代理；目标地址已失效（换 Wi-Fi 后 IP 变了）时代理直接回 502 / 503，
 * 而不是连接失败。此时若按「拿到响应就不切换」处理，用户看到的就是一个
 * 没有任何业务含义的 503 页面，而候选里的 127.0.0.1 其实是通的。
 *
 * 这些响应一定不是后端业务返回的（后端业务错误都是 200 + success:false），
 * 所以可以安全地当作「该地址不可用」继续尝试下一个候选。
 */
const GATEWAY_STATUS_CODES = [502, 503, 504]

function isGatewayErrorResponse(response) {
  if (!response || GATEWAY_STATUS_CODES.indexOf(response.statusCode) === -1) return false
  // 后端业务响应一定是 JSON 且带 success 字段；带这个字段说明是真实业务错误，
  // 不能因为状态码是 5xx 就当成地址不可用。
  const body = parseResponseBody(response.data)
  return !(body && typeof body === 'object' && 'success' in body)
}

/**
 * 开发版网络失败提示：告诉用户「打了哪些地址、该去改哪个文件」。
 *
 * 只在 develop 生效，正式/体验环境不会拼这段文字。
 */
function buildDevNetworkHint(attempts) {
  if (!Array.isArray(attempts) || !attempts.length) return ''
  return `已尝试接口地址：${attempts.join('、')}。请确认：① 后端已启动并监听 0.0.0.0:8080；`
    + '② 开发者工具勾选了「不校验合法域名」；③ 手机与电脑在同一网段。'
    + '换网络后可执行 wx.setStorageSync(\'__devApiHost\', \'http://你的IP:8080\') 临时切换。'
}

/** 把 wx.request 的 fail 统一成 Error，附带目标地址方便排查。 */
function createTransportError(error, baseUrl) {
  const errMsg = (error && error.errMsg) || '网络请求失败'
  const wrapped = new Error(errMsg)
  wrapped.name = 'NetworkError'
  wrapped.baseUrl = baseUrl
  wrapped.isNetworkError = true
  return wrapped
}

/** 网关返回 5xx（代理 / 反向代理不可达）：语义上等同连接失败，可换地址重试。 */
function createGatewayError(response, baseUrl) {
  const statusCode = (response && response.statusCode) || 0
  const wrapped = new Error(`请求失败（${statusCode}）`)
  wrapped.name = 'NetworkError'
  wrapped.statusCode = statusCode
  wrapped.baseUrl = baseUrl
  wrapped.isNetworkError = true
  return wrapped
}

/**
 * 依次尝试候选地址：
 * - 拿到业务 HTTP 响应（2xx 或带 success 字段的 4xx/5xx）就停止切换，交给业务处理；
 * - 连接层失败、或网关层 5xx（502/503/504）才切下一个；
 * - 全部失败时抛最后一个错误，并附带实际尝试过的地址。
 */
function requestWithFallback(options) {
  const candidates = options.candidates
  const timeout = options.timeout
  const attempts = []
  // 探活命中的地址是「当时」可达；请求过程中换网络（例如热点断开）会让它失效，
  // 这时清掉缓存，下一次请求重新探测，而不是每次都先打一个必然失败的地址。
  const rememberFailure = (baseUrl) => {
    if (baseUrl && baseUrl === probedBaseUrl) resetProbedBaseUrl()
  }

  return new Promise((resolve, reject) => {
    const rejectWithAttempts = (error) => {
      error.attempts = attempts.map(item => item.baseUrl)
      // 开发版把「已尝试的地址」写进错误信息：真机连不上时，页面与 vConsole 里
      // 能直接看到打了哪些地址，不用再猜是哪一层没通。
      if (getWechatEnvVersion() === 'develop') {
        error.devHint = buildDevNetworkHint(error.attempts)
      }
      reject(error)
    }
    const tryAt = (index) => {
      if (index >= candidates.length) {
        const last = attempts[attempts.length - 1]
        rejectWithAttempts(last ? last.error : new Error('没有可用的接口地址'))
        return
      }
      const baseUrl = candidates[index]
      wx.request({
        url: `${baseUrl}${options.path}`,
        method: options.method,
        data: options.data,
        timeout,
        header: options.header,
        success(response) {
          if (!isGatewayErrorResponse(response)) {
            resolve({ response, baseUrl })
            return
          }
          // 网关层 5xx：这个地址不可用，换下一个候选继续试。
          rememberFailure(baseUrl)
          attempts.push({ baseUrl, error: createGatewayError(response, baseUrl) })
          if (index + 1 < candidates.length) {
            tryAt(index + 1)
            return
          }
          // 候选都试完了：按网络失败上报，页面走「网络不稳定，请重试」，
          // 而不是把一个没有业务含义的网关状态码丢给用户。
          rejectWithAttempts(attempts[attempts.length - 1].error)
        },
        fail(error) {
          rememberFailure(baseUrl)
          attempts.push({ baseUrl, error: createTransportError(error, baseUrl) })
          if (isRetryableTransportError(error) && index + 1 < candidates.length) {
            tryAt(index + 1)
            return
          }
          rejectWithAttempts(attempts[attempts.length - 1].error)
        },
      })
    }
    tryAt(0)
  })
}

function handleResponse(response, baseUrl) {
  const body = response.data
  if (response.statusCode >= 200 && response.statusCode < 300 && body && body.success) {
    return body.data
  }
  const errorCode = body && body.errorCode
  if (response.statusCode === 401 || errorCode === '20002') clearStoredAuth()
  const error = new ApiError(
    (body && body.message) || `请求失败（${response.statusCode}）`,
    response.statusCode,
    errorCode,
  )
  error.baseUrl = baseUrl
  throw error
}

/**
 * 探活后发出真实请求。
 *
 * 只有「开发版 + 多个候选 + 还没有可信结果」才需要真的探活；
 * 其它情况（正式/体验环境、显式覆盖地址、已有缓存）必须**同步**直接发请求，
 * 不能平白多一个微任务跳转：页面卸载判断、并发去重都依赖请求立刻发出。
 *
 * 探活命中时把它排在候选第一位，其余候选继续作为回退；
 * 全部不可达时用默认项（候选第一项）发请求，让页面拿到可定位的错误。
 */
function requestWithProbe(options) {
  const envVersion = getWechatEnvVersion()
  const candidates = getApiBaseUrlCandidates()

  if (envVersion !== 'develop' || candidates.length <= 1) {
    return requestWithFallback(Object.assign({}, options, { candidates }))
  }

  const cached = isProbeCacheFresh() && candidates.indexOf(probedBaseUrl) !== -1
  const recentlyFailed = probeFailedAt && Date.now() - probeFailedAt < DEV_PROBE_FAILED_TTL
  if (cached || recentlyFailed) {
    const ordered = cached
      ? [probedBaseUrl].concat(candidates.filter(item => item !== probedBaseUrl))
      : candidates
    return requestWithFallback(Object.assign({}, options, { candidates: ordered }))
  }

  return resolveProbedBaseUrl(candidates, envVersion).then(({ baseUrl, probed }) => {
    const ordered = probed
      ? [baseUrl].concat(candidates.filter(item => item !== baseUrl))
      : candidates
    return requestWithFallback(Object.assign({}, options, { candidates: ordered }))
  })
}

function post(path, data = {}) {
  const header = Object.assign({ 'content-type': 'application/json' }, buildRequestHeader())
  const envVersion = getWechatEnvVersion()
  return requestWithProbe({
    path,
    method: 'POST',
    data,
    header,
    timeout: resolveRequestTimeout(envVersion),
  }).then(result => handleResponse(result.response, result.baseUrl))
}

/**
 * GET 请求。
 *
 * 后端的查询接口（例如 /space/review/status）只接受 GET；
 * 需要 query 参数时直接拼进 path（与现有 /message/page 的调用方式一致）。
 */
function get(path, data = {}) {
  const header = buildRequestHeader()
  const envVersion = getWechatEnvVersion()
  return requestWithProbe({
    path,
    method: 'GET',
    data,
    header,
    timeout: resolveRequestTimeout(envVersion),
  }).then(result => handleResponse(result.response, result.baseUrl))
}

function uploadFile(path, filePath, name = 'file') {
  // uploadFile 不支持自动切换候选地址（文件流不便重放），固定用首选地址。
  const header = buildRequestHeader()
  const baseUrl = getApiBaseUrl()
  return new Promise((resolve, reject) => {
    wx.uploadFile({
      url: `${baseUrl}${path}`,
      filePath,
      name,
      header,
      success(response) {
        const body = parseResponseBody(response.data)
        if (response.statusCode >= 200 && response.statusCode < 300 && body && body.success) {
          resolve(body.data)
          return
        }
        const errorCode = body && body.errorCode
        if (response.statusCode === 401 || errorCode === '20002') clearStoredAuth()
        reject(new ApiError(
          (body && body.message) || `请求失败（${response.statusCode}）`,
          response.statusCode,
          errorCode,
        ))
      },
      fail(error) {
        reject(createTransportError({ errMsg: error && error.errMsg ? error.errMsg : '头像上传失败' }, baseUrl))
      },
    })
  })
}

module.exports = {
  ApiError,
  getApiBaseUrl,
  getApiBaseUrlCandidates,
  resetProbedBaseUrl,
  get,
  post,
  uploadFile,
}
