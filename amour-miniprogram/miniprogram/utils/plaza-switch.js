/**
 * 恋爱广场模块总开关（小程序公共状态）。
 *
 * 设计目标：
 * 1. 后端未配置、返回非法或接口异常时一律按开启兜底，开关故障不能把广场误关掉；
 * 2. 模块级 60 秒 TTL 缓存 + in-flight 复用，Tab 显隐、列表页与详情页共享同一份结果；
 * 3. 请求失败保留上次确认值并静默返回，不抛出，不依赖 wx（可被 node 单测）。
 */

const { PLAZA_ROUTE, PROFILE_ROUTE } = require('./session-constants')

const PLAZA_SWITCH_CACHE_MS = 60 * 1000

/** 最近一次确认的开关值，初始默认开启。 */
let enabledState = true
/** 上次请求完成（成功或失败）的时间戳；0 表示尚无有效缓存。 */
let lastLoadedAt = 0
/** 在途请求 Promise，用于并发调用复用。 */
let inflight = null
/** 请求序号：强制刷新或失效缓存后，旧请求的迟到响应必须丢弃。 */
let requestSeq = 0

/**
 * 从 /gallery/switch 的业务负载推导开关值。
 *
 * 只有明确返回 enabled === false 才视为关闭；
 * 非对象、enabled 缺失或非法值（字符串、数字、null 等）一律按开启处理。
 *
 * @param {*} data 接口返回的业务负载，形如 { enabled: boolean }
 * @returns {boolean}
 */
function normalizePlazaSwitchEnabled(data) {
  if (!data || typeof data !== 'object' || Array.isArray(data)) return true
  return data.enabled !== false
}

/** 默认 fetcher：延迟 require，避免纯函数单测加载请求层。 */
function defaultFetcher() {
  // eslint-disable-next-line global-require
  const api = require('../api/plaza')
  return api.fetchPlazaSwitch()
}

function isCacheFresh(now) {
  return lastLoadedAt > 0 && now - lastLoadedAt < PLAZA_SWITCH_CACHE_MS
}

/**
 * 确保恋爱广场开关已加载，返回当前开关值。
 *
 * - 命中 60 秒缓存：直接返回缓存值，不调用 fetcher；
 * - 已有在途请求：复用同一个 Promise；
 * - force: true：作废在途请求并强制重新查询；
 * - fetcher 可注入（测试用），默认调用 api/plaza 的 fetchPlazaSwitch；
 * - 请求失败：保留上一次确认值（初始为开启），静默返回且不抛出。
 *
 * @param {{ force?: boolean, fetcher?: () => Promise<{ enabled?: boolean } | unknown> }} [options]
 * @returns {Promise<boolean>} true 表示开启，false 表示关闭
 */
function ensurePlazaSwitch(options) {
  const opts = options || {}
  const force = opts.force === true
  const fetcher = typeof opts.fetcher === 'function' ? opts.fetcher : defaultFetcher
  if (!force && isCacheFresh(Date.now())) {
    return Promise.resolve(enabledState)
  }
  if (!force && inflight) {
    return inflight
  }
  if (force) {
    requestSeq += 1
    inflight = null
  }
  const currentSeq = ++requestSeq
  const promise = Promise.resolve()
    .then(() => fetcher())
    .then((data) => {
      if (currentSeq !== requestSeq) return enabledState
      enabledState = normalizePlazaSwitchEnabled(data)
      lastLoadedAt = Date.now()
      return enabledState
    })
    .catch(() => {
      if (currentSeq !== requestSeq) return enabledState
      // 请求失败保留上次值，不抛出；刷新时间戳避免每次调用都等待失败请求。
      lastLoadedAt = Date.now()
      return enabledState
    })
    .finally(() => {
      if (inflight === promise) {
        inflight = null
      }
    })
  inflight = promise
  return promise
}

/** 同步读取当前缓存的开关值；尚未拉取过时返回 true（默认开启）。 */
function getPlazaSwitchEnabled() {
  return enabledState
}

/** 开关是否已经完成过一次查询（成功或失败兜底后均为 true），供守卫判断是否需要等待。 */
function isPlazaSwitchLoaded() {
  return lastLoadedAt > 0
}

/**
 * 公开兜底落点：默认落「恋爱广场」；总开关关闭时落「我的」，
 * 避免权限缺失 / 主动放弃 / 冷启动时把用户送进已关闭的广场模块。
 *
 * @returns {string} 小程序页面路由
 */
function resolvePublicFallbackRoute() {
  return getPlazaSwitchEnabled() ? PLAZA_ROUTE : PROFILE_ROUTE
}

/**
 * 仅供测试：直接设置当前开关值，并标记为刚加载过，
 * 避免同一用例内的 ensurePlazaSwitch 立即用请求结果覆盖测试设定。
 */
function setPlazaSwitchEnabledForTests(enabled) {
  enabledState = enabled !== false
  lastLoadedAt = Date.now()
  requestSeq += 1
  inflight = null
}

/**
 * 清空开关缓存并作废在途请求，下次 ensurePlazaSwitch() 会重新查询。
 * 不修改当前值，直到新结果返回或请求失败继续沿用。
 */
function invalidatePlazaSwitchCache() {
  lastLoadedAt = 0
  requestSeq += 1
  inflight = null
}

module.exports = {
  PLAZA_SWITCH_CACHE_MS,
  normalizePlazaSwitchEnabled,
  ensurePlazaSwitch,
  getPlazaSwitchEnabled,
  isPlazaSwitchLoaded,
  resolvePublicFallbackRoute,
  invalidatePlazaSwitchCache,
  setPlazaSwitchEnabledForTests,
}
