/**
 * 管理员控制台 · 空间管理接口封装。
 *
 * - 复用 utils/request 的 post：Authorization、401 处理都在请求层完成，本文件不读取 token；
 * - 路径与 Web 端 amour-vue3/src/api/admin/space.js 完全一致（/admin/space/*）；
 * - 成功返回后端 Response.data 解包后的业务数据，失败抛出 ApiError（保留 statusCode / message）。
 * - 封装空间查询接口（列表 / 详情 / 留档列表 / 留档详情），以及本页唯一的写操作：
 *   恋爱广场开关的查询与调整（/admin/space/plaza-switch/query|update）。
 */

import { post } from '../utils/request'
import type { AdminPageResult } from './admin-dashboard'

export type { AdminPageResult } from './admin-dashboard'

/** 分页查询情侣空间（AdminSpacePageReqVO）。 */
export interface AdminSpacePageQuery {
  current?: number
  size?: number
  keyword?: string
  status?: number | null
  visibility?: number | null
  [key: string]: unknown
}

export interface AdminSpaceMember {
  memberRole?: number | null
  roleText?: string | null
  amourId?: string | null
  displayName?: string | null
  avatar?: string | null
  status?: number | null
  statusText?: string | null
  joinedAt?: string | null
  leftAt?: string | null
}

export interface AdminSpaceReviewSummary {
  pending?: boolean | null
  submissionId?: number | null
  reviewType?: string | null
  reviewTypeText?: string | null
  pendingItemCount?: number | null
  lastReviewStatus?: string | null
  lastReviewStatusText?: string | null
  lastReviewAt?: string | null
  rejectReason?: string | null
}

/** 空间列表行（AdminSpacePageRspVO）。 */
export interface AdminSpacePageItem {
  spaceId?: number | null
  spaceCode?: string | null
  spaceName?: string | null
  status?: number | null
  statusText?: string | null
  visibility?: number | null
  visibilityText?: string | null
  deletedAt?: string | null
  publicAt?: string | null
  archivedAt?: string | null
  createTime?: string | null
  updateTime?: string | null
  members?: AdminSpaceMember[] | null
  memberCount?: number | null
  activeMemberCount?: number | null
  storyCount?: number | null
  photoCount?: number | null
  messageCount?: number | null
  anniversaryCount?: number | null
  contentCount?: number | null
  restorable?: boolean | null
  restoreBlockReason?: string | null
  conflictSpaceCount?: number | null
  autoClosableConflictSpaceCount?: number | null
  review?: AdminSpaceReviewSummary | null
}

export interface AdminSpaceLifecycleEvent {
  eventType?: string | null
  title?: string | null
  description?: string | null
  time?: string | null
}

export interface AdminSpaceContentItem {
  contentType?: string | null
  contentTypeText?: string | null
  contentId?: number | null
  title?: string | null
  chapterOrCategory?: string | null
  visibility?: number | null
  visibilityText?: string | null
  deleted?: boolean | null
  authorAmourId?: string | null
  authorName?: string | null
  happenedTime?: string | null
  createTime?: string | null
  updateTime?: string | null
}

export interface AdminSpaceInvitation {
  invitationId?: number | null
  inviterAmourId?: string | null
  inviterName?: string | null
  inviteeAmourId?: string | null
  inviteeName?: string | null
  status?: number | null
  statusText?: string | null
  expiresAt?: string | null
  acceptedAt?: string | null
  createTime?: string | null
  tokenMasked?: string | null
}

/** 空间详情（AdminSpaceDetailRspVO）中可能附带的恢复 / 解绑摘要，字段宽松声明。 */
export interface AdminSpaceDetailExtra {
  [key: string]: unknown
}

/** 空间详情（AdminSpaceDetailRspVO）。 */
export interface AdminSpaceDetail {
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
  archivedAt?: string | null
  deleteAfter?: string | null
  deletedAt?: string | null
  createTime?: string | null
  updateTime?: string | null
  memberCount?: number | null
  activeMemberCount?: number | null
  storyCount?: number | null
  photoCount?: number | null
  messageCount?: number | null
  anniversaryCount?: number | null
  publicStoryCount?: number | null
  publicPhotoCount?: number | null
  publicAnniversaryCount?: number | null
  contentCount?: number | null
  members?: AdminSpaceMember[] | null
  invitations?: AdminSpaceInvitation[] | null
  timeline?: AdminSpaceLifecycleEvent[] | null
  stories?: AdminSpaceContentItem[] | null
  photos?: AdminSpaceContentItem[] | null
  messages?: AdminSpaceContentItem[] | null
  anniversaries?: AdminSpaceContentItem[] | null
  unbind?: AdminSpaceDetailExtra | null
  restore?: AdminSpaceDetailExtra | null
  review?: AdminSpaceReviewSummary | null
}

/** 分页查询已销毁空间留档（AdminSpaceArchivePageReqVO）。 */
export interface AdminSpaceArchivePageQuery {
  current?: number
  size?: number
  keyword?: string
  spaceId?: number | null
  restored?: boolean | null
  [key: string]: unknown
}

export interface AdminSpaceArchiveConflict {
  type?: string | null
  typeText?: string | null
  conflictSpaceId?: number | null
  conflictSpaceCode?: string | null
  conflictSpaceName?: string | null
  conflictSpaceStatus?: number | null
  conflictSpaceStatusText?: string | null
  memberAmourId?: string | null
  message?: string | null
}

/** 留档列表行（AdminSpaceArchivePageRspVO）。 */
export interface AdminSpaceArchivePageItem {
  archiveId?: number | null
  spaceId?: number | null
  spaceCode?: string | null
  spaceName?: string | null
  archiveRound?: number | null
  statusBefore?: number | null
  statusBeforeText?: string | null
  visibilityBefore?: number | null
  destroyedAt?: string | null
  restoredAt?: string | null
  archiveMemberCount?: number | null
  archiveStoryCount?: number | null
  archivePhotoCount?: number | null
  archiveMessageCount?: number | null
  archiveAnniversaryCount?: number | null
  fileResourceCount?: number | null
  destroyedByAmourId?: string | null
  destroyedByDisplayName?: string | null
  creatorAmourId?: string | null
  creatorDisplayName?: string | null
  spaceDestroyed?: boolean | null
  restorable?: boolean | null
  restoreBlockReason?: string | null
  conflicts?: AdminSpaceArchiveConflict[] | null
  canRestore?: boolean | null
}

/** 留档详情（AdminSpaceArchiveDetailRspVO）。 */
export interface AdminSpaceArchiveDetail {
  archiveId?: number | null
  spaceId?: number | null
  spaceCode?: string | null
  spaceName?: string | null
  description?: string | null
  archiveRound?: number | null
  statusBefore?: number | null
  statusBeforeText?: string | null
  visibilityBefore?: number | null
  visibilityBeforeText?: string | null
  snapshotVersion?: number | null
  destroyedAt?: string | null
  restoredAt?: string | null
  destroyedByAmourId?: string | null
  destroyedByDisplayName?: string | null
  creatorAmourId?: string | null
  creatorDisplayName?: string | null
  currentSpaceStatus?: number | null
  currentSpaceStatusText?: string | null
  spaceDestroyed?: boolean | null
  restorable?: boolean | null
  restoreBlockReason?: string | null
  memberCount?: number | null
  storyCount?: number | null
  photoCount?: number | null
  messageCount?: number | null
  anniversaryCount?: number | null
  storyChapterCount?: number | null
  photoCategoryCount?: number | null
  storyImageCount?: number | null
  messageReplyCount?: number | null
  configCount?: number | null
  reviewSubmissionCount?: number | null
  publishedItemCount?: number | null
  fileResourceCount?: number | null
  conflicts?: AdminSpaceArchiveConflict[] | null
  members?: AdminSpaceMember[] | null
  timeline?: AdminSpaceLifecycleEvent[] | null
}

/** 去掉 undefined / null 字段；false / 0 / 空串保留。 */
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

/** 分页查询情侣空间：POST /admin/space/list */
export function fetchAdminSpacePage(
  payload: AdminSpacePageQuery,
): Promise<AdminPageResult<AdminSpacePageItem>> {
  return post<AdminPageResult<AdminSpacePageItem>>('/admin/space/list', compactPayload(payload))
}

/** 空间详情：POST /admin/space/detail */
export function fetchAdminSpaceDetail(spaceId: number): Promise<AdminSpaceDetail> {
  return post<AdminSpaceDetail>('/admin/space/detail', { spaceId: Number(spaceId) })
}

/** 分页查询「已销毁空间留档」：POST /admin/space/archive/list */
export function fetchAdminSpaceArchivePage(
  payload: AdminSpaceArchivePageQuery,
): Promise<AdminPageResult<AdminSpaceArchivePageItem>> {
  return post<AdminPageResult<AdminSpaceArchivePageItem>>('/admin/space/archive/list', compactPayload(payload))
}

/** 查询单条销毁留档详情：POST /admin/space/archive/detail */
export function fetchAdminSpaceArchiveDetail(archiveId: number): Promise<AdminSpaceArchiveDetail> {
  return post<AdminSpaceArchiveDetail>('/admin/space/archive/detail', { archiveId: Number(archiveId) })
}

/** 查询恋爱广场模块总开关：POST /admin/space/plaza-switch/query */
export function fetchAdminPlazaSwitch(): Promise<{ enabled: boolean }> {
  return post<{ enabled: boolean }>('/admin/space/plaza-switch/query', {})
}

/** 调整恋爱广场模块总开关：POST /admin/space/plaza-switch/update */
export function updateAdminPlazaSwitch(enabled: boolean): Promise<{ enabled: boolean }> {
  return post<{ enabled: boolean }>('/admin/space/plaza-switch/update', compactPayload({ enabled: enabled === true }))
}
