/**
 * 管理员控制台 · 空间审核接口封装。
 *
 * - 复用 utils/request 的 post：Authorization、401 处理都在请求层完成，本文件不读取 token；
 * - 路径与 Web 端 amour-vue3/src/api/admin/spaceReview.js 完全一致（/admin/space-review/*）；
 * - 成功返回后端 Response.data 解包后的业务数据，失败抛出 ApiError（保留 statusCode / message）。
 * - 审核项（item）参数沿用 Web 端约定：{ itemType, itemId }；reason 去首尾空白。
 */

import { post } from '../utils/request'
import type { AdminPageResult } from './admin-dashboard'

export type { AdminPageResult } from './admin-dashboard'

/** 分页查询参数（AdminSpaceReviewPageReqVO）。 */
export interface AdminSpaceReviewPageQuery {
  current?: number
  size?: number
  status?: string | null
  keyword?: string
  spaceId?: number | null
  reviewType?: string | null
  submittedByAmourId?: string | null
  startTime?: string | null
  endTime?: string | null
  [key: string]: unknown
}

/** 待审核提交的行数据（AdminSpaceReviewPageRspVO）。 */
export interface AdminSpaceReviewPageItem {
  submissionId?: number | null
  spaceId?: number | null
  spaceCode?: string | null
  spaceName?: string | null
  memberSummary?: string | null
  memberNames?: string[] | null
  spaceStatus?: number | null
  spaceStatusText?: string | null
  spaceVisibility?: number | null
  spaceVisibilityText?: string | null
  reviewType?: string | null
  reviewTypeText?: string | null
  itemCount?: number | null
  contentItemCount?: number | null
  pendingItemCount?: number | null
  approvedItemCount?: number | null
  rejectedItemCount?: number | null
  withdrawnItemCount?: number | null
  itemRejectReason?: string | null
  submittedByAmourId?: string | null
  submittedByName?: string | null
  submittedAt?: string | null
  status?: string | null
  statusText?: string | null
  handledAt?: string | null
  rejectReason?: string | null
  updateTime?: string | null
}

export interface AdminSpaceReviewMember {
  amourId?: string | null
  displayName?: string | null
  avatar?: string | null
  roleText?: string | null
}

export interface AdminSpaceReviewSpaceInfo {
  spaceId?: number | null
  spaceCode?: string | null
  spaceName?: string | null
  description?: string | null
  coverImage?: string | null
  status?: number | null
  statusText?: string | null
  visibility?: number | null
  visibilityText?: string | null
  loveStartTime?: string | null
  publicAt?: string | null
  members?: AdminSpaceReviewMember[] | null
}

export interface AdminSpaceReviewDiffField {
  label?: string | null
  before?: string | null
  after?: string | null
}

export interface AdminSpaceReviewSummary {
  title?: string | null
  subtitle?: string | null
  coverImage?: string | null
}

/** 审核项（提交内的一项公开申请 / 修改项）。 */
export interface AdminSpaceReviewItem {
  itemType?: string | null
  itemTypeText?: string | null
  itemId?: number | null
  action?: string | null
  actionText?: string | null
  itemStatus?: string | null
  itemStatusText?: string | null
  rejectReason?: string | null
  handledBy?: number | null
  handledAt?: string | null
  baseRevision?: number | null
  currentRevision?: number | null
  title?: string | null
  hasPublishedBaseline?: boolean | null
  diffState?: string | null
  diffSummary?: string | null
  changedFields?: AdminSpaceReviewDiffField[] | null
  beforeImages?: string[] | null
  afterImages?: string[] | null
  beforeSummary?: AdminSpaceReviewSummary | null
  afterSummary?: AdminSpaceReviewSummary | null
}

export interface AdminSpaceReviewHistoryItem {
  submissionId?: number | null
  status?: string | null
  statusText?: string | null
  reviewType?: string | null
  reviewTypeText?: string | null
  submittedAt?: string | null
  handledAt?: string | null
  rejectReason?: string | null
}

/** 审核提交详情（AdminSpaceReviewDetailRspVO）。 */
export interface AdminSpaceReviewDetail {
  submissionId?: number | null
  spaceId?: number | null
  status?: string | null
  statusText?: string | null
  reviewType?: string | null
  reviewTypeText?: string | null
  baseRevision?: number | null
  changeSummary?: string | null
  submittedByAmourId?: string | null
  submittedByName?: string | null
  submittedAt?: string | null
  handledByAmourId?: string | null
  handledByName?: string | null
  handledAt?: string | null
  rejectReason?: string | null
  space?: AdminSpaceReviewSpaceInfo | null
  publishedItems?: AdminSpaceReviewItem[] | null
  reviewItems?: AdminSpaceReviewItem[] | null
  pendingItems?: AdminSpaceReviewItem[] | null
  itemCount?: number | null
  pendingItemCount?: number | null
  approvedItemCount?: number | null
  rejectedItemCount?: number | null
  withdrawnItemCount?: number | null
  publicStoryCount?: number | null
  publicPhotoCount?: number | null
  publicAnniversaryCount?: number | null
  history?: AdminSpaceReviewHistoryItem[] | null
}

/** 审核项定位：itemType + itemId。 */
export interface AdminSpaceReviewItemRef {
  itemType: string
  itemId: number
}

/** 去掉 undefined / null 字段（空串保留，由后端校验）。 */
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

function trimmedReason(reason?: string | null): string {
  return String(reason === undefined || reason === null ? '' : reason).trim()
}

function toItemRef(item: { itemType: string; itemId: number }): AdminSpaceReviewItemRef {
  return {
    itemType: String(item && item.itemType !== undefined && item.itemType !== null ? item.itemType : ''),
    itemId: Number(item ? item.itemId : NaN),
  }
}

/** 分页查询公开审核提交：POST /admin/space-review/list */
export function fetchAdminSpaceReviewPage(
  payload: AdminSpaceReviewPageQuery,
): Promise<AdminPageResult<AdminSpaceReviewPageItem>> {
  return post<AdminPageResult<AdminSpaceReviewPageItem>>('/admin/space-review/list', compactPayload(payload))
}

/** 查询审核提交详情：POST /admin/space-review/detail */
export function fetchAdminSpaceReviewDetail(submissionId: number): Promise<AdminSpaceReviewDetail> {
  return post<AdminSpaceReviewDetail>('/admin/space-review/detail', { submissionId: Number(submissionId) })
}

/** 通过整笔审核提交：POST /admin/space-review/approve */
export function approveAdminSpaceReview(submissionId: number, reason?: string): Promise<unknown> {
  return post<unknown>('/admin/space-review/approve', {
    submissionId: Number(submissionId),
    reason: trimmedReason(reason),
  })
}

/** 驳回审核：POST /admin/space-review/reject（可选只驳回单个审核项） */
export function rejectAdminSpaceReview(
  submissionId: number,
  reason: string,
  item?: { itemType: string; itemId: number } | null,
): Promise<unknown> {
  const payload: Record<string, unknown> = {
    submissionId: Number(submissionId),
    reason: trimmedReason(reason),
  }
  if (item && item.itemType && item.itemId !== null && item.itemId !== undefined) {
    const ref = toItemRef(item)
    payload.itemType = ref.itemType
    payload.itemId = ref.itemId
  }
  return post<unknown>('/admin/space-review/reject', compactPayload(payload))
}

/** 通过单个审核项：POST /admin/space-review/item/approve */
export function approveAdminSpaceReviewItem(
  submissionId: number,
  item: { itemType: string; itemId: number },
  reason?: string,
): Promise<unknown> {
  const ref = toItemRef(item)
  return post<unknown>('/admin/space-review/item/approve', {
    submissionId: Number(submissionId),
    itemType: ref.itemType,
    itemId: ref.itemId,
    reason: trimmedReason(reason),
  })
}

/** 驳回单个审核项：POST /admin/space-review/item/reject（原因必填） */
export function rejectAdminSpaceReviewItem(
  submissionId: number,
  item: { itemType: string; itemId: number },
  reason: string,
): Promise<unknown> {
  const ref = toItemRef(item)
  return post<unknown>('/admin/space-review/item/reject', {
    submissionId: Number(submissionId),
    itemType: ref.itemType,
    itemId: ref.itemId,
    reason: trimmedReason(reason),
  })
}
