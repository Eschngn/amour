/**
 * 管理员控制台共用展示 / 错误文案工具（纯函数，无 wx 依赖）。
 *
 * 与 Web 端展示口径保持一致，供数据看板、空间审核、空间管理、操作日志页面复用：
 * - 空值统一显示为 `—`；
 * - 千分位数字、百分比、数据变化率；
 * - ISO 日期 / 日期时间显示；
 * - 状态 / 客户端类型 / 请求方法等中文标签；
 * - ApiError 语义下的错误文案（401 登录失效、403 无权限、网络错误）。
 */

const EMPTY_VALUE = '—'

/** 去掉首尾空白；null / undefined / 非字符串 / 空串 → 空字符串。 */
function normalizeAdminText(value) {
  if (value === null || value === undefined) return ''
  if (typeof value === 'string') return value.trim()
  if (typeof value === 'number' || typeof value === 'boolean') return String(value)
  return ''
}

/** 纯文本展示：空值显示 `—`。 */
function formatAdminText(value) {
  const text = normalizeAdminText(value)
  return text || EMPTY_VALUE
}

/** 千分位数字：null / undefined / '' / 非有限数 → `—`。 */
function formatAdminNumber(value, decimals = 0) {
  if (value === null || value === undefined || value === '') return EMPTY_VALUE
  const numberValue = Number(value)
  if (!Number.isFinite(numberValue)) return EMPTY_VALUE
  const digits = Number.isInteger(decimals) && decimals > 0 ? Math.min(decimals, 6) : 0
  try {
    return numberValue.toLocaleString('zh-CN', {
      minimumFractionDigits: digits,
      maximumFractionDigits: digits,
    })
  } catch (error) {
    return numberValue.toFixed(digits)
  }
}

/** 百分比：后端已按 0–100 返回（例如 12.5 → `12.5%`），空值 → `—`。 */
function formatAdminPercent(value, decimals = 1) {
  if (value === null || value === undefined || value === '') return EMPTY_VALUE
  const numberValue = Number(value)
  if (!Number.isFinite(numberValue)) return EMPTY_VALUE
  const digits = Number.isInteger(decimals) && decimals >= 0 ? Math.min(decimals, 6) : 1
  let text = numberValue.toFixed(digits)
  if (digits > 0) text = text.replace(/\.?0+$/, '')
  return `${text}%`
}

/** 大数简写：12345 → `1.23 万`；小于 1 万保持千分位。 */
function formatAdminCountShort(value) {
  if (value === null || value === undefined || value === '') return EMPTY_VALUE
  const numberValue = Number(value)
  if (!Number.isFinite(numberValue)) return EMPTY_VALUE
  if (Math.abs(numberValue) < 10000) return formatAdminNumber(numberValue)
  return `${formatAdminNumber(numberValue / 10000, 2)} 万`
}

/** 毫秒时长：操作日志 durationMs。 */
function formatAdminDurationMs(value) {
  if (value === null || value === undefined || value === '') return EMPTY_VALUE
  const numberValue = Number(value)
  if (!Number.isFinite(numberValue)) return EMPTY_VALUE
  if (numberValue < 1000) return `${Math.round(numberValue)} ms`
  return `${formatAdminNumber(numberValue / 1000, 2)} s`
}

/** 把 ISO 字符串 / 时间戳 / Date 解析成 Date；无效返回 null。 */
function parseAdminDate(value) {
  if (value === null || value === undefined || value === '') return null
  if (value instanceof Date) return Number.isNaN(value.getTime()) ? null : value
  if (typeof value === 'number') {
    const date = new Date(value)
    return Number.isNaN(date.getTime()) ? null : date
  }
  if (typeof value !== 'string') return null
  const text = value.trim()
  if (!text) return null
  // `2026-01-02 03:04:05` 在 iOS 上不能被 Date 正确解析，统一成 ISO 形式。
  const normalized = text.indexOf('T') !== -1
    ? text
    : `${text.replace(' ', 'T')}`
  const date = new Date(normalized)
  if (Number.isNaN(date.getTime())) return null
  return date
}

function pad2(value) {
  return String(value).padStart(2, '0')
}

/** 日期显示：`YYYY-MM-DD`；空值 / 无效 → `—`。 */
function formatAdminDate(value) {
  const date = parseAdminDate(value)
  if (!date) return EMPTY_VALUE
  return `${date.getFullYear()}-${pad2(date.getMonth() + 1)}-${pad2(date.getDate())}`
}

/** 日期时间显示：`YYYY-MM-DD HH:mm:ss`；空值 / 无效 → `—`。 */
function formatAdminDateTime(value) {
  const date = parseAdminDate(value)
  if (!date) return EMPTY_VALUE
  const day = `${date.getFullYear()}-${pad2(date.getMonth() + 1)}-${pad2(date.getDate())}`
  return `${day} ${pad2(date.getHours())}:${pad2(date.getMinutes())}:${pad2(date.getSeconds())}`
}

/** 日期范围：`start 至 end`；缺一端时只显示有值的一端。 */
function formatAdminDateRange(startDate, endDate) {
  const start = normalizeAdminText(startDate)
  const end = normalizeAdminText(endDate)
  if (!start && !end) return EMPTY_VALUE
  if (start && end) return `${start} 至 ${end}`
  return start || end
}

/** 变化率方向：'up' | 'down' | 'flat' | 'none'。 */
function adminChangeDirection(rate) {
  if (rate === null || rate === undefined || rate === '') return 'none'
  const numberValue = Number(rate)
  if (!Number.isFinite(numberValue)) return 'none'
  if (numberValue > 0) return 'up'
  if (numberValue < 0) return 'down'
  return 'flat'
}

/** 变化率展示：`+12.5%` / `-3%` / `持平` / `—`。 */
function formatAdminChangeRate(rate) {
  const direction = adminChangeDirection(rate)
  if (direction === 'none') return EMPTY_VALUE
  if (direction === 'flat') return '持平'
  const numberValue = Number(rate)
  const sign = numberValue > 0 ? '+' : '-'
  return `${sign}${formatAdminPercent(Math.abs(numberValue), 1)}`
}

/** 仅接受有限数字；null / undefined / '' / 非数字 → null（对齐 Web toFiniteNumberOrNull）。 */
function toFiniteNumberOrNull(value) {
  if (value === null || value === undefined || value === '') return null
  if (typeof value === 'boolean') return null
  const numberValue = Number(value)
  return Number.isFinite(numberValue) ? numberValue : null
}

/**
 * 与上一等长时段对比的说明（口径对齐 Web `amour-vue3/src/utils/activityCopy.js` 的 describeComparison）：
 * - 变化率为 null / 缺失：
 *   - 上一时段明确为 0 → “上一时段暂无访问”，不附 detail；
 *   - 上一时段缺失或不为 0（对比数据缺失）→ “暂无对比数据”，不附 detail；
 * - 有变化率但上一时段绝对值缺失 → 只展示方向文案，不附 detail；
 * - 其余（含持平）→ 方向文案 + “上一时段 N 单位”。
 */
function describeAdminComparison(rate, previousValue, unit = '次') {
  const direction = adminChangeDirection(rate)
  const previous = toFiniteNumberOrNull(previousValue)
  if (direction === 'none') {
    return {
      direction,
      tone: 'neutral',
      text: previous === 0 ? '上一时段暂无访问' : '暂无对比数据',
      detail: '',
    }
  }
  const text = direction === 'up'
    ? `比上一时段增加 ${formatAdminPercent(Math.abs(Number(rate)), 1)}`
    : direction === 'down'
      ? `比上一时段减少 ${formatAdminPercent(Math.abs(Number(rate)), 1)}`
      : '与上一时段持平'
  return {
    direction,
    tone: direction === 'up' ? 'up' : direction === 'down' ? 'down' : 'neutral',
    text,
    detail: previous === null ? '' : `上一时段 ${formatAdminNumber(previous)} ${unit}`,
  }
}

/** 登录端类型标签（与 Web 操作日志一致）。 */
const ADMIN_CLIENT_TYPE_LABELS = Object.freeze({
  web: 'Web端',
  miniprogram: '微信小程序端',
})

function formatAdminClientType(clientType) {
  const key = normalizeAdminText(clientType).toLowerCase()
  if (!key) return '未知'
  return ADMIN_CLIENT_TYPE_LABELS[key] || key
}

/** HTTP 方法：统一大写；空值显示 `—`。 */
function formatAdminHttpMethod(method) {
  const text = normalizeAdminText(method).toUpperCase()
  return text || EMPTY_VALUE
}

/** HTTP 状态是否按成功处理（2xx / 3xx），与 Web 操作日志一致。 */
function isAdminSuccessHttpStatus(status) {
  const numberValue = Number(status)
  return Number.isFinite(numberValue) && numberValue >= 200 && numberValue < 400
}

/** 时间区间快捷选项（数据看板活动趋势 / 与 Web 一致的时间显示）。 */
function formatAdminTimezoneLabel(timezone) {
  const zone = normalizeAdminText(timezone)
  if (!zone || zone === 'Asia/Shanghai') return '北京时间'
  return zone
}

/**
 * 把错误转换为适合页面内提示的文案（不吞掉 ApiError 的 message）。
 *
 * - ApiError / Error 带 message：优先显示 message（后端业务错误原文）；
 * - 401：登录已失效，请重新登录；
 * - 403：没有权限执行该操作（非管理员访问管理员接口时的语义）;
 * - 网络错误（isNetworkError 或 errMsg 含 timeout / network）：网络异常，请检查网络后重试；
 * - 其它：fallback。
 */
function describeAdminError(error, fallback = '操作失败，请稍后重试') {
  if (!error) return fallback
  const statusCode = Number(error.statusCode) || 0
  if (statusCode === 401 || error.errorCode === '20002') {
    return '登录已失效，请重新登录'
  }
  if (statusCode === 403) {
    return '没有权限执行该操作'
  }
  const message = typeof error.message === 'string' ? error.message.trim() : ''
  const code = normalizeAdminText(error.errorCode)
  if (code === '403' || code === '40300') return '没有权限执行该操作'
  if (code === '401' || code === '40100') return '登录已失效，请重新登录'
  if (error.isNetworkError === true) {
    return '网络异常，请检查网络后重试'
  }
  if (message) {
    if (/timeout|request:fail|network|网络/i.test(message) && !error.statusCode) {
      return '网络异常，请检查网络后重试'
    }
    return message
  }
  return fallback
}

/** 管理员页面通用状态文案（加载 / 空 / 错误）。 */
const ADMIN_PAGE_COPY = Object.freeze({
  loading: '加载中…',
  empty: '暂无数据',
  loadFailed: '加载失败，请稍后重试',
  forbidden: '该页面仅平台管理员可访问',
  sessionExpired: '登录已失效，请重新登录',
})

module.exports = {
  EMPTY_VALUE,
  ADMIN_CLIENT_TYPE_LABELS,
  ADMIN_PAGE_COPY,
  normalizeAdminText,
  formatAdminText,
  formatAdminNumber,
  formatAdminPercent,
  formatAdminCountShort,
  formatAdminDurationMs,
  parseAdminDate,
  formatAdminDate,
  formatAdminDateTime,
  formatAdminDateRange,
  adminChangeDirection,
  formatAdminChangeRate,
  describeAdminComparison,
  formatAdminClientType,
  formatAdminHttpMethod,
  isAdminSuccessHttpStatus,
  formatAdminTimezoneLabel,
  describeAdminError,
  // 兼容 Web 命名（页面任务可直接使用短别名）
  formatCount: formatAdminNumber,
  formatPercentValue: formatAdminPercent,
  formatTextOrDash: formatAdminText,
  describeComparison: describeAdminComparison,
}
