/**
 * 数据看板页内纯视图模型（无 wx / 网络依赖）。
 *
 * 把接口返回的 AdminDashboardSummaryVO / AdminDashboardActivityVO 转成 WXML 可直接渲染的
 * 字符串与列表，字段名与 Web 端、后端 VO 保持一致：
 * - 缺失 / null / 非有限数字统一显示 `—`，不出现 NaN / Infinity / undefined；
 * - 环比为 null 时展示“上一时段暂无访问 / 暂无对比数据”，变化率文本显示 `—`；
 * - 渠道固定网页端（web）在前、微信小程序（miniprogram）在后；
 * - 每日明细逐日保留全部 7 个字段，空数组给空态标记。
 */

const {
  EMPTY_VALUE,
  formatAdminText,
  formatAdminNumber,
  formatAdminPercent,
  formatAdminDateRange,
  formatAdminChangeRate,
  adminChangeDirection,
  describeAdminComparison,
  formatAdminTimezoneLabel,
  describeAdminError,
} = require('../../utils/admin-format')
const {
  DEFAULT_MAX_RANGE_DAYS,
  isValidDateKey,
  normalizeMaxRangeDays,
  formatWeekday,
  formatRangeLabel,
} = require('./admin-dashboard-date')

/** 平台概况 4 张概览卡（文案与 Web 端一致）。 */
const OVERVIEW_CARD_DEFS = Object.freeze([
  Object.freeze({ key: 'pendingSpaceReviewCount', label: '待审核空间', note: '等待处理的公开提交' }),
  Object.freeze({ key: 'pendingContentReviewCount', label: '待审核内容', note: '故事、照片与纪念日' }),
  Object.freeze({ key: 'totalSpaceCount', label: '空间总数', note: '含等待绑定与已解绑' }),
  Object.freeze({ key: 'publicSpaceCount', label: '公开空间', note: '在恋爱广场可见' }),
])

/** 空间状态 6 项。 */
const SPACE_STATUS_DEFS = Object.freeze([
  Object.freeze({ key: 'waitingSpaceCount', label: '等待绑定' }),
  Object.freeze({ key: 'normalSpaceCount', label: '正常' }),
  Object.freeze({ key: 'frozenSpaceCount', label: '已冻结' }),
  Object.freeze({ key: 'archivedSpaceCount', label: '已归档' }),
  Object.freeze({ key: 'unbindPendingSpaceCount', label: '待确认解绑' }),
  Object.freeze({ key: 'unboundSpaceCount', label: '双方已解绑' }),
])

/** 待办数字 3 项（shortLabel 用于紧凑宫格展示）。 */
const TODO_STAT_DEFS = Object.freeze([
  Object.freeze({ key: 'pendingReviewItemCount', label: '待审核项数', shortLabel: '待审核' }),
  Object.freeze({ key: 'recentRejectedReviewCount', label: '最近 7 天被驳回审核', shortLabel: '近7天驳回' }),
  Object.freeze({ key: 'recentUnpublishedCount', label: '最近 7 天下架', shortLabel: '近7天下架' }),
])

/** 用户与空间数字 4 项（含已销毁空间 destroyedSpaceCount）。 */
const USER_STAT_DEFS = Object.freeze([
  Object.freeze({ key: 'totalUserCount', label: '用户总数' }),
  Object.freeze({ key: 'activeUserCount', label: '活跃用户' }),
  Object.freeze({ key: 'platformAdminCount', label: '平台管理员' }),
  Object.freeze({ key: 'destroyedSpaceCount', label: '已销毁空间' }),
])

const CHANNEL_FALLBACK_LABELS = Object.freeze({
  web: '网页端',
  miniprogram: '微信小程序',
})

function normalizeText(value) {
  if (value === null || value === undefined) return ''
  if (typeof value === 'string') return value.trim()
  if (typeof value === 'number' || typeof value === 'boolean') return String(value)
  return ''
}

/** 仅接受有限数字；null / undefined / '' / 非数字 / Infinity → null。 */
function toFiniteNumber(value) {
  if (value === null || value === undefined || value === '') return null
  if (typeof value === 'boolean') return null
  const numberValue = Number(value)
  return Number.isFinite(numberValue) ? numberValue : null
}

/** 每日明细单元格：空 / 非有限 / 负数显示 `—`（与 Web 的 toCountOrDash 一致）。 */
function formatCountCell(value) {
  if (value === null || value === undefined || value === '') return EMPTY_VALUE
  const numberValue = Number(value)
  if (!Number.isFinite(numberValue) || numberValue < 0) return EMPTY_VALUE
  return formatAdminNumber(numberValue)
}

function rateTone(rate) {
  const direction = adminChangeDirection(rate)
  if (direction === 'up') return 'up'
  if (direction === 'down') return 'down'
  return 'neutral'
}

/**
 * 计算横向柱状图宽度（0~100，保留 1 位小数）。
 * 只基于已有数值做比例换算，不引入任何新数据；最大值 <= 0 或数据缺失时宽度为 0。
 */
function barWidth(value, max) {
  const current = toFiniteNumber(value)
  const peak = toFiniteNumber(max)
  if (current === null || peak === null || current <= 0 || peak <= 0) return 0
  const width = (current / peak) * 100
  return Number.isFinite(width) ? Number(width.toFixed(1)) : 0
}

/** 求一组数值中的最大值；无有效数字时返回 0。 */
function maxOf(values) {
  let max = 0
  values.forEach((value) => {
    const number = toFiniteNumber(value)
    if (number !== null && number > max) max = number
  })
  return max
}

function directionIcon(direction) {
  if (direction === 'up') return '↑'
  if (direction === 'down') return '↓'
  return '·'
}

/** 涨跌箭头：仅上升 / 下降显示，持平或缺失留空。 */
function rateArrow(rate) {
  const direction = adminChangeDirection(rate)
  if (direction === 'up') return '↑'
  if (direction === 'down') return '↓'
  return ''
}

/** 与上一时段对比的展示结构（补充方向图标，WXML 不执行函数）。 */
function buildComparison(rate, previousValue, unit) {
  const comparison = describeAdminComparison(rate, previousValue, unit)
  return {
    direction: comparison.direction,
    tone: comparison.tone,
    text: comparison.text,
    detail: comparison.detail || '',
    directionIcon: directionIcon(comparison.direction),
  }
}

/**
 * 平台概况视图模型。
 *
 * @param {object|null|undefined} summary AdminDashboardSummaryVO
 * @returns {{ cards: object[], spaceStatus: object[], todoStats: object[], userStats: object[], pendingBadge: string, generatedAt: string }}
 */
function buildSummaryView(summary) {
  const source = summary && typeof summary === 'object' && !Array.isArray(summary) ? summary : {}
  const cards = OVERVIEW_CARD_DEFS.map(def => ({
    key: def.key,
    label: def.label,
    value: formatAdminNumber(source[def.key]),
    note: def.note,
  }))
  const spaceStatus = SPACE_STATUS_DEFS.map(def => ({
    key: def.key,
    label: def.label,
    value: formatAdminNumber(source[def.key]),
  }))
  const spaceStatusMax = maxOf(SPACE_STATUS_DEFS.map(def => source[def.key]))
  spaceStatus.forEach((item) => {
    item.barWidth = barWidth(source[item.key], spaceStatusMax)
  })
  const todoStats = TODO_STAT_DEFS.map(def => ({
    key: def.key,
    label: def.label,
    shortLabel: def.shortLabel,
    value: formatAdminNumber(source[def.key]),
  }))
  const userStats = USER_STAT_DEFS.map(def => ({
    key: def.key,
    label: def.label,
    value: formatAdminNumber(source[def.key]),
  }))

  const pendingCount = toFiniteNumber(source.pendingReviewItemCount)
  const pendingBadge = pendingCount !== null && pendingCount > 0
    ? `${formatAdminNumber(pendingCount)} 项待处理`
    : ''

  return {
    cards,
    spaceStatus,
    todoStats,
    userStats,
    pendingBadge,
    generatedAt: formatAdminText(source.generatedAt),
  }
}

function channelRank(clientType) {
  const key = normalizeText(clientType).toLowerCase()
  if (key === 'web') return 0
  if (key === 'miniprogram') return 1
  return 2
}

function buildChannelRow(item) {
  const clientType = normalizeText(item.clientType)
  const clientKey = clientType.toLowerCase()
  const clientTypeText = normalizeText(item.clientTypeText)
    || CHANNEL_FALLBACK_LABELS[clientKey]
    || formatAdminText(item.clientType)
  const totalPv = toFiniteNumber(item.totalPv)
  const totalUv = toFiniteNumber(item.totalUv)
  const pvShare = toFiniteNumber(item.pvShare)
  const uvShare = toFiniteNumber(item.uvShare)
  const pvRate = toFiniteNumber(item.pvChangeRate)
  const uvRate = toFiniteNumber(item.uvChangeRate)
  const previousPv = toFiniteNumber(item.previousTotalPv)
  const previousUv = toFiniteNumber(item.previousTotalUv)
  const noVisits = totalPv === 0 && (totalUv === null || totalUv === 0)
  const toneKey = clientKey === 'web' ? 'web' : clientKey === 'miniprogram' ? 'mini' : 'other'
  return {
    clientType: clientType || clientTypeText,
    clientTypeText,
    toneKey,
    totalPvText: formatAdminNumber(item.totalPv),
    totalUvText: formatAdminNumber(item.totalUv),
    averagePvText: formatAdminNumber(item.averagePv, 1),
    averageUvText: formatAdminNumber(item.averageUv, 1),
    pvShareText: formatAdminPercent(item.pvShare, 1),
    uvShareText: formatAdminPercent(item.uvShare, 1),
    pvChangeText: formatAdminChangeRate(pvRate),
    uvChangeText: formatAdminChangeRate(uvRate),
    pvRateArrow: rateArrow(pvRate),
    uvRateArrow: rateArrow(uvRate),
    pvChangeTone: rateTone(pvRate),
    uvChangeTone: rateTone(uvRate),
    previousTotalPvText: formatAdminNumber(item.previousTotalPv),
    previousTotalUvText: formatAdminNumber(item.previousTotalUv),
    pvComparison: buildComparison(pvRate, previousPv, '次'),
    uvComparison: buildComparison(uvRate, previousUv, '人'),
    emptyText: noVisits ? '该渠道暂无访问' : '',
    pvBarWidth: pvShare === null ? 0 : Math.max(0, Math.min(100, pvShare)),
    uvBarWidth: uvShare === null ? 0 : Math.max(0, Math.min(100, uvShare)),
  }
}

function buildDailyRow(item) {
  const date = normalizeText(item.date)
  const validDate = isValidDateKey(date)
  return {
    date: date || EMPTY_VALUE,
    dateShort: validDate ? date.slice(5) : (date || EMPTY_VALUE),
    weekday: validDate ? formatWeekday(date) : '',
    pvText: formatCountCell(item.pv),
    uvText: formatCountCell(item.uv),
    webPvText: formatCountCell(item.webPv),
    webUvText: formatCountCell(item.webUv),
    miniprogramPvText: formatCountCell(item.miniprogramPv),
    miniprogramUvText: formatCountCell(item.miniprogramUv),
    pv: toFiniteNumber(item.pv),
    webPv: toFiniteNumber(item.webPv),
    miniprogramPv: toFiniteNumber(item.miniprogramPv),
    uv: toFiniteNumber(item.uv),
    webUv: toFiniteNumber(item.webUv),
    miniprogramUv: toFiniteNumber(item.miniprogramUv),
  }
}

/**
 * 访问情况视图模型。
 *
 * @param {object|null|undefined} activity AdminDashboardActivityVO
 */
function buildActivityView(activity) {
  const source = activity && typeof activity === 'object' && !Array.isArray(activity) ? activity : {}
  const maxRangeDays = normalizeMaxRangeDays(source.maxRangeDays)
  const days = toFiniteNumber(source.days)
  const dayCount = days !== null && days > 0 ? days : 0

  const totalPv = toFiniteNumber(source.totalPv)
  const totalUv = toFiniteNumber(source.totalUv)
  const previousPv = toFiniteNumber(source.previousTotalPv)
  const previousUv = toFiniteNumber(source.previousTotalUv)
  const pvRate = toFiniteNumber(source.pvChangeRate)
  const uvRate = toFiniteNumber(source.uvChangeRate)

  const averageHint = '所选时间内的日均值，按所选自然日天数计算。'
  // 核心指标的本期 / 上期对比条宽度：仅由两项已有数值按比例派生。
  const pvCompareMax = maxOf([source.totalPv, source.previousTotalPv])
  const uvCompareMax = maxOf([source.totalUv, source.previousTotalUv])
  const metricCards = [
    {
      key: 'totalPv',
      label: '浏览次数',
      shortLabel: '浏览',
      unit: '次',
      tag: '',
      shortTag: '',
      value: formatAdminNumber(source.totalPv),
      rateText: formatAdminChangeRate(pvRate),
      rateTone: rateTone(pvRate),
      rateArrow: rateArrow(pvRate),
      hasRate: adminChangeDirection(pvRate) !== 'none',
      comparison: buildComparison(pvRate, previousPv, '次'),
      compare: true,
      currentBarWidth: barWidth(source.totalPv, pvCompareMax),
      previousBarWidth: barWidth(source.previousTotalPv, pvCompareMax),
      hint: '所选时间内打开或刷新用户页面的次数合计。',
    },
    {
      key: 'totalUv',
      label: '访客人数',
      shortLabel: '访客',
      unit: '人',
      tag: '所选时间去重',
      shortTag: '去重',
      value: formatAdminNumber(source.totalUv),
      rateText: formatAdminChangeRate(uvRate),
      rateTone: rateTone(uvRate),
      rateArrow: rateArrow(uvRate),
      hasRate: adminChangeDirection(uvRate) !== 'none',
      comparison: buildComparison(uvRate, previousUv, '人'),
      compare: true,
      currentBarWidth: barWidth(source.totalUv, uvCompareMax),
      previousBarWidth: barWidth(source.previousTotalUv, uvCompareMax),
      hint: '所选时间内去重后的访客数；同一访客只计一次，不是注册用户数。',
    },
    {
      key: 'averagePv',
      label: '平均每天浏览',
      shortLabel: '日均浏览',
      unit: '次/天',
      tag: '',
      shortTag: '',
      value: formatAdminNumber(source.averagePv, 1),
      rateText: EMPTY_VALUE,
      rateTone: 'neutral',
      rateArrow: '',
      hasRate: false,
      comparison: null,
      compare: false,
      currentBarWidth: 0,
      previousBarWidth: 0,
      hint: dayCount > 0 ? `所选时间浏览次数 ÷ ${formatAdminNumber(dayCount)} 天。` : averageHint,
    },
    {
      key: 'averageUv',
      label: '平均每天访客',
      shortLabel: '日均访客',
      unit: '人/天',
      tag: '',
      shortTag: '',
      value: formatAdminNumber(source.averageUv, 1),
      rateText: EMPTY_VALUE,
      rateTone: 'neutral',
      rateArrow: '',
      hasRate: false,
      comparison: null,
      compare: false,
      currentBarWidth: 0,
      previousBarWidth: 0,
      hint: dayCount > 0 ? `所选时间访客人数 ÷ ${formatAdminNumber(dayCount)} 天。` : averageHint,
    },
  ]

  const rawChannels = Array.isArray(source.channels) ? source.channels : []
  const validChannels = rawChannels
    .filter(item => item && typeof item === 'object' && !Array.isArray(item))
  const channelsUnavailable = validChannels.length === 0
  const channels = channelsUnavailable
    ? []
    : validChannels
      .map((item, index) => ({ item, index, rank: channelRank(item.clientType) }))
      .sort((left, right) => left.rank - right.rank || left.index - right.index)
      .map(entry => buildChannelRow(entry.item))

  const rawDaily = Array.isArray(source.daily) ? source.daily : []
  const dailyRows = rawDaily
    .filter(item => item && typeof item === 'object' && !Array.isArray(item))
    .map((item, index) => ({ row: buildDailyRow(item), index }))
    .sort((left, right) => {
      // 日期靠近现在的放在上面；日期缺失 / 非法时保持原有相对顺序。
      const leftValid = isValidDateKey(left.row.date)
      const rightValid = isValidDateKey(right.row.date)
      if (leftValid && rightValid && left.row.date !== right.row.date) {
        return left.row.date < right.row.date ? 1 : -1
      }
      if (leftValid !== rightValid) return leftValid ? -1 : 1
      return left.index - right.index
    })
    .map(entry => entry.row)
  // 柱状图宽度只由同业已有数值决定：浏览 / 访客分别按各自的最大值归一。
  const dailyPvMax = maxOf(rawDaily.map(item => item && item.pv))
  const dailyUvMax = maxOf(rawDaily.map(item => item && item.uv))
  dailyRows.forEach((row) => {
    row.webBarWidth = barWidth(row.webPv, dailyPvMax)
    row.miniprogramBarWidth = barWidth(row.miniprogramPv, dailyPvMax)
    row.webUvBarWidth = barWidth(row.webUv, dailyUvMax)
    row.miniprogramUvBarWidth = barWidth(row.miniprogramUv, dailyUvMax)
  })
  const dailyEmpty = rawDaily.length === 0 || dailyRows.length === 0
  const dailyAllZero = rawDaily.length > 0 && rawDaily.every((item) => {
    if (!item || typeof item !== 'object') return true
    return !item.pv && !item.uv
  })
  const totalZero = totalPv !== null && totalPv === 0
  const activityEmpty = totalZero || dailyEmpty || dailyAllZero

  const retentionRaw = toFiniteNumber(source.retentionDays)
  const retentionDays = retentionRaw !== null && retentionRaw > 0 ? Math.floor(retentionRaw) : 400

  return {
    dailyPvMax,
    dailyUvMax,
    maxRangeDays,
    activityRangeText: formatRangeLabel(source.startDate, source.endDate, dayCount),
    activityPreviousRange: formatAdminDateRange(source.previousStartDate, source.previousEndDate),
    activityGeneratedAt: formatAdminText(source.generatedAt),
    previousTotalPvText: formatAdminNumber(source.previousTotalPv),
    previousTotalUvText: formatAdminNumber(source.previousTotalUv),
    pvChangeRateText: formatAdminChangeRate(pvRate),
    uvChangeRateText: formatAdminChangeRate(uvRate),
    pvChangeRateTone: rateTone(pvRate),
    uvChangeRateTone: rateTone(uvRate),
    metricCards,
    channelsUnavailable,
    channels,
    dailyRows,
    dailyEmpty,
    activityEmpty,
    activityEmptyText: '所选时间暂无访问数据',
    channelsUnavailableText: '暂未区分网页端与小程序，仅显示全部来源合计。',
    noteItems: buildNoteItems(source, retentionDays, maxRangeDays),
  }
}

/** 口径说明列表：只展示接口下发的说明文字与保留 / 范围参数。 */
function buildNoteItems(source, retentionDays, maxRangeDays) {
  const items = [
    { key: 'timezone', label: '时区', text: formatAdminTimezoneLabel(source.timezone) },
    { key: 'coverage', label: '范围', text: formatAdminText(source.coverage) },
    { key: 'channelNote', label: '渠道', text: normalizeText(source.channelNote) },
    { key: 'historyNote', label: '历史', text: normalizeText(source.historyNote) },
    { key: 'retention', label: '保留', text: `${formatAdminNumber(retentionDays)} 天` },
    { key: 'maxRange', label: '最长', text: `${formatAdminNumber(maxRangeDays)} 天` },
  ]
  return items.filter(item => item.text && item.text !== EMPTY_VALUE)
}

/** 页面错误文案：保留后端业务错误原文，401 / 403 / 网络错误给出统一提示。 */
function describeDashboardError(error, fallback) {
  return describeAdminError(error, fallback || '加载失败，请稍后重试')
}

module.exports = {
  DEFAULT_MAX_RANGE_DAYS,
  OVERVIEW_CARD_DEFS,
  SPACE_STATUS_DEFS,
  TODO_STAT_DEFS,
  USER_STAT_DEFS,
  toFiniteNumber,
  formatCountCell,
  buildSummaryView,
  buildActivityView,
  buildNoteItems,
  describeDashboardError,
}
