/**
 * 管理员「操作日志」页面的纯函数模型：筛选校验、查询 payload 构造与展示格式化。
 *
 * 语义对齐 Web `amour-vue3/src/utils/operationLogQuery.js` 与
 * `amour-vue3/src/pages/admin/AdminOperationLogManage.vue`，并适配小程序原生
 * input / picker：时间用「日期 picker」选到「日」，开始取 00:00:00、结束取 23:59:59，
 * 与后端 `yyyy-MM-dd HH:mm:ss` 闭区间保持一致。
 */

const DEFAULT_PAGE_SIZE = 20
const MAX_PAGE_SIZE = 100

const CLIENT_TYPE_LABELS = {
  web: 'Web端',
  miniprogram: '微信小程序端',
}

const CLIENT_TYPE_OPTIONS = [
  { value: '', label: '全部请求端' },
  { value: 'web', label: 'Web端' },
  { value: 'miniprogram', label: '微信小程序端' },
]

const TIME_FORMAT_HINT = '时间按整天筛选：开始日 00:00:00 至结束日 23:59:59（可只填一端，均为闭区间）'

function createEmptyOperationLogFilters() {
  return {
    startTime: '',
    endTime: '',
    userId: '',
    clientType: '',
    onlyFailed: false,
    requestName: '',
    httpStatus: '',
    businessErrorCode: '',
    traceId: '',
    requestPath: '',
  }
}

function trimmedText(value) {
  if (value === null || value === undefined) return ''
  return String(value).trim()
}

/** 空白 → undefined；有限数字 / 数字字符串 → number；其余 → undefined。 */
function toOptionalNumber(value) {
  if (value === null || value === undefined) return undefined
  if (typeof value === 'number') return Number.isFinite(value) ? value : undefined
  const text = String(value).trim()
  if (!text) return undefined
  const parsed = Number(text)
  return Number.isFinite(parsed) ? parsed : undefined
}

function normalizeClientType(value) {
  const text = trimmedText(value).toLowerCase()
  return text === 'web' || text === 'miniprogram' ? text : ''
}

function clientTypeLabel(value) {
  const key = normalizeClientType(value)
  return key ? CLIENT_TYPE_LABELS[key] : '未知'
}

function clientTypeBadgeTone(value) {
  const key = normalizeClientType(value)
  if (key === 'web') return 'sky'
  if (key === 'miniprogram') return 'emerald'
  return 'slate'
}

function httpMethodLabel(value) {
  return trimmedText(value).toUpperCase() || '-'
}

/** Web 使用 2xx / 3xx 作为成功样式。 */
function isSuccessHttpStatus(status) {
  const value = toOptionalNumber(status)
  return value !== undefined && value >= 200 && value < 400
}

/** 请求失败口径：HTTP 状态码不在 200-399，或业务错误码 / 异常摘要非空。 */
function isOperationLogFailed(row) {
  const item = row && typeof row === 'object' ? row : {}
  return !isSuccessHttpStatus(item.httpStatus)
    || Boolean(trimmedText(item.businessErrorCode))
    || Boolean(trimmedText(item.exceptionSummary))
}

function formatDurationMs(value) {
  const number = toOptionalNumber(value)
  return number === undefined ? '-' : `${number} ms`
}

/** 普通展示字段：去空白，空值回退 `-`。 */
function formatTextOrDash(value) {
  const text = trimmedText(value)
  return text || '-'
}

/** 请求 / 响应正文：空值回退 `-`，非空原样展示（不 trim、不解析、不改写）。 */
function rawTextOrDash(value) {
  if (value === null || value === undefined || value === '') return '-'
  return String(value)
}

function formatUserPrimary(userDisplayName, userId) {
  const name = trimmedText(userDisplayName)
  const hasId = toOptionalNumber(userId) !== undefined
  if (name && hasId) return `${name}（用户 ID ${userId}）`
  if (name) return name
  if (hasId) return `用户 #${userId}`
  return '-'
}

function formatUserMeta(userDisplayName, userId, userAmourId) {
  const parts = []
  const name = trimmedText(userDisplayName)
  const hasId = toOptionalNumber(userId) !== undefined
  if (!name && hasId) parts.push(`用户 ID ${userId}`)
  const amourId = trimmedText(userAmourId)
  if (amourId) parts.push(`恋语 ID ${amourId}`)
  return parts.length ? parts.join(' · ') : '-'
}

function operationLogRequestName(row) {
  const item = row && typeof row === 'object' ? row : {}
  const provided = trimmedText(item.requestName)
  if (provided) return provided
  const path = trimmedText(item.requestPath)
  if (!path) return '-'
  const method = trimmedText(item.httpMethod).toUpperCase()
  return method ? `未知接口（${method} ${path}）` : `未知接口（${path}）`
}

function normalizePageNumber(value) {
  const number = toOptionalNumber(value)
  if (number === undefined) return 1
  return Math.max(1, Math.floor(number))
}

function normalizePageSize(value) {
  const number = toOptionalNumber(value)
  if (number === undefined || number < 1) return DEFAULT_PAGE_SIZE
  return Math.min(MAX_PAGE_SIZE, Math.floor(number))
}

/**
 * 构造 `/admin/operation-log/list` 查询请求体：
 * - 字符串 trim 后非空才发送；空 / 空白条件不发；
 * - userId / httpStatus 转 number（调用方应先通过 validateOperationLogFilters）；
 * - clientType 小写且仅 web / miniprogram；
 * - onlyFailed 仅在显式为 true 时发送；requestName 去空白后发送；
 * - 分页固定字段 current / size（默认 20，最大 100）。
 */
function buildOperationLogPagePayload(filters, paging) {
  const source = filters && typeof filters === 'object' ? filters : {}
  const pageInfo = paging && typeof paging === 'object' ? paging : {}
  const payload = {
    current: normalizePageNumber(pageInfo.current),
    size: normalizePageSize(pageInfo.size),
  }

  // 兼容 Web 端 timeRange 数组写法（[startTime, endTime]）。
  const timeRange = Array.isArray(source.timeRange) ? source.timeRange : []
  const startTime = trimmedText(source.startTime !== undefined ? source.startTime : timeRange[0])
  const endTime = trimmedText(source.endTime !== undefined ? source.endTime : timeRange[1])
  if (startTime) payload.startTime = startTime
  if (endTime) payload.endTime = endTime

  const userId = toOptionalNumber(source.userId)
  if (userId !== undefined) payload.userId = userId

  const clientType = normalizeClientType(source.clientType)
  if (clientType) payload.clientType = clientType

  if (source.onlyFailed === true) payload.onlyFailed = true

  const requestName = trimmedText(source.requestName)
  if (requestName) payload.requestName = requestName

  const httpStatus = toOptionalNumber(source.httpStatus)
  if (httpStatus !== undefined) payload.httpStatus = httpStatus

  const businessErrorCode = trimmedText(source.businessErrorCode)
  if (businessErrorCode) payload.businessErrorCode = businessErrorCode

  const traceId = trimmedText(source.traceId)
  if (traceId) payload.traceId = traceId

  const requestPath = trimmedText(source.requestPath)
  if (requestPath) payload.requestPath = requestPath

  return payload
}

const DATE_TIME_PATTERN = /^(\d{4})-(\d{2})-(\d{2}) (\d{2}):(\d{2}):(\d{2})$/
const DATE_PATTERN = /^(\d{4})-(\d{2})-(\d{2})$/

function isValidCalendarDate(year, month, day) {
  if (month < 1 || month > 12 || day < 1 || day > 31) return false
  const date = new Date(Date.UTC(year, month - 1, day))
  return date.getUTCFullYear() === year && date.getUTCMonth() === month - 1 && date.getUTCDate() === day
}

function isValidDateTimeText(text) {
  const match = DATE_TIME_PATTERN.exec(text)
  if (!match) return false
  const year = Number(match[1])
  const month = Number(match[2])
  const day = Number(match[3])
  const hour = Number(match[4])
  const minute = Number(match[5])
  const second = Number(match[6])
  if (!isValidCalendarDate(year, month, day)) return false
  return hour <= 23 && minute <= 59 && second <= 59
}

function isValidDateText(text) {
  const match = DATE_PATTERN.exec(text)
  if (!match) return false
  return isValidCalendarDate(Number(match[1]), Number(match[2]), Number(match[3]))
}

function isValidIntegerWithin(value, min, max) {
  if (typeof value === 'number') return Number.isInteger(value) && value >= min && value <= max
  const text = trimmedText(value)
  if (!/^\d+$/.test(text)) return false
  const number = Number(text)
  return Number.isSafeInteger(number) && number >= min && number <= max
}

/**
 * 校验筛选条件（发请求之前）：非法时不发请求，由页面 toast 提示。
 * @returns {{ ok: boolean, message: string }}
 */
function validateOperationLogFilters(filters) {
  const source = filters && typeof filters === 'object' ? filters : {}
  const timeRange = Array.isArray(source.timeRange) ? source.timeRange : []
  const startTime = trimmedText(source.startTime !== undefined ? source.startTime : timeRange[0])
  const endTime = trimmedText(source.endTime !== undefined ? source.endTime : timeRange[1])

  if (startTime && !isValidDateTimeText(startTime)) {
    return { ok: false, message: '开始时间格式应为 yyyy-MM-dd HH:mm:ss' }
  }
  if (endTime && !isValidDateTimeText(endTime)) {
    return { ok: false, message: '结束时间格式应为 yyyy-MM-dd HH:mm:ss' }
  }
  if (startTime && endTime && startTime > endTime) {
    return { ok: false, message: '开始时间不能晚于结束时间' }
  }

  const userIdText = trimmedText(source.userId)
  if (userIdText && !isValidIntegerWithin(source.userId, 1, Number.MAX_SAFE_INTEGER)) {
    return { ok: false, message: '用户 ID 需为正整数' }
  }

  const httpStatusText = trimmedText(source.httpStatus)
  if (httpStatusText && !isValidIntegerWithin(source.httpStatus, 100, 599)) {
    return { ok: false, message: 'HTTP 状态码需为 100-599 的整数' }
  }

  return { ok: true, message: '' }
}

/** 列表项 → 展示模型（字段与 Web 同源摘要列一致，全部在 JS 侧预计算）。 */
function buildOperationLogRow(row) {
  const item = row && typeof row === 'object' ? row : {}
  const hasId = toOptionalNumber(item.id) !== undefined
  const failed = isOperationLogFailed(item)
  return {
    id: hasId ? item.id : '-',
    createTimeText: formatTextOrDash(item.createTime),
    userPrimary: formatUserPrimary(item.userDisplayName, item.userId),
    userMeta: formatUserMeta(item.userDisplayName, item.userId, item.userAmourId),
    clientTypeLabel: clientTypeLabel(item.clientType),
    clientTypeTone: clientTypeBadgeTone(item.clientType),
    httpMethodText: httpMethodLabel(item.httpMethod),
    requestPathText: formatTextOrDash(item.requestPath),
    requestNameText: operationLogRequestName(item),
    httpStatusText: formatTextOrDash(item.httpStatus),
    failed,
    httpStatusTone: failed ? 'rose' : 'emerald',
    businessErrorCodeText: formatTextOrDash(item.businessErrorCode),
    durationText: formatDurationMs(item.durationMs),
    clientIpText: formatTextOrDash(item.clientIp),
    exceptionSummaryText: formatTextOrDash(item.exceptionSummary),
    traceIdText: formatTextOrDash(item.traceId),
  }
}

/** 详情 → 展示模型（摘要字段 + requestName + 原样纯文本正文）。 */
function buildOperationLogDetail(detail) {
  const item = detail && typeof detail === 'object' ? detail : {}
  const hasId = toOptionalNumber(item.id) !== undefined
  const failed = isOperationLogFailed(item)
  return {
    idText: hasId ? `#${item.id}` : '-',
    createTimeText: formatTextOrDash(item.createTime),
    userPrimary: formatUserPrimary(item.userDisplayName, item.userId),
    userMeta: formatUserMeta(item.userDisplayName, item.userId, item.userAmourId),
    clientTypeLabel: clientTypeLabel(item.clientType),
    httpMethodText: httpMethodLabel(item.httpMethod),
    requestNameText: formatTextOrDash(item.requestName || operationLogRequestName(item)),
    requestPathText: formatTextOrDash(item.requestPath),
    httpStatusText: formatTextOrDash(item.httpStatus),
    failed,
    httpStatusTone: failed ? 'rose' : 'emerald',
    businessErrorCodeText: formatTextOrDash(item.businessErrorCode),
    durationText: formatDurationMs(item.durationMs),
    clientIpText: formatTextOrDash(item.clientIp),
    traceIdText: formatTextOrDash(item.traceId),
    exceptionSummaryText: formatTextOrDash(item.exceptionSummary),
    requestBodyText: rawTextOrDash(item.requestBody),
    responseBodyText: rawTextOrDash(item.responseBody),
  }
}

module.exports = {
  DEFAULT_PAGE_SIZE,
  MAX_PAGE_SIZE,
  CLIENT_TYPE_LABELS,
  CLIENT_TYPE_OPTIONS,
  TIME_FORMAT_HINT,
  createEmptyOperationLogFilters,
  trimmedText,
  toOptionalNumber,
  normalizeClientType,
  clientTypeLabel,
  clientTypeBadgeTone,
  httpMethodLabel,
  isSuccessHttpStatus,
  isOperationLogFailed,
  formatDurationMs,
  formatTextOrDash,
  rawTextOrDash,
  formatUserPrimary,
  formatUserMeta,
  operationLogRequestName,
  normalizePageNumber,
  normalizePageSize,
  buildOperationLogPagePayload,
  validateOperationLogFilters,
  buildOperationLogRow,
  buildOperationLogDetail,
  DATE_TIME_PATTERN,
  DATE_PATTERN,
  isValidDateTimeText,
  isValidDateText,
}
