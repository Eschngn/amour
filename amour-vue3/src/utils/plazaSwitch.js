import { computed, ref } from 'vue'

/**
 * 恋爱广场模块总开关（前台公共状态）。
 *
 * 设计目标：
 * 1. 后台未配置、配置非法或接口异常时一律按开启兜底，开关故障不能把广场误关掉。
 * 2. 模块级缓存 60 秒并复用在途请求，路由守卫、顶栏与广场页共享同一份结果，
 *    不会因为每次路由跳转都重复请求。
 * 3. 请求失败时保留上一次确认过的值并静默返回，不清空、不抛出。
 */

const PLAZA_SWITCH_CACHE_MS = 60 * 1000

/** 最近一次确认的开关值，初始默认开启。 */
const enabledState = ref(true)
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
 * @param {*} data 接口响应中的业务负载，形如 { enabled: boolean }
 * @returns {boolean}
 */
export function normalizePlazaSwitchEnabled(data) {
  if (!data || typeof data !== 'object') return true
  return data.enabled !== false
}

async function requestPlazaSwitch() {
  // 动态引入避免纯函数在 Node 单测环境解析 Vite 的 @ 别名与浏览器请求模块。
  const { fetchPlazaSwitch } = await import('../api/gallery.js')
  return fetchPlazaSwitch()
}

function isCacheFresh(now) {
  return lastLoadedAt > 0 && now - lastLoadedAt < PLAZA_SWITCH_CACHE_MS
}

/**
 * 确保恋爱广场开关已加载，返回当前开关值。
 *
 * - 命中 60 秒缓存：直接返回缓存值，不发请求；
 * - 已有在途请求：复用同一个 Promise；
 * - force: true：作废在途请求并强制重新查询；
 * - 请求失败：保留上一次确认值（初始为开启），静默返回且不抛出。
 *
 * @param {{ force?: boolean }} [options]
 * @returns {Promise<boolean>} true 表示开启，false 表示关闭
 */
export function ensurePlazaSwitch(options = {}) {
  const force = options?.force === true
  if (!force && isCacheFresh(Date.now())) {
    return Promise.resolve(enabledState.value)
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
    .then(() => requestPlazaSwitch())
    .then((response) => {
      if (currentSeq !== requestSeq) return enabledState.value
      const body = response?.data
      if (body && body.success === false) {
        // 业务失败不算有效结果：保留上次值，同样进入冷却避免频繁重试。
        lastLoadedAt = Date.now()
        return enabledState.value
      }
      enabledState.value = normalizePlazaSwitchEnabled(body?.data)
      lastLoadedAt = Date.now()
      return enabledState.value
    })
    .catch(() => {
      if (currentSeq !== requestSeq) return enabledState.value
      // 网络异常保留上次缓存值，不抛出；刷新时间戳避免每次导航都等待失败请求。
      lastLoadedAt = Date.now()
      return enabledState.value
    })
    .finally(() => {
      if (inflight === promise) {
        inflight = null
      }
    })
  inflight = promise
  return promise
}

/** 只读的当前开关值，供模板 v-if 与页面关闭态使用。 */
export const plazaEnabled = computed(() => enabledState.value)

/**
 * 清空开关缓存并作废在途请求，下次 ensurePlazaSwitch() 会重新查询。
 * 供管理台保存开关后或调试时备用。
 */
export function invalidatePlazaSwitchCache() {
  lastLoadedAt = 0
  requestSeq += 1
  inflight = null
}
