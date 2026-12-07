// 微信小程序 envVersion：develop 开发版，trial 体验版，release 正式版。
// 接口地址与超时策略集中在 utils/api-config.js，本文件只负责发请求。
const {
  API_BASE_URL_STORAGE_KEY,
  PROD_API_BASE_URL,
  resolveBaseUrlCandidates,
  resolveRequestTimeout,
} = require('./api-config')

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

/** 开发版读取本地缓存的地址覆盖（设置后需要重新进入页面）。 */
function readBaseUrlOverride(envVersion) {
  if (envVersion !== 'develop') return ''
  try {
    const stored = wx.getStorageSync(API_BASE_URL_STORAGE_KEY)
    return typeof stored === 'string' ? stored : ''
  } catch (error) {
    return ''
  }
}

/** 本次请求可用的接口地址列表；第一个是首选地址。 */
function getApiBaseUrlCandidates() {
  const envVersion = getWechatEnvVersion()
  return resolveBaseUrlCandidates({
    envVersion,
    override: readBaseUrlOverride(envVersion),
  })
}

function getApiBaseUrl() {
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

function buildAuthHeader() {
  const header = {}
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

  return new Promise((resolve, reject) => {
    const rejectWithAttempts = (error) => {
      error.attempts = attempts.map(item => item.baseUrl)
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

function post(path, data = {}) {
  const header = Object.assign({ 'content-type': 'application/json' }, buildAuthHeader())
  const envVersion = getWechatEnvVersion()
  return requestWithFallback({
    candidates: getApiBaseUrlCandidates(),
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
  const header = buildAuthHeader()
  const envVersion = getWechatEnvVersion()
  return requestWithFallback({
    candidates: getApiBaseUrlCandidates(),
    path,
    method: 'GET',
    data,
    header,
    timeout: resolveRequestTimeout(envVersion),
  }).then(result => handleResponse(result.response, result.baseUrl))
}

function uploadFile(path, filePath, name = 'file') {
  // uploadFile 不支持自动切换候选地址（文件流不便重放），固定用首选地址。
  const header = buildAuthHeader()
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
  get,
  post,
  uploadFile,
}
