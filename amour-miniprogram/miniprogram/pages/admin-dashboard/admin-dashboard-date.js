/**
 * 数据看板页内纯日期工具（无 wx / 网络依赖）。
 *
 * 口径与 Web 端活动趋势保持一致：
 * - “今天”按北京时间（Asia/Shanghai）自然日计算，不能直接取 UTC 的 yyyy-MM-dd；
 * - 日期键统一为 yyyy-MM-dd，区间含起止两天；
 * - 自定义范围校验顺序：必填 → 合法日期 → 开始不晚于结束 → 结束不晚于今天 → 跨度不超过 maxRangeDays；
 * - maxRangeDays 由活动趋势接口返回，缺省回退 90 天。
 */

const TIME_ZONE = 'Asia/Shanghai'
const DEFAULT_MAX_RANGE_DAYS = 90
const DAY_MS = 24 * 60 * 60 * 1000

const DATE_KEY_PATTERN = /^(\d{4})-(\d{2})-(\d{2})$/
const WEEKDAY_LABELS = Object.freeze(['周日', '周一', '周二', '周三', '周四', '周五', '周六'])

/** 日期快捷预设；custom 只切换模式，不直接发请求。 */
const ACTIVITY_PRESETS = Object.freeze([
  Object.freeze({ key: '7d', label: '近 7 天', days: 7 }),
  Object.freeze({ key: '30d', label: '近 30 天', days: 30 }),
  Object.freeze({ key: 'custom', label: '自定义日期', days: 0 }),
])

function pad2(value) {
  return String(value).padStart(2, '0')
}

function trimText(value) {
  return typeof value === 'string' ? value.trim() : ''
}

/** 解析 yyyy-MM-dd：格式或真实日期不合法（如 2026-02-30）返回 null。 */
function parseDateKey(value) {
  const text = trimText(value)
  if (!text) return null
  const match = DATE_KEY_PATTERN.exec(text)
  if (!match) return null
  const year = Number(match[1])
  const month = Number(match[2])
  const day = Number(match[3])
  const time = Date.UTC(year, month - 1, day)
  const date = new Date(time)
  if (date.getUTCFullYear() !== year || date.getUTCMonth() !== month - 1 || date.getUTCDate() !== day) {
    return null
  }
  return { year, month, day, time }
}

/** 是否是合法的 yyyy-MM-dd 日期键。 */
function isValidDateKey(value) {
  return Boolean(parseDateKey(value))
}

/** 把 Date 格式化为本地日期的 yyyy-MM-dd（仅用于不需要指定时区的场景）。 */
function toDateKey(date) {
  if (!(date instanceof Date) || Number.isNaN(date.getTime())) return ''
  return `${date.getFullYear()}-${pad2(date.getMonth() + 1)}-${pad2(date.getDate())}`
}

/**
 * 北京时间“今天”的日期键。
 *
 * 优先用 Intl 按 Asia/Shanghai 取年月日；运行环境缺少时区数据时回退到固定 UTC+8
 * （中国无夏令时，历史上也不使用夏令时）。不能直接用 Date#toISOString 的 UTC 日期，
 * 否则北京时间 00:00–08:00 会拿到昨天。
 */
function todayKey(now) {
  const date = now instanceof Date && !Number.isNaN(now.getTime()) ? now : new Date()
  try {
    const parts = new Intl.DateTimeFormat('en-US', {
      timeZone: TIME_ZONE,
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
    }).formatToParts(date)
    const values = {}
    parts.forEach((part) => {
      if (part.type !== 'literal') values[part.type] = part.value
    })
    const key = `${values.year}-${values.month}-${values.day}`
    if (isValidDateKey(key)) return key
  } catch (error) {
    // 继续走固定 UTC+8 回退。
  }
  const beijing = new Date(date.getTime() + 8 * 60 * 60 * 1000)
  return `${beijing.getUTCFullYear()}-${pad2(beijing.getUTCMonth() + 1)}-${pad2(beijing.getUTCDate())}`
}

/** 日期键加减天数（跨月 / 跨年由 Date.UTC 正确处理）；非法输入返回空串。 */
function addDays(dateKey, days) {
  const parsed = parseDateKey(dateKey)
  const offset = Number(days)
  if (!parsed || !Number.isFinite(offset)) return ''
  const next = new Date(parsed.time + Math.trunc(offset) * DAY_MS)
  return `${next.getUTCFullYear()}-${pad2(next.getUTCMonth() + 1)}-${pad2(next.getUTCDate())}`
}

/** 含起止两天的区间天数；非法或结束早于开始时返回 0。 */
function countDays(startDate, endDate) {
  const start = parseDateKey(startDate)
  const end = parseDateKey(endDate)
  if (!start || !end || end.time < start.time) return 0
  return Math.round((end.time - start.time) / DAY_MS) + 1
}

/** 接口返回的 maxRangeDays 归一化：正整数；缺失 / 非法回退 90。 */
function normalizeMaxRangeDays(value) {
  if (value === null || value === undefined || value === '') return DEFAULT_MAX_RANGE_DAYS
  const numberValue = Number(value)
  if (!Number.isFinite(numberValue) || numberValue <= 0) return DEFAULT_MAX_RANGE_DAYS
  return Math.floor(numberValue)
}

/**
 * 按预设计算日期范围：结束日为北京时间今天，开始日 = 今天 - (days - 1)。
 * custom / 未知 key 返回 null（自定义需要用户点“查看”后生效）。
 */
function resolvePresetRange(key, now) {
  const preset = ACTIVITY_PRESETS.find(item => item.key === key)
  if (!preset || !preset.days) return null
  const endDate = todayKey(now)
  const startDate = addDays(endDate, -(preset.days - 1))
  if (!isValidDateKey(startDate) || !isValidDateKey(endDate)) return null
  return { startDate, endDate }
}

/**
 * 校验自定义日期范围。
 *
 * @param {string} startDate yyyy-MM-dd
 * @param {string} endDate yyyy-MM-dd
 * @param {{ today?: string, maxDays?: number|string, now?: Date }} [options]
 * @returns {{ valid: boolean, message: string }}
 */
function validateCustomRange(startDate, endDate, options) {
  const setting = options || {}
  const start = trimText(startDate)
  const end = trimText(endDate)
  if (!start || !end) return { valid: false, message: '请选择开始和结束日期' }
  if (!isValidDateKey(start) || !isValidDateKey(end)) return { valid: false, message: '请选择有效的日期' }
  if (end < start) return { valid: false, message: '结束日期不能早于开始日期' }
  const today = isValidDateKey(setting.today) ? trimText(setting.today) : todayKey(setting.now)
  if (end > today) return { valid: false, message: '结束日期不能晚于今天' }
  const maxDays = normalizeMaxRangeDays(setting.maxDays)
  const days = countDays(start, end)
  if (days > maxDays) return { valid: false, message: `最多可查看 ${maxDays} 天` }
  return { valid: true, message: '' }
}

/** 构造活动趋势请求参数：只带 startDate / endDate，缺任一返回 null。 */
function buildActivityPayload(startDate, endDate) {
  const start = trimText(startDate)
  const end = trimText(endDate)
  if (!start || !end) return null
  return { startDate: start, endDate: end }
}

/** 日期键对应星期（按日历日，与时区无关）；非法日期返回空串。 */
function formatWeekday(dateKey) {
  const parsed = parseDateKey(dateKey)
  if (!parsed) return ''
  const index = new Date(parsed.time).getUTCDay()
  return WEEKDAY_LABELS[index] || ''
}

/** 区间文案：`start 至 end`（带可选天数）。缺日期时尽量展示有值的一端。 */
function formatRangeLabel(startDate, endDate, days) {
  const start = trimText(startDate)
  const end = trimText(endDate)
  if (!start && !end) return '—'
  if (!start || !end) return start || end
  const base = `${start} 至 ${end}`
  const numberValue = Number(days)
  if (Number.isFinite(numberValue) && numberValue > 0) {
    return `${base}（共 ${Math.floor(numberValue)} 天）`
  }
  return base
}

/** 两个日期范围是否指向同一天区间（用于区分“刷新”与“切换日期”）。 */
function sameDateRange(left, right) {
  return Boolean(
    left
    && right
    && typeof left === 'object'
    && typeof right === 'object'
    && left.startDate === right.startDate
    && left.endDate === right.endDate,
  )
}

module.exports = {
  TIME_ZONE,
  DEFAULT_MAX_RANGE_DAYS,
  ACTIVITY_PRESETS,
  parseDateKey,
  isValidDateKey,
  toDateKey,
  todayKey,
  addDays,
  countDays,
  normalizeMaxRangeDays,
  resolvePresetRange,
  validateCustomRange,
  buildActivityPayload,
  formatWeekday,
  formatRangeLabel,
  sameDateRange,
}
