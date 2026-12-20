/**
 * 管理员控制台 · 数据看板接口封装。
 *
 * - 复用 utils/request 的 post：Authorization、401 处理都在请求层完成，本文件不读取 token；
 * - 路径与 Web 端 amour-vue3/src/api/admin/dashboard.js 完全一致（/admin/dashboard/*）；
 * - 成功返回后端 Response.data 解包后的业务数据，失败抛出 ApiError（保留 statusCode / message）。
 */

import { post } from '../utils/request'

/** 与后端 PageResult<T> 对齐；管理员接口同样是 { current, size, total, records }。 */
export interface AdminPageResult<T> {
  current?: number | string | null
  size?: number | string | null
  total?: number | string | null
  records?: T[] | null
}

/** 看板工作台汇总指标（AdminDashboardSummaryVO）。 */
export interface AdminDashboardSummary {
  pendingSpaceReviewCount?: number | null
  pendingReviewItemCount?: number | null
  pendingContentReviewCount?: number | null
  recentRejectedReviewCount?: number | null
  recentUnpublishedCount?: number | null
  totalSpaceCount?: number | null
  waitingSpaceCount?: number | null
  normalSpaceCount?: number | null
  frozenSpaceCount?: number | null
  archivedSpaceCount?: number | null
  unbindPendingSpaceCount?: number | null
  unboundSpaceCount?: number | null
  destroyedSpaceCount?: number | null
  publicSpaceCount?: number | null
  totalUserCount?: number | null
  activeUserCount?: number | null
  platformAdminCount?: number | null
  generatedAt?: string | null
}

/** 活动趋势单日数据（AdminDashboardActivityDailyVO）。 */
export interface AdminDashboardActivityDaily {
  date?: string | null
  pv?: number | null
  uv?: number | null
  webPv?: number | null
  webUv?: number | null
  miniprogramPv?: number | null
  miniprogramUv?: number | null
}

/** 活动趋势按端拆分（AdminDashboardActivityChannelVO）。 */
export interface AdminDashboardActivityChannel {
  clientType?: string | null
  clientTypeText?: string | null
  totalPv?: number | null
  totalUv?: number | null
  averagePv?: number | null
  averageUv?: number | null
  pvShare?: number | null
  uvShare?: number | null
  previousTotalPv?: number | null
  previousTotalUv?: number | null
  pvChangeRate?: number | null
  uvChangeRate?: number | null
  daily?: AdminDashboardActivityDaily[] | null
}

/** 页面浏览活跃度趋势（AdminDashboardActivityVO）。 */
export interface AdminDashboardActivity {
  startDate?: string | null
  endDate?: string | null
  days?: number | null
  totalPv?: number | null
  totalUv?: number | null
  averagePv?: number | null
  averageUv?: number | null
  previousStartDate?: string | null
  previousEndDate?: string | null
  previousTotalPv?: number | null
  previousTotalUv?: number | null
  pvChangeRate?: number | null
  uvChangeRate?: number | null
  daily?: AdminDashboardActivityDaily[] | null
  channels?: AdminDashboardActivityChannel[] | null
  generatedAt?: string | null
  timezone?: string | null
  coverage?: string | null
  channelNote?: string | null
  historyNote?: string | null
  maxRangeDays?: number | null
  retentionDays?: number | null
}

/** 活动趋势查询参数：yyyy-MM-dd，服务端按 Asia/Shanghai 切分。 */
export interface AdminDashboardActivityQuery {
  startDate?: string
  endDate?: string
}

/** 去掉 undefined / null 字段，避免把空值带给后端（空串等其它值原样传递）。 */
function compactPayload(payload?: object | null): WechatMiniprogram.IAnyObject {
  const result: WechatMiniprogram.IAnyObject = {}
  if (!payload || typeof payload !== 'object') return result
  const source = payload as Record<string, unknown>
  Object.keys(source).forEach(key => {
    const value = source[key]
    if (value === undefined || value === null) return
    result[key] = value
  })
  return result
}

/** 看板汇总指标：POST /admin/dashboard/summary */
export function fetchAdminDashboardSummary(): Promise<AdminDashboardSummary> {
  return post<AdminDashboardSummary>('/admin/dashboard/summary', {})
}

/** 页面浏览活跃度趋势：POST /admin/dashboard/activity */
export function fetchAdminDashboardActivity(
  payload: AdminDashboardActivityQuery,
): Promise<AdminDashboardActivity> {
  return post<AdminDashboardActivity>('/admin/dashboard/activity', compactPayload(payload))
}
