/**
 * 平台管理员入口的唯一声明与纯判断函数。
 *
 * 设计约束：
 * - 不读写 wx.storage、不发请求、不依赖页面脚本，纯数据 + 纯函数；
 * - 管理员资格只认后端明确下发的 `platformAdmin === true`（严格布尔判断），
 *   旧版本缓存里没有该字段时一律按非管理员处理；
 * - 管理员资格还要求登录态已经被确认（不是 loading / 未登录 / error）且持有 token；
 * - 管理员页面不要求情侣空间，因此与 hasSpace 无关。
 *
 * 本文件不 require session-constants / session-rules，避免循环依赖：
 * session-rules 会 require 本文件。状态字符串在此处以常量镜像声明，并用测试
 * 断言它们与 SESSION_STATUS 保持一致。
 */

/** 与 utils/session-constants.js 的 SESSION_STATUS 保持一致（见 tests/admin-access.test.mjs）。 */
const ADMIN_CONFIRMED_STATUSES = Object.freeze([
  'authenticated_with_space',
  'authenticated_without_space',
])

/** 四位管理员入口（唯一声明；profile 入口卡与页面守卫共用）。 */
const ADMIN_ENTRIES = Object.freeze([
  Object.freeze({
    id: 'dashboard',
    label: '数据看板',
    route: '/pages/admin-dashboard/index',
    description: '查看平台用户、空间与内容概览',
  }),
  Object.freeze({
    id: 'space-review',
    label: '空间审核',
    route: '/pages/admin-space-review/index',
    description: '审核空间公开与内容修改申请',
  }),
  Object.freeze({
    id: 'space',
    label: '空间管理',
    route: '/pages/admin-space/index',
    description: '查看并管理平台空间与留档',
  }),
  Object.freeze({
    id: 'operation-log',
    label: '操作日志',
    route: '/pages/admin-operation-log/index',
    description: '查看管理后台的操作记录',
  }),
])

/** 页面访问级别里的管理员级别值（与 session-constants 的 PAGE_ACCESS.ADMIN 一致）。 */
const ADMIN_ACCESS_LEVEL = 'admin'

/** 已登录非管理员（或状态异常）访问管理员页面时给出的明确提示。 */
const ADMIN_REQUIRED_NOTICE = '该页面仅平台管理员可访问'

/** 归一化路由：去掉 query / hash / 前导斜杠 / 尾部斜杠。 */
function normalizeAdminRoute(route) {
  const raw = typeof route === 'string' ? route.trim() : ''
  if (!raw) return ''
  return raw.split('?')[0].split('#')[0].replace(/^\/+/, '').replace(/\/+$/, '')
}

/**
 * 该账号是否是平台管理员：必须严格等于布尔 true。
 * 无 auth、旧缓存缺字段、字符串 'true'、1 等都不算。
 */
function isPlatformAdmin(auth) {
  return Boolean(auth && typeof auth === 'object' && auth.platformAdmin === true)
}

/** 该路由是否是四个管理员入口页面之一（兼容前导斜杠 / 带 query 的写法）。 */
function isAdminRoute(route) {
  const normalized = normalizeAdminRoute(route)
  if (!normalized) return false
  return ADMIN_ENTRIES.some(entry => normalizeAdminRoute(entry.route) === normalized)
}

/** 按 id 或路由查找管理员入口，找不到返回 null。 */
function findAdminEntry(idOrRoute) {
  if (typeof idOrRoute !== 'string' || !idOrRoute) return null
  const normalized = normalizeAdminRoute(idOrRoute)
  const found = ADMIN_ENTRIES.find(entry => entry.id === idOrRoute
    || entry.route === idOrRoute
    || normalizeAdminRoute(entry.route) === normalized)
  return found || null
}

/** 已确认登录的会话状态（不含 loading / unauthenticated / error）。 */
function isConfirmedSessionStatus(status) {
  return ADMIN_CONFIRMED_STATUSES.indexOf(status) !== -1
}

/**
 * 管理员访问资格：已确认登录（状态为两种已登录态之一，且 auth 有 token）
 * 并且 auth.platformAdmin === true。与是否存在情侣空间无关。
 */
function hasAdminAccess(status, auth) {
  if (!isConfirmedSessionStatus(status)) return false
  if (!isPlatformAdmin(auth)) return false
  const token = auth && auth.token
  return typeof token === 'string' ? token.trim().length > 0 : Boolean(token)
}

module.exports = {
  ADMIN_ENTRIES,
  ADMIN_ACCESS_LEVEL,
  ADMIN_REQUIRED_NOTICE,
  ADMIN_CONFIRMED_STATUSES,
  normalizeAdminRoute,
  isPlatformAdmin,
  isAdminRoute,
  findAdminEntry,
  isConfirmedSessionStatus,
  hasAdminAccess,
}
