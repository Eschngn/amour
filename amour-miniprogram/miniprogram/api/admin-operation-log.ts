/**
 * 管理员控制台 · 操作日志只读接口封装。
 *
 * - 复用 utils/request 的 post：Authorization、401 处理都在请求层完成，本文件不读取 token；
 * - 路径与 Web 端 amour-vue3/src/api/admin/operationLog.js 完全一致（/admin/operation-log/*）；
 * - 成功返回后端 Response.data 解包后的业务数据，失败抛出 ApiError（保留 statusCode / message）；
 * - 只有分页查询与详情查询，不提供任何写入 / 更新 / 删除能力。
 */

import { post } from '../utils/request'
import type { AdminPageResult } from './admin-dashboard'

export type { AdminPageResult } from './admin-dashboard'

/** 分页查询操作日志（AdminOperationLogPageReqVO）。 */
export interface AdminOperationLogPageQuery {
  current?: number
  size?: number
  startTime?: string | null
  endTime?: string | null
  userId?: number | null
  clientType?: string | null
  httpMethod?: string | null
  onlyFailed?: boolean | null
  requestName?: string | null
  httpStatus?: number | null
  businessErrorCode?: string | null
  traceId?: string | null
  requestPath?: string | null
  [key: string]: unknown
}

/** 操作日志列表行（AdminOperationLogPageRspVO）。 */
export interface AdminOperationLogPageItem {
  id?: number | null
  traceId?: string | null
  clientType?: string | null
  httpMethod?: string | null
  requestPath?: string | null
  requestName?: string | null
  httpStatus?: number | null
  businessErrorCode?: string | null
  userId?: number | null
  userDisplayName?: string | null
  userAmourId?: string | null
  clientIp?: string | null
  durationMs?: number | null
  exceptionSummary?: string | null
  createTime?: string | null
}

/** 操作日志详情（AdminOperationLogDetailRspVO）：额外带请求 / 响应体。 */
export interface AdminOperationLogDetail extends AdminOperationLogPageItem {
  requestBody?: string | null
  responseBody?: string | null
}

/** 去掉 undefined / null 字段；0 / 空串等显式值原样传递。 */
function compactPayload(payload: object): WechatMiniprogram.IAnyObject {
  const result: WechatMiniprogram.IAnyObject = {}
  const source = payload as Record<string, unknown>
  Object.keys(source).forEach(key => {
    const value = source[key]
    if (value === undefined || value === null) return
    result[key] = value
  })
  return result
}

/** 分页查询操作日志：POST /admin/operation-log/list */
export function fetchAdminOperationLogPage(
  payload: AdminOperationLogPageQuery,
): Promise<AdminPageResult<AdminOperationLogPageItem>> {
  return post<AdminPageResult<AdminOperationLogPageItem>>(
    '/admin/operation-log/list',
    compactPayload(payload),
  )
}

/** 按记录 ID 查询单条操作日志详情：POST /admin/operation-log/detail */
export function fetchAdminOperationLogDetail(
  payload: { id: number },
): Promise<AdminOperationLogDetail> {
  return post<AdminOperationLogDetail>('/admin/operation-log/detail', compactPayload(payload))
}
