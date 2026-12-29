/**
 * 管理台「操作日志」查询条件的纯函数工具（无副作用，可直接被 node:test 导入）。
 *
 * 约定：
 * - 列表请求只发送当前填写且规范化的条件，空值（null / undefined / 空串 / 纯空白）一律不传；
 * - 时间范围来自 el-date-picker 的 datetimerange（本地时间字符串，闭区间）；
 * - 页码默认 1，每页默认 20、最大 100，与后端分页参数保持一致；
 * - 本模块只负责「查询参数与展示文案」，不发起请求、不修改入参。
 */

export const DEFAULT_PAGE_SIZE = 20
export const MAX_PAGE_SIZE = 100

/** 请求端枚举与界面标签：结果仅保留 Web 端与微信小程序端。 */
export const CLIENT_TYPE_LABELS = Object.freeze({
  web: 'Web端',
  miniprogram: '微信小程序端',
  unknown: '未知',
})

/** 筛选下拉只提供 Web 端与微信小程序端，不提供管理控制台/未知选项。 */
export const CLIENT_TYPE_OPTIONS = Object.freeze([
  Object.freeze({ value: 'web', label: CLIENT_TYPE_LABELS.web }),
  Object.freeze({ value: 'miniprogram', label: CLIENT_TYPE_LABELS.miniprogram }),
])

const VISIBLE_CLIENT_TYPES = Object.freeze(['web', 'miniprogram'])

/** 上报数据请求路径前缀（与后端排除口径一致）：/analytics/** 及其 /api 前缀变体。 */
export const REPORTING_PATH_PREFIXES = Object.freeze(['/analytics', '/api/analytics'])

/** 判断请求路径是否属于上报数据请求（如页面浏览上报 POST /analytics/page-view）。 */
export function isReportingRequest(requestPath) {
  let path = trimmedText(requestPath)
  if (!path) return false
  const queryIndex = path.indexOf('?')
  if (queryIndex >= 0) path = path.slice(0, queryIndex)
  while (path.length > 1 && path.endsWith('/')) path = path.slice(0, -1)
  return REPORTING_PATH_PREFIXES.some(prefix => path === prefix || path.startsWith(`${prefix}/`))
}

const CLIENT_TYPE_BADGE_CLASSES = Object.freeze({
  web: 'bg-sky-50 text-sky-600',
  miniprogram: 'bg-emerald-50 text-emerald-600',
  unknown: 'bg-slate-100 text-slate-500',
})

/** 重置/初始化时使用的空筛选条件；每次返回全新对象，避免页面间共享引用。 */
export function createEmptyOperationLogFilters() {
  return {
    timeRange: null,
    userId: null,
    clientType: null,
    onlyFailed: false,
    requestName: '',
    httpStatus: null,
    businessErrorCode: '',
    traceId: '',
    requestPath: '',
  }
}

/** 转为去空白后的字符串；null / undefined 视为空串。 */
function trimmedText(value) {
  if (value === null || value === undefined) return ''
  return typeof value === 'string' ? value.trim() : String(value).trim()
}

/**
 * 可选数字字段归一化（用户 ID、状态码等）。
 *
 * - 空值、空串、纯空白、NaN、Infinity 与非数字文本返回 undefined（请求时忽略）；
 * - 数字或数字字符串转为 number（0 也是合法数值，不会被当作空值吞掉）。
 */
export function toOptionalNumber(value) {
  if (value === null || value === undefined) return undefined
  if (typeof value === 'number') return Number.isFinite(value) ? value : undefined
  if (typeof value !== 'string') return undefined
  const text = value.trim()
  if (!text) return undefined
  const number = Number(text)
  return Number.isFinite(number) ? number : undefined
}

/** 请求端枚举归一化；trim + 小写后只接受 Web 端/微信小程序端，其余（含管理控制台值）返回空串。 */
export function normalizeClientType(value) {
  const key = typeof value === 'string' ? value.trim().toLowerCase() : ''
  return VISIBLE_CLIENT_TYPES.includes(key) ? key : ''
}

/** 请求端中文标签：web → Web端、miniprogram → 微信小程序端、缺失/其它 → 未知。 */
export function clientTypeLabel(value) {
  const key = normalizeClientType(value)
  return key ? CLIENT_TYPE_LABELS[key] : CLIENT_TYPE_LABELS.unknown
}

/** 请求端标签配色（沿用管理台 tailwind 徽标样式）。 */
export function clientTypeBadgeClass(value) {
  const key = normalizeClientType(value)
  return key ? CLIENT_TYPE_BADGE_CLASSES[key] : CLIENT_TYPE_BADGE_CLASSES.unknown
}

/**
 * 现有前台/小程序接口定义 → 具体请求名称（键为 "METHOD 标准化路径"）。
 * 与后端 OperationLogRequestNameResolver 保持一致，仅用于只读展示。
 */
export const REQUEST_NAME_MAP = Object.freeze({
  'POST /analytics/page-view': '上报页面浏览',
  'POST /gallery/switch': '查询恋爱广场开关',
  'POST /gallery/spaces': '恋爱广场公开空间分页',
  'POST /gallery/space/detail': '恋爱广场公开空间详情',
  'POST /gallery/space/story/detail': '恋爱广场公开故事详情',
  'POST /login/challenge': '获取用户登录挑战码',
  'POST /login/userLogin': '用户登录',
  'POST /login/wechat': '微信登录',
  'POST /login/wechatLogin': '微信登录',
  'POST /login/email/code/send': '发送登录邮箱验证码',
  'POST /login/emailPasswordLogin': '邮箱密码登录',
  'POST /login/emailCodeLogin': '邮箱验证码登录',
  'POST /login/logout': '用户退出登录',
  'POST /login/status': '查询登录状态',
  'POST /space/create': '创建情侣空间',
  'POST /space/status': '查看当前空间状态',
  'POST /space/update': '编辑情侣空间基础信息',
  'POST /space/invitation/create': '创建空间邀请',
  'POST /space/invitation/list': '查看当前空间邀请',
  'POST /space/invitation/received': '查看我收到的邀请',
  'POST /space/invitation/revoke': '撤销空间邀请',
  'POST /space/invitation/preview': '预览空间邀请',
  'POST /space/invitation/accept': '接受空间邀请',
  'POST /space/freeze': '冻结情侣空间',
  'POST /space/restore/confirm': '确认恢复情侣空间',
  'POST /space/leave': '发起解绑申请（旧 /space/leave 兼容入口）',
  'POST /space/unbind/request': '发起情侣空间解绑申请',
  'POST /space/unbind/cancel': '取消情侣空间解绑申请',
  'POST /space/unbind/reject': '拒绝情侣空间解绑申请',
  'POST /space/unbind/confirm': '确认情侣空间解绑申请',
  'POST /space/destroy': '创建者销毁情侣空间（另一半未加入）',
  'POST /space/visibility': '设置情侣空间公开状态',
  'POST /space/home/query': '查询当前空间首页数据',
  'POST /space/home/save': '保存当前空间首页数据',
  'POST /space/home/cover/save': '设置当前空间封面照片',
  'POST /space/media/upload': '用户端空间图片上传',
  'GET /space/review/status': '查看空间公开审核状态',
  'POST /space/review/resubmit': '重新提交空间公开审核',
  'POST /user/profile': '查询用户个人资料',
  'POST /user/profile/update': '修改个人资料',
  'POST /user/profile/avatar': '修改用户头像',
  'POST /user/password/change': '修改密码',
  'POST /user/email/code/send': '发送邮箱验证码',
  'POST /user/email/bind': '绑定或更换邮箱',
  'POST /user/email/clear': '清除已绑定邮箱',
  'POST /story/milestones': '首页获取故事里程碑数据',
  'POST /story/overview': '获取故事模块全量数据',
  'POST /story/getStoryByChapterId': '根据章节ID获取故事',
  'POST /story/detail': '获取故事详情（含前后篇）',
  'POST /story/manage/chapters': '空间故事章节管理列表',
  'POST /story/manage/chapter/save': '新增或编辑空间故事章节',
  'POST /story/manage/chapter/order': '批量调整空间故事章节顺序',
  'POST /story/manage/chapter/delete': '删除空间故事章节',
  'POST /story/manage/nodes': '空间故事节点管理列表',
  'POST /story/manage/node/save': '新增或编辑空间故事节点',
  'POST /story/manage/node/order': '批量调整章节内故事顺序',
  'POST /story/manage/node/global-order': '批量调整全部故事全局顺序',
  'POST /story/manage/node/delete': '删除空间故事节点',
  'POST /anniversary/list': '查询前台纪念日列表',
  'POST /anniversary/manage/list': '空间纪念日管理列表',
  'POST /anniversary/manage/save': '新增或编辑空间纪念日',
  'POST /anniversary/manage/order': '批量调整空间纪念日顺序',
  'POST /anniversary/manage/delete': '删除空间纪念日',
  'POST /photo/page': '前台分页查询相册照片',
  'POST /photo/cover': '查询前台相册封面',
  'POST /photo/categories': '查询前台相册分类',
  'POST /photo/manage/categories': '空间相册分类管理列表',
  'POST /photo/manage/category/save': '新增或编辑空间相册分类',
  'POST /photo/manage/category/order': '批量调整空间相册分类顺序',
  'POST /photo/manage/category/delete': '删除空间相册分类',
  'POST /photo/manage/page': '空间相册照片管理分页',
  'POST /photo/manage/photo/save': '新增或编辑空间相册照片',
  'POST /photo/manage/photo/sort-list': '查询指定分类的完整照片排序列表',
  'POST /photo/manage/photo/order': '批量调整分类内照片顺序',
  'POST /photo/manage/photo/global-order': '批量调整全部照片全局顺序',
  'POST /photo/manage/photo/delete': '删除空间相册照片',
  'POST /message/page': '留言分页查询',
  'POST /message/publish': '发布留言',
  'POST /message/reply': '回复留言',
  'POST /message/delete': '删除自己的留言',
  'POST /message/reply/delete': '删除自己的回复',
  'POST /site-config/query': '根据配置键查询网站配置',
  'POST /site-config/query-batch': '批量查询前台默认图片配置',
})

function normalizeRequestPath(requestPath) {
  let path = trimmedText(requestPath)
  if (!path) return ''
  const queryIndex = path.indexOf('?')
  if (queryIndex >= 0) path = path.slice(0, queryIndex)
  if (path.startsWith('/api/')) path = path.slice(4)
  else if (path === '/api') path = '/'
  while (path.length > 1 && path.endsWith('/')) path = path.slice(0, -1)
  return path
}

/** 按 request_path 与 http_method 解析具体请求名称；未收录接口回退为“未知接口（方法 路径）”。 */
export function resolveRequestName(requestPath, httpMethod) {
  const rawPath = trimmedText(requestPath)
  if (!rawPath) return '-'
  const method = trimmedText(httpMethod).toUpperCase()
  const lookupPath = normalizeRequestPath(rawPath)
  const matched = REQUEST_NAME_MAP[`${method} ${lookupPath}`]
  if (matched) return matched
  return method ? `未知接口（${method} ${rawPath}）` : `未知接口（${rawPath}）`
}

/** 列表行/详情行的具体请求名称展示：优先使用后端返回值，缺失时本地按路径与方法解析。 */
export function operationLogRequestName(row) {
  if (!row || typeof row !== 'object') return '-'
  const provided = trimmedText(row.requestName)
  if (provided) return provided
  return resolveRequestName(row.requestPath, row.httpMethod)
}

/** 请求方法标签：去空白并转大写（后端按大写方法精确匹配），空值显示 '-'。 */
export function httpMethodLabel(value) {
  const method = trimmedText(value).toUpperCase()
  return method || '-'
}

/** 2xx / 3xx 视为成功；4xx、5xx 及未知状态视为失败。 */
export function isSuccessHttpStatus(value) {
  const status = toOptionalNumber(value)
  return status !== undefined && status >= 200 && status < 400
}

/** 请求失败口径：HTTP 状态码不在 200-399，或业务错误码 / 异常摘要非空。 */
export function isOperationLogFailed(row) {
  const item = row && typeof row === 'object' ? row : {}
  return !isSuccessHttpStatus(item.httpStatus)
    || Boolean(trimmedText(item.businessErrorCode))
    || Boolean(trimmedText(item.exceptionSummary))
}

/** 日志状态徽标配色：按统一失败口径决定，HTTP 200 但业务失败时也标红。 */
export function operationLogStatusBadgeClass(row) {
  return isOperationLogFailed(row) ? 'bg-rose-50 text-rose-600' : 'bg-emerald-50 text-emerald-600'
}

/** 状态码徽标配色：成功绿色、失败红色、缺失灰蓝色。 */
export function httpStatusBadgeClass(value) {
  const status = toOptionalNumber(value)
  if (status === undefined) return 'bg-slate-100 text-slate-500'
  return isSuccessHttpStatus(status) ? 'bg-emerald-50 text-emerald-600' : 'bg-rose-50 text-rose-600'
}

/** 耗时展示：合法数值追加 ' ms'，空值或非法值显示 '-'。 */
export function formatDurationMs(value) {
  const duration = toOptionalNumber(value)
  return duration === undefined ? '-' : `${duration} ms`
}

/** 普通字段展示：null / undefined / 纯空白显示 '-'，其余去首尾空白后展示。 */
export function formatTextOrDash(value) {
  const text = trimmedText(value)
  return text || '-'
}

/**
 * 正文类字段的只读原样展示：仅把 null / undefined / 空串显示为 '-'，
 * 其余内容保持存储值原样（不 trim、不解析、不二次脱敏）。
 */
export function rawTextOrDash(value) {
  if (value === null || value === undefined || value === '') return '-'
  return String(value)
}

/** 日志用户主文案：优先展示昵称并附带用户 ID；都没有时显示 '-'。 */
export function formatUserPrimary(row) {
  if (!row || typeof row !== 'object') return '-'
  const name = trimmedText(row.userDisplayName)
  const userId = toOptionalNumber(row.userId)
  if (name && userId !== undefined) return `${name}（ID ${userId}）`
  if (name) return name
  if (userId !== undefined) return `用户 #${userId}`
  return '-'
}

/** 日志用户附加标识：主文案未带出用户 ID 时补 ID，并附带恋语 ID；都没有显示 '-'。 */
export function formatUserMeta(row) {
  if (!row || typeof row !== 'object') return '-'
  const parts = []
  const name = trimmedText(row.userDisplayName)
  const userId = toOptionalNumber(row.userId)
  const amourId = trimmedText(row.userAmourId)
  if (userId !== undefined && !name) parts.push(`ID ${userId}`)
  if (amourId) parts.push(`恋语 ID ${amourId}`)
  return parts.length ? parts.join(' · ') : '-'
}

/** 页码归一化：正整数向下取整，非法或小于 1 时回落到第 1 页。 */
export function normalizePageNumber(value) {
  const number = toOptionalNumber(value)
  if (number === undefined) return 1
  const page = Math.floor(number)
  return page >= 1 ? page : 1
}

/** 每页条数归一化：默认 20，最小 1，超过 100 按 100 处理。 */
export function normalizePageSize(value) {
  const number = toOptionalNumber(value)
  if (number === undefined) return DEFAULT_PAGE_SIZE
  const size = Math.floor(number)
  if (size < 1) return DEFAULT_PAGE_SIZE
  return Math.min(size, MAX_PAGE_SIZE)
}

/**
 * 构建 POST /admin/operation-log/list 的请求体。
 *
 * @param {object} filters 页面筛选表单（见 createEmptyOperationLogFilters）
 * @param {{ current?: number|string, size?: number|string }} paging 分页参数
 * @returns {{ current: number, size: number, [key: string]: unknown }}
 */
export function buildOperationLogPagePayload(filters = {}, paging = {}) {
  const source = filters && typeof filters === 'object' ? filters : {}
  const page = paging && typeof paging === 'object' ? paging : {}
  const payload = {
    current: normalizePageNumber(page.current),
    size: normalizePageSize(page.size),
  }

  // 时间范围：可只填一端；两端均为空时不传任何时间字段。
  const timeRange = Array.isArray(source.timeRange) ? source.timeRange : []
  const startTime = trimmedText(timeRange[0])
  const endTime = trimmedText(timeRange[1])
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
