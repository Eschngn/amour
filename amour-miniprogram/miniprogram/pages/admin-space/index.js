/**
 * 管理控制台 · 空间管理（查询 + 恋爱广场开关一个写操作）。
 *
 * - onLoad 保留 guardPageReady('pages/admin-space/index', { silent: true })，不放行不发请求；
 * - 两个只读视图：空间列表（默认） / 已销毁空间（留档），用页面内分段按钮切换；
 * - iOS 在页面栈中打开空间详情和留档详情，其余端在列表上方显示详情；
 *   返回时保留列表视图和滚动位置；
 * - 调用 t2 封装的 Web 同源查询接口（/admin/space/list、/admin/space/detail、
 *   /admin/space/archive/list、/admin/space/archive/detail）；
 * - 本页唯一写操作：调整恋爱广场模块总开关（/admin/space/plaza-switch/query|update）；
 * - 明确不提供人工恢复（/admin/space/restore、/admin/space/archive/restore）与
 *   广场排序（/admin/space/plaza-order/*）等其它写操作，这些仍需在 Web 端完成；
 * - 页面内状态变量 + 单请求序号丢弃过期响应，刷新保持当前筛选，切换视图按需加载。
 */
const { guardPageReady } = require('../../utils/access-control')
const { PROFILE_ROUTE } = require('../../utils/session-constants')
const { invalidatePlazaSwitchCache } = require('../../utils/plaza-switch')
const {
  fetchAdminSpacePage,
  fetchAdminSpaceDetail,
  fetchAdminSpaceArchivePage,
  fetchAdminSpaceArchiveDetail,
  fetchAdminPlazaSwitch,
  updateAdminPlazaSwitch,
} = require('../../api/admin-space')
const { formatAdminText, describeAdminError, ADMIN_PAGE_COPY } = require('../../utils/admin-format')
const {
  DETAIL_SWIPE_DURATION,
  DETAIL_SWIPE_LOCK_SLOP,
  getWindowWidth,
  getDetailContainerStyle,
  openNativeDetail,
  closeNativeDetail,
  readSwipeTouch,
  hasSwipeEventTime,
  readSwipeEventTime,
  shouldCompleteSwipe,
} = require('../../utils/detail-swipe')

const PAGE_ROUTE = 'pages/admin-space/index'
const DEFAULT_PAGE_SIZE = 10
const EMPTY = '—'
/** 与 WXSS 中详情入场 / 离场 / 回弹动画时长保持一致。 */
const DETAIL_LEAVE_DURATION = DETAIL_SWIPE_DURATION

/** 状态筛选项（与 Web 端文案一致；0..6 均可作为筛选值，null 表示全部）。 */
const STATUS_FILTERS = [
  { value: null, label: '全部状态' },
  { value: 0, label: '等待绑定' },
  { value: 1, label: '正常' },
  { value: 2, label: '已冻结' },
  { value: 3, label: '已归档' },
  { value: 4, label: '删除等待期' },
  { value: 5, label: '双方已解绑' },
  { value: 6, label: '已销毁（留档）' },
]

/** 公开状态筛选项：全部 / 私密(0) / 公开(1)。 */
const VISIBILITY_FILTERS = [
  { value: null, label: '全部公开状态' },
  { value: 0, label: '私密' },
  { value: 1, label: '公开' },
]

/** 留档是否已恢复筛选项：全部 / 未恢复(false) / 已恢复(true)。 */
const ARCHIVE_RESTORED_FILTERS = [
  { value: null, label: '全部留档状态' },
  { value: false, label: '未恢复' },
  { value: true, label: '已恢复' },
]

const DETAIL_TABS = [
  { key: 'overview', label: '概览' },
  { key: 'members', label: '成员与邀请' },
  { key: 'content', label: '内容索引' },
  { key: 'lifecycle', label: '生命周期与恢复' },
]

const CONTENT_GROUPS = [
  { key: 'story', label: '故事', field: 'stories' },
  { key: 'photo', label: '照片', field: 'photos' },
  { key: 'message', label: '留言', field: 'messages' },
  { key: 'anniversary', label: '纪念日', field: 'anniversaries' },
]

/** 状态徽标配色（与 Web statusClass 语义一致）。 */
const STATUS_TONES = {
  0: 'amber',
  1: 'emerald',
  2: 'sky',
  3: 'slate',
  4: 'orange',
  5: 'rose',
  6: 'stone',
}

function toArray(value) {
  return Array.isArray(value) ? value : []
}

function numberOrZero(value) {
  const n = Number(value)
  return Number.isFinite(n) ? n : 0
}

function textOr(value, fallback = EMPTY) {
  const text = formatAdminText(value)
  return text === EMPTY ? fallback : text
}

function firstChar(value) {
  const text = typeof value === 'string' ? value.trim() : ''
  return text ? text.slice(0, 1) : '恋'
}

function statusTone(value) {
  return STATUS_TONES[value] || 'slate'
}

function visibilityTone(value) {
  return value === 1 ? 'emerald' : 'slate'
}

function contentVisibilityTone(value) {
  if (value === 1) return 'emerald'
  if (value === 2) return 'rose'
  return 'slate'
}

/** 公开审核摘要（列表行与详情共用，口径与 Web 一致）。 */
function buildReviewSummary(review, updateTime) {
  if (!review || typeof review !== 'object') {
    return { tone: 'none', kind: 'none', line: '暂无记录', sub: '' }
  }
  if (review.pending) {
    return {
      tone: 'amber',
      kind: 'pending',
      line: `待审核 ${numberOrZero(review.pendingItemCount)} 项`,
      sub: textOr(review.reviewTypeText, '公开审核'),
    }
  }
  if (review.lastReviewStatus) {
    const approved = review.lastReviewStatus === 'APPROVED'
    return {
      tone: approved ? 'emerald' : 'rose',
      kind: 'last',
      line: textOr(review.lastReviewStatusText, review.lastReviewStatus),
      sub: formatAdminText(review.lastReviewAt || updateTime),
      rejectReason: formatAdminText(review.rejectReason) === EMPTY ? '' : formatAdminText(review.rejectReason),
    }
  }
  return { tone: 'none', kind: 'none', line: '暂无记录', sub: '' }
}

/** 空间列表行 → 视图模型。 */
function buildSpaceRow(row) {
  const item = row && typeof row === 'object' ? row : {}
  const members = toArray(item.members).map((member, index) => {
    const m = member && typeof member === 'object' ? member : {}
    const displayName = textOr(m.displayName, '恋人')
    return {
      key: `${m.memberRole ?? ''}-${m.amourId ?? ''}-${m.status ?? ''}-${index}`,
      amourId: formatAdminText(m.amourId),
      displayName,
      avatar: typeof m.avatar === 'string' ? m.avatar : '',
      initial: firstChar(displayName),
      roleText: formatAdminText(m.roleText),
      statusText: formatAdminText(m.statusText),
      showStatus: m.status !== 1 && !!m.statusText,
    }
  })
  const review = buildReviewSummary(item.review, item.updateTime)
  const storyCount = numberOrZero(item.storyCount)
  const photoCount = numberOrZero(item.photoCount)
  const messageCount = numberOrZero(item.messageCount)
  const anniversaryCount = numberOrZero(item.anniversaryCount)
  const restorable = item.restorable === true
  return {
    spaceId: item.spaceId,
    spaceName: textOr(item.spaceName, '未命名空间'),
    spaceCode: formatAdminText(item.spaceCode),
    status: item.status,
    statusText: formatAdminText(item.statusText),
    statusTone: statusTone(item.status),
    visibility: item.visibility,
    visibilityText: textOr(item.visibilityText, '私密'),
    visibilityTone: visibilityTone(item.visibility),
    members,
    hasMembers: members.length > 0,
    contentCount: numberOrZero(item.contentCount),
    contentBreakdown: `故事 ${storyCount} · 照片 ${photoCount} · 留言 ${messageCount} · 纪念日 ${anniversaryCount}`,
    storyCount,
    photoCount,
    messageCount,
    anniversaryCount,
    memberCount: numberOrZero(item.memberCount),
    activeMemberCount: numberOrZero(item.activeMemberCount),
    restorable,
    restoreLabel: restorable ? '可恢复' : '暂不可恢复',
    restoreTone: restorable ? 'emerald' : 'rose',
    restoreBlockReason: formatAdminText(item.restoreBlockReason),
    conflictSpaceCount: numberOrZero(item.conflictSpaceCount),
    autoClosableConflictSpaceCount: numberOrZero(item.autoClosableConflictSpaceCount),
    review,
  }
}

/** 详情字段键值卡片：空值统一显示 —。 */
function buildDetail(detail) {
  const d = detail && typeof detail === 'object' ? detail : {}
  const members = toArray(d.members).map((member, index) => {
    const m = member && typeof member === 'object' ? member : {}
    const displayName = textOr(m.displayName, '恋人')
    return {
      key: `${m.memberRole ?? ''}-${m.amourId ?? ''}-${m.status ?? ''}-${index}`,
      displayName,
      avatar: typeof m.avatar === 'string' ? m.avatar : '',
      initial: firstChar(displayName),
      roleText: formatAdminText(m.roleText),
      amourId: formatAdminText(m.amourId),
      statusText: formatAdminText(m.statusText),
      joinedAt: formatAdminText(m.joinedAt),
      leftAt: formatAdminText(m.leftAt),
      hasLeftAt: formatAdminText(m.leftAt) !== EMPTY,
    }
  })
  const invitations = toArray(d.invitations).map((invitation, index) => {
    const v = invitation && typeof invitation === 'object' ? invitation : {}
    return {
      key: `${v.invitationId ?? ''}-${index}`,
      inviteeName: textOr(v.inviteeName, '链接邀请'),
      inviterName: formatAdminText(v.inviterName),
      statusText: formatAdminText(v.statusText),
      expiresAt: formatAdminText(v.expiresAt),
      acceptedAt: formatAdminText(v.acceptedAt),
      tokenMasked: formatAdminText(v.tokenMasked),
    }
  })
  const contentGroups = CONTENT_GROUPS.map((group) => {
    const items = toArray(d[group.field]).map((entry, index) => {
      const c = entry && typeof entry === 'object' ? entry : {}
      return {
        key: `${c.contentType ?? group.key}-${c.contentId ?? ''}-${index}`,
        title: textOr(c.title, '未命名'),
        visibilityText: formatAdminText(c.visibilityText),
        visibilityTone: contentVisibilityTone(c.visibility),
        deleted: c.deleted === true,
        authorName: formatAdminText(c.authorName),
        updateTime: formatAdminText(c.updateTime),
      }
    })
    return { key: group.key, label: group.label, count: items.length, items, hasItems: items.length > 0 }
  })
  const timeline = toArray(d.timeline).map((event, index) => {
    const e = event && typeof event === 'object' ? event : {}
    return {
      key: `timeline-${index}`,
      time: formatAdminText(e.time),
      title: textOr(e.title, '未命名事件'),
      description: formatAdminText(e.description),
      hasDescription: formatAdminText(e.description) !== EMPTY,
    }
  })
  const unbindRaw = d.unbind && typeof d.unbind === 'object' ? d.unbind : null
  let unbind = { kind: 'none', pending: false, latest: false }
  if (unbindRaw && unbindRaw.pending) {
    unbind = {
      kind: 'pending',
      pending: true,
      latest: false,
      requesterName: textOr(unbindRaw.requesterName, '未知用户'),
      requesterAmourId: formatAdminText(unbindRaw.requesterAmourId),
      requestedAt: formatAdminText(unbindRaw.requestedAt),
    }
  } else if (unbindRaw && unbindRaw.latestStatus) {
    unbind = {
      kind: 'latest',
      pending: false,
      latest: true,
      latestStatusText: formatAdminText(unbindRaw.latestStatusText),
      latestResolvedAt: formatAdminText(unbindRaw.latestResolvedAt),
    }
  }
  const restoreRaw = d.restore && typeof d.restore === 'object' ? d.restore : null
  const confirmations = toArray(restoreRaw && restoreRaw.confirmations).map((confirm, index) => {
    const c = confirm && typeof confirm === 'object' ? confirm : {}
    return {
      key: `${c.amourId ?? ''}-${c.confirmedAt ?? ''}-${index}`,
      line: `${textOr(c.displayName, '恋人')}（${formatAdminText(c.amourId)}）· ${formatAdminText(c.confirmedAt)}`,
    }
  })
  const conflictSpaces = toArray(restoreRaw && restoreRaw.conflictSpaces).map((conflict, index) => {
    const c = conflict && typeof conflict === 'object' ? conflict : {}
    const autoClosable = c.autoClosable === true
    return {
      key: `${c.spaceId ?? ''}-${index}`,
      line: `ID ${formatAdminText(c.spaceId)} · ${textOr(c.spaceName, '未命名空间')} · ${formatAdminText(c.statusText)} · 有效成员 ${numberOrZero(c.activeMemberCount)}`,
      note: autoClosable ? '恢复时自动安全关闭' : textOr(c.blockReason, '需先处理后再恢复'),
      noteTone: autoClosable ? 'emerald' : 'rose',
    }
  })
  const restore = {
    exists: !!restoreRaw,
    restorable: !!(restoreRaw && restoreRaw.restorable),
    restoreBlockReason: formatAdminText(restoreRaw && restoreRaw.restoreBlockReason),
    conditionText: restoreRaw && restoreRaw.restorable
      ? '满足'
      : textOr(restoreRaw && restoreRaw.restoreBlockReason, '不满足'),
    confirmedCount: numberOrZero(restoreRaw && restoreRaw.confirmedCount),
    requiredCount: numberOrZero(restoreRaw && restoreRaw.requiredCount),
    confirmations,
    hasConfirmations: confirmations.length > 0,
    conflictSpaces,
    hasConflictSpaces: conflictSpaces.length > 0,
  }
  const reviewRaw = d.review && typeof d.review === 'object' ? d.review : null
  const review = {
    pending: !!(reviewRaw && reviewRaw.pending),
    lastReviewStatus: !!(reviewRaw && reviewRaw.lastReviewStatus),
    pendingItemCount: numberOrZero(reviewRaw && reviewRaw.pendingItemCount),
    reviewTypeText: textOr(reviewRaw && reviewRaw.reviewTypeText, '公开审核'),
    lastReviewStatusText: formatAdminText(reviewRaw && reviewRaw.lastReviewStatusText),
    lastReviewAt: formatAdminText(reviewRaw && reviewRaw.lastReviewAt),
    submittedAt: formatAdminText((reviewRaw && reviewRaw.lastReviewAt) || d.updateTime),
    rejectReason: formatAdminText(reviewRaw && reviewRaw.rejectReason),
    hasRejectReason: formatAdminText(reviewRaw && reviewRaw.rejectReason) !== EMPTY,
  }
  const overviewFields = [
    { label: '创建时间', value: formatAdminText(d.createTime) },
    { label: '最后更新', value: formatAdminText(d.updateTime) },
    { label: '恋爱开始', value: formatAdminText(d.loveStartTime) },
    { label: '首次公开', value: formatAdminText(d.publicAt) },
    { label: '冻结/归档', value: formatAdminText(d.archivedAt) },
    { label: '解绑时间', value: formatAdminText(d.deletedAt) },
  ]
  const counts = {
    storyCount: numberOrZero(d.storyCount),
    photoCount: numberOrZero(d.photoCount),
    messageCount: numberOrZero(d.messageCount),
    anniversaryCount: numberOrZero(d.anniversaryCount),
    contentCount: d.contentCount === null || d.contentCount === undefined ? EMPTY : formatAdminText(d.contentCount),
  }
  return {
    spaceId: formatAdminText(d.spaceId),
    spaceName: textOr(d.spaceName, '未命名空间'),
    spaceCode: formatAdminText(d.spaceCode),
    description: textOr(d.description, '暂无空间简介'),
    status: d.status,
    statusText: formatAdminText(d.statusText),
    statusTone: statusTone(d.status),
    visibilityText: textOr(d.visibilityText, '私密'),
    visibilityTone: visibilityTone(d.visibility),
    overviewFields,
    counts,
    review,
    members,
    hasMembers: members.length > 0,
    invitations,
    hasInvitations: invitations.length > 0,
    contentGroups,
    timeline,
    hasTimeline: timeline.length > 0,
    unbind,
    restore,
  }
}

/** 留档列表行 → 视图模型。 */
function buildArchiveTone(row) {
  if (row.restoredAt) return { label: '已恢复', tone: 'emerald' }
  if (row.restorable === true) return { label: '可恢复', tone: 'amber' }
  return { label: '存在冲突', tone: 'rose' }
}

function buildArchiveRow(row) {
  const item = row && typeof row === 'object' ? row : {}
  const storyCount = numberOrZero(item.archiveStoryCount)
  const photoCount = numberOrZero(item.archivePhotoCount)
  const messageCount = numberOrZero(item.archiveMessageCount)
  const anniversaryCount = numberOrZero(item.archiveAnniversaryCount)
  const status = buildArchiveTone(item)
  const restoredAt = formatAdminText(item.restoredAt)
  const restored = restoredAt !== EMPTY
  const blockReason = formatAdminText(item.restoreBlockReason)
  const conflicts = toArray(item.conflicts).map((conflict, index) => {
    const c = conflict && typeof conflict === 'object' ? conflict : {}
    const typeText = textOr(c.typeText || c.type, '冲突')
    const message = formatAdminText(c.message)
    return {
      key: `${c.type ?? ''}-${c.conflictSpaceId ?? ''}-${index}`,
      line: `${typeText}：${message}`,
    }
  })
  return {
    archiveId: item.archiveId,
    spaceId: formatAdminText(item.spaceId),
    spaceName: textOr(item.spaceName, '未命名空间'),
    spaceCode: formatAdminText(item.spaceCode),
    archiveRound: numberOrZero(item.archiveRound) || 1,
    creatorDisplayName: textOr(item.creatorDisplayName, '恋人'),
    creatorAmourId: formatAdminText(item.creatorAmourId),
    destroyedByDisplayName: textOr(item.destroyedByDisplayName, '恋人'),
    destroyedByAmourId: formatAdminText(item.destroyedByAmourId),
    destroyedAt: formatAdminText(item.destroyedAt),
    hasRestoredAt: restored,
    restoredLine: restored ? `恢复于 ${restoredAt}` : '',
    statusLabel: status.label,
    statusTone: status.tone,
    blockReason: !restored && blockReason !== EMPTY ? blockReason : '',
    hasBlockReason: !restored && blockReason !== EMPTY,
    totalContent: storyCount + photoCount + messageCount + anniversaryCount,
    contentBreakdown: `故事 ${storyCount} · 照片 ${photoCount} · 留言 ${messageCount} · 纪念日 ${anniversaryCount}`,
    archiveMemberCount: numberOrZero(item.archiveMemberCount),
    archiveStoryCount: storyCount,
    archivePhotoCount: photoCount,
    archiveMessageCount: messageCount,
    archiveAnniversaryCount: anniversaryCount,
    fileResourceCount: numberOrZero(item.fileResourceCount),
    spaceDestroyed: item.spaceDestroyed === true,
    spaceDestroyedText: item.spaceDestroyed === true ? '是（仍为已销毁状态）' : '否（已被恢复或改写）',
    restorable: item.restorable === true,
    statusBeforeText: formatAdminText(item.statusBeforeText),
    visibilityBeforeText: formatAdminText(item.visibilityBeforeText),
    conflicts,
    conflictsCount: conflicts.length,
    hasConflicts: conflicts.length > 0,
  }
}

/** 留档详情 → 视图模型。 */
function buildArchiveDetail(detail) {
  const d = detail && typeof detail === 'object' ? detail : {}
  const status = buildArchiveTone(d)
  const restoredAt = formatAdminText(d.restoredAt)
  const restored = restoredAt !== EMPTY
  const blockReason = formatAdminText(d.restoreBlockReason)
  const conflicts = toArray(d.conflicts).map((conflict, index) => {
    const c = conflict && typeof conflict === 'object' ? conflict : {}
    const typeText = textOr(c.typeText || c.type, '冲突')
    const message = formatAdminText(c.message)
    const spaceIdText = formatAdminText(c.conflictSpaceId)
    const hasSpace = spaceIdText !== EMPTY
    return {
      key: `${c.type ?? ''}-${c.conflictSpaceId ?? ''}-${index}`,
      line: `${typeText}：${message}`,
      conflictSpaceLine: hasSpace
        ? `ID ${spaceIdText} · ${textOr(c.conflictSpaceName, '未命名空间')}`
        : '',
      hasSpace,
    }
  })
  const members = toArray(d.members).map((member, index) => {
    const m = member && typeof member === 'object' ? member : {}
    const displayName = textOr(m.displayName, '恋人')
    return {
      key: `${m.memberRole ?? ''}-${m.amourId ?? ''}-${index}`,
      displayName,
      avatar: typeof m.avatar === 'string' ? m.avatar : '',
      initial: firstChar(displayName),
      amourId: formatAdminText(m.amourId),
      roleText: formatAdminText(m.roleText),
      statusText: formatAdminText(m.statusText),
      joinedAt: formatAdminText(m.joinedAt),
      leftAt: formatAdminText(m.leftAt),
      hasLeftAt: formatAdminText(m.leftAt) !== EMPTY,
    }
  })
  const timeline = toArray(d.timeline).map((event, index) => {
    const e = event && typeof event === 'object' ? event : {}
    return {
      key: `archive-timeline-${index}`,
      time: formatAdminText(e.time),
      title: textOr(e.title, '未命名事件'),
      description: formatAdminText(e.description),
      hasDescription: formatAdminText(e.description) !== EMPTY,
    }
  })
  const snapshotVersion = formatAdminText(d.snapshotVersion)
  return {
    archiveId: formatAdminText(d.archiveId),
    spaceId: formatAdminText(d.spaceId),
    spaceCode: formatAdminText(d.spaceCode),
    spaceName: textOr(d.spaceName, '未命名空间'),
    description: textOr(d.description, '暂无空间简介'),
    archiveRound: numberOrZero(d.archiveRound) || 1,
    statusLabel: status.label,
    statusTone: status.tone,
    restoredAt: restored ? restoredAt : '尚未恢复',
    hasRestoredAt: restored,
    blockBanner: !restored && d.restorable !== true && blockReason !== EMPTY
      ? `当前无法恢复：${blockReason}`
      : '',
    hasBlockBanner: !restored && d.restorable !== true && blockReason !== EMPTY,
    restorableText: d.restorable === true ? '可恢复' : '不可恢复',
    restoreBlockReason: blockReason,
    counts: {
      storyCount: numberOrZero(d.storyCount),
      photoCount: numberOrZero(d.photoCount),
      messageCount: numberOrZero(d.messageCount),
      anniversaryCount: numberOrZero(d.anniversaryCount),
    },
    basicFields: [
      { label: '销毁时间', value: formatAdminText(d.destroyedAt) },
      { label: '恢复时间', value: restored ? restoredAt : '尚未恢复' },
      { label: '创建者', value: `${textOr(d.creatorDisplayName, '恋人')}（${formatAdminText(d.creatorAmourId)}）` },
      { label: '销毁操作者', value: `${textOr(d.destroyedByDisplayName, '恋人')}（${formatAdminText(d.destroyedByAmourId)}）` },
      { label: '销毁前状态', value: formatAdminText(d.statusBeforeText) },
      { label: '销毁前公开状态', value: formatAdminText(d.visibilityBeforeText) },
      { label: '当前空间状态', value: formatAdminText(d.currentSpaceStatusText) },
      { label: '空间仍为已销毁', value: d.spaceDestroyed === true ? '是' : '否' },
      { label: '可恢复', value: d.restorable === true ? '是' : '否' },
      { label: '恢复阻止原因', value: formatAdminText(d.restoreBlockReason) },
      { label: '图片资源引用', value: `${numberOrZero(d.fileResourceCount)} 个` },
      { label: '快照版本', value: snapshotVersion === EMPTY ? 'v—' : `v${snapshotVersion}` },
    ],
    integrityItems: [
      { label: '成员', value: numberOrZero(d.memberCount) },
      { label: '故事章节', value: numberOrZero(d.storyChapterCount) },
      { label: '故事图片', value: numberOrZero(d.storyImageCount) },
      { label: '相册分类', value: numberOrZero(d.photoCategoryCount) },
      { label: '留言回复', value: numberOrZero(d.messageReplyCount) },
      { label: '空间配置', value: numberOrZero(d.configCount) },
      { label: '审核提交', value: numberOrZero(d.reviewSubmissionCount) },
      { label: '已发布版本', value: numberOrZero(d.publishedItemCount) },
    ],
    conflicts,
    hasConflicts: conflicts.length > 0,
    members,
    hasMembers: members.length > 0,
    timeline,
    hasTimeline: timeline.length > 0,
  }
}

Page({
  data: {
    pageReady: false,
    /** 顶层视图：spaces（空间列表） / archives（已销毁空间留档）。 */
    view: 'spaces',
    statusFilters: STATUS_FILTERS,
    visibilityFilters: VISIBILITY_FILTERS,
    archiveRestoredFilters: ARCHIVE_RESTORED_FILTERS,
    statusLabel: STATUS_FILTERS[0].label,
    visibilityLabel: VISIBILITY_FILTERS[0].label,
    archiveRestoredLabel: ARCHIVE_RESTORED_FILTERS[0].label,
    detailTabs: DETAIL_TABS,
    copy: {
      loading: ADMIN_PAGE_COPY.loading,
      loadFailed: ADMIN_PAGE_COPY.loadFailed,
    },

    /* -------------------- 恋爱广场开关（本页唯一写操作） -------------------- */
    plazaSwitchEnabled: true,
    plazaSwitchLoaded: false,
    plazaSwitchLoading: false,
    plazaSwitchSaving: false,
    plazaSwitchError: '',

    /* -------------------- 空间列表 -------------------- */
    spaceQuery: { keyword: '', status: null, visibility: null },
    statusIndex: 0,
    visibilityIndex: 0,
    spaceCurrent: 1,
    spaceSize: DEFAULT_PAGE_SIZE,
    spaceTotal: 0,
    spaceTotalPages: 1,
    spaceRows: [],
    spaceLoading: false,
    spaceError: '',
    spaceLoaded: false,
    spaceHasPrev: false,
    spaceHasNext: false,
    spaceCanLoadMore: false,
    /* 列表滚动位置：进入详情前记录，返回后由 scroll-top 对齐恢复。 */
    listScrollTop: 0,

    /* -------------------- 详情页面容器（空间 / 留档详情共用） -------------------- */
    nativeDetail: false,
    containerVisible: false,
    containerStyle: '',
    /* -------------------- 空间详情（同页子视图） -------------------- */
    detailVisible: false,
    detailClosing: false,
    detailClosingView: null,
    detailOffset: 0,
    detailTransition: false,
    detailDragging: false,
    detailLoading: false,
    detailError: '',
    detail: null,
    detailSpaceId: null,
    activeTab: 'overview',

    /* -------------------- 留档列表 -------------------- */
    archiveQuery: { keyword: '', restored: null },
    archiveRestoredIndex: 0,
    archiveCurrent: 1,
    archiveSize: DEFAULT_PAGE_SIZE,
    archiveTotal: 0,
    archiveTotalPages: 1,
    archiveRows: [],
    archiveLoading: false,
    archiveError: '',
    archiveLoaded: false,
    archiveHasPrev: false,
    archiveHasNext: false,
    archiveCanLoadMore: false,

    /* -------------------- 留档详情（同页子视图） -------------------- */
    archiveDetailVisible: false,
    archiveDetailClosing: false,
    archiveDetailClosingView: null,
    archiveDetailOffset: 0,
    archiveDetailTransition: false,
    archiveDetailDragging: false,
    archiveDetailLoading: false,
    archiveDetailError: '',
    archiveDetail: null,
    archiveDetailId: null,
  },

  onLoad(options) {
    const detailId = options?.detailId
    this._nativeDetailId = typeof detailId === 'string' && detailId.trim() ? detailId : null
    this._nativeArchive = options?.view === 'archives'
    this._switchSeq = 0
    this._spaceSeq = 0
    this._detailSeq = 0
    this._archiveSeq = 0
    this._archiveDetailSeq = 0
    this._detailCloseTimer = null
    this._archiveDetailCloseTimer = null
    this._spaceDetailSwipe = null
    this._spaceDetailSwipeTimer = null
    this._archiveDetailSwipe = null
    this._archiveDetailSwipeTimer = null
    this._ready = false
    this._listScrollTop = 0
    this._savedDetailScrollTop = 0
    this.setData({
      pageReady: false,
      nativeDetail: this._nativeDetailId !== null,
      view: this._nativeArchive ? 'archives' : 'spaces',
      containerStyle: getDetailContainerStyle(),
    })
    return this._bootstrap()
  },

  onUnload() {
    this._detailSeq += 1
    this._archiveDetailSeq += 1
    this._clearDetailCloseTimer()
    this._clearArchiveDetailCloseTimer()
    this._clearDetailSwipeTimer('space')
    this._clearDetailSwipeTimer('archive')
  },

  async _bootstrap() {
    let allowed = false
    try {
      allowed = await guardPageReady(PAGE_ROUTE, { silent: true })
    } catch (error) {
      allowed = false
    }
    if (!allowed) return
    this._ready = true
    this.setData({ pageReady: true })
    if (this.data.nativeDetail) {
      return this._nativeArchive
        ? this.openArchiveDetail(this._nativeDetailId)
        : this.openSpaceDetail(this._nativeDetailId)
    }
    this.loadPlazaSwitch()
    if (this.data.view === 'archives') this.loadArchives()
    else this.loadSpaces()
  },

  /* ============================ 恋爱广场开关 ============================ */

  /** 加载恋爱广场开关；独立序号丢弃过期响应。 */
  async loadPlazaSwitch() {
    const requestId = (this._switchSeq || 0) + 1
    this._switchSeq = requestId
    this.setData({ plazaSwitchLoading: true, plazaSwitchError: '' })
    try {
      const result = await fetchAdminPlazaSwitch()
      if (requestId !== this._switchSeq) return
      const data = result && typeof result === 'object' ? result : {}
      this.setData({
        plazaSwitchEnabled: data.enabled !== false,
        plazaSwitchLoaded: true,
        plazaSwitchLoading: false,
        plazaSwitchError: '',
      })
    } catch (error) {
      if (requestId !== this._switchSeq) return
      this.setData({
        plazaSwitchLoading: false,
        plazaSwitchError: describeAdminError(error, '恋爱广场开关加载失败'),
      })
    }
  },

  /** 切换恋爱广场开关：先确认影响范围，确认后才调用写接口，成功后刷新状态。 */
  onTogglePlazaSwitch() {
    if (!this._ready) return
    if (this.data.plazaSwitchLoading || this.data.plazaSwitchSaving) return
    const nextEnabled = !this.data.plazaSwitchEnabled
    const actionText = nextEnabled ? '开启广场' : '关闭广场'
    wx.showModal({
      title: actionText,
      content: nextEnabled
        ? '开启后，Web 端与小程序端会恢复恋爱广场入口与公开访问。'
        : '关闭后，Web 端进入会跳转登录页、小程序端进入会落在「我的」，两端入口同时隐藏，公开接口会拒绝访问，已公开内容暂停展示。',
      confirmText: nextEnabled ? '确认开启' : '确认关闭',
      confirmColor: '#b85060',
      success: (result) => {
        if (result && result.confirm) this._submitPlazaSwitch(nextEnabled)
      },
    })
  },

  async _submitPlazaSwitch(nextEnabled) {
    if (this.data.plazaSwitchSaving) return
    this.setData({ plazaSwitchSaving: true, plazaSwitchError: '' })
    try {
      const result = await updateAdminPlazaSwitch(nextEnabled)
      const data = result && typeof result === 'object' ? result : {}
      this.setData({
        plazaSwitchEnabled: data.enabled !== false,
        plazaSwitchLoaded: true,
        plazaSwitchSaving: false,
        plazaSwitchError: '',
      })
      // 两端共用同一开关：写成功后立即作废小程序内的 60 秒缓存，
      // 避免底部 Tab 与广场页在本机还按旧值渲染到下一次自然过期。
      invalidatePlazaSwitchCache()
      wx.showToast({
        title: nextEnabled ? '恋爱广场已开启' : '恋爱广场已关闭',
        icon: 'success',
      })
      // 写操作成功后重新读取开关状态，以服务端结果为准。
      this.loadPlazaSwitch()
    } catch (error) {
      const message = describeAdminError(error, '恋爱广场开关保存失败')
      this.setData({
        plazaSwitchSaving: false,
        plazaSwitchError: message,
      })
      wx.showToast({ title: message, icon: 'none' })
    }
  },

  /* ============================ 返回层级 ============================ */

  /** 导航栏返回：详情子视图打开时先回到当前菜单列表，列表态才退出页面栈。 */
  onNavBack() {
    if (this.data.nativeDetail) {
      closeNativeDetail(this, `/${PAGE_ROUTE}?view=${this.data.view}`)
      return
    }
    if (this.data.detailVisible) {
      this.onCloseSpaceDetail()
      return
    }
    if (this.data.archiveDetailVisible) {
      this.onCloseArchiveDetail()
      return
    }
    this.leavePage()
  },

  /** 列表态退出页面：页面栈内有上一页时正常返回，直达本页（栈底）时兜底回「我的」。 */
  leavePage() {
    const pages = typeof getCurrentPages === 'function' ? getCurrentPages() : []
    if (Array.isArray(pages) && pages.length > 1) {
      wx.navigateBack({ delta: 1, fail: () => this.backToProfile() })
      return
    }
    this.backToProfile()
  },

  backToProfile() {
    wx.reLaunch({ url: PROFILE_ROUTE })
  },

  /**
   * 活动中的触摸手势由 touchend 按自定义阈值收尾，不能被 page-container 抢先关闭。
   * 安卓返回键 / navigateBack 等没有活动触摸的系统返回仍逐级关闭当前详情。
   */
  onDetailBeforeLeave() {
    if (this._spaceDetailSwipe || this._archiveDetailSwipe) return
    if (this.data.detailVisible) {
      this._beginCloseSpaceDetail(0)
      return
    }
    if (this.data.archiveDetailVisible) {
      this._beginCloseArchiveDetail(0)
    }
  },

  /** page-container 离场动画结束：收尾关闭态，避免容器残留。 */
  onDetailAfterLeave() {
    if (this.data.detailVisible || this.data.archiveDetailVisible) return
    if (this.data.detailClosing) {
      this._finishSpaceDetailClose()
      return
    }
    if (this.data.archiveDetailClosing) {
      this._finishArchiveDetailClose()
      return
    }
    this._finishSpaceDetailClose()
  },

  /* ============================ 上一级列表位置 ============================ */

  /** 列表 scroll-view 滚动时记录停留位置，供进入详情后再返回时恢复。 */
  onListScroll(event) {
    const top = event && event.detail ? Number(event.detail.scrollTop) : NaN
    if (Number.isFinite(top) && top >= 0) this._listScrollTop = top
  },

  /** 进入详情前记住上一级列表的滚动位置（筛选、页码与已加载数据随页面保留）。 */
  _captureListPosition() {
    const tracked = Number(this._listScrollTop)
    const fallback = Number(this.data.listScrollTop)
    const top = Number.isFinite(tracked) && tracked >= 0
      ? tracked
      : (Number.isFinite(fallback) && fallback >= 0 ? fallback : 0)
    this._savedDetailScrollTop = top
  },

  /** 返回上一级后显式对齐列表滚动位置，避免容器进出导致滚动位置丢失。 */
  _restoreListPosition() {
    const saved = Number(this._savedDetailScrollTop)
    const target = Number.isFinite(saved) && saved >= 0 ? saved : 0
    if (this.data.listScrollTop === target) return
    this.setData({ listScrollTop: target })
  },

  /* ============================ 视图切换 ============================ */

  onSwitchView(event) {
    const target = event && event.currentTarget && event.currentTarget.dataset
      ? event.currentTarget.dataset.view
      : ''
    if (target !== 'spaces' && target !== 'archives') return
    if (!this._ready) return
    if (this.data.view === target) return
    if (this.data.nativeDetail) {
      this.getOpenerEventChannel?.()?.emit?.('switchSpaceView', target)
      closeNativeDetail(this, `/${PAGE_ROUTE}?view=${target}`)
      return
    }
    // 切换顶层视图时关闭同页详情子视图，避免详情覆盖新视图。
    this._detailSeq = (this._detailSeq || 0) + 1
    this._archiveDetailSeq = (this._archiveDetailSeq || 0) + 1
    this._clearDetailCloseTimer()
    this._clearArchiveDetailCloseTimer()
    this._clearDetailSwipeTimer('space')
    this._clearDetailSwipeTimer('archive')
    this._spaceDetailSwipe = null
    this._archiveDetailSwipe = null
    this.setData({
      containerVisible: false,
      view: target,
      detailVisible: false,
      detailClosing: false,
      detailClosingView: null,
      detailOffset: 0,
      detailTransition: false,
      detailDragging: false,
      detailLoading: false,
      detailError: '',
      detail: null,
      detailSpaceId: null,
      archiveDetailVisible: false,
      archiveDetailClosing: false,
      archiveDetailClosingView: null,
      archiveDetailOffset: 0,
      archiveDetailTransition: false,
      archiveDetailDragging: false,
      archiveDetailLoading: false,
      archiveDetailError: '',
      archiveDetail: null,
      archiveDetailId: null,
    })
    if (target === 'archives' && !this.data.archiveLoaded && !this.data.archiveLoading) {
      this.loadArchives()
    }
    if (target === 'spaces' && !this.data.spaceLoaded && !this.data.spaceLoading) {
      this.loadSpaces()
    }
  },

  /* ============================ 空间列表 ============================ */

  onSpaceKeywordInput(event) {
    const value = event && event.detail ? event.detail.value : ''
    this.setData({ 'spaceQuery.keyword': typeof value === 'string' ? value : '' })
  },

  onSpaceKeywordConfirm() {
    this.applySpaceFilters()
  },

  onStatusChange(event) {
    const index = Number(event && event.detail ? event.detail.value : 0)
    const safeIndex = Number.isInteger(index) && index >= 0 && index < STATUS_FILTERS.length ? index : 0
    const filter = STATUS_FILTERS[safeIndex]
    this.setData({ statusIndex: safeIndex, statusLabel: filter.label, 'spaceQuery.status': filter.value })
    this.applySpaceFilters()
  },

  onVisibilityChange(event) {
    const index = Number(event && event.detail ? event.detail.value : 0)
    const safeIndex = Number.isInteger(index) && index >= 0 && index < VISIBILITY_FILTERS.length ? index : 0
    const filter = VISIBILITY_FILTERS[safeIndex]
    this.setData({ visibilityIndex: safeIndex, visibilityLabel: filter.label, 'spaceQuery.visibility': filter.value })
    this.applySpaceFilters()
  },

  /** 查询：重置到第 1 页；若已在第 1 页则直接重新加载。 */
  applySpaceFilters() {
    if (!this._ready) return
    if (this.data.spaceCurrent !== 1) {
      this.setData({ spaceCurrent: 1 })
      this.loadSpaces({ force: true })
      return
    }
    this.loadSpaces({ force: true })
  },

  onSpaceReset() {
    if (!this._ready) return
    this.setData({
      spaceQuery: { keyword: '', status: null, visibility: null },
      statusIndex: 0,
      visibilityIndex: 0,
      statusLabel: STATUS_FILTERS[0].label,
      visibilityLabel: VISIBILITY_FILTERS[0].label,
      spaceCurrent: 1,
    })
    this.loadSpaces({ force: true })
  },

  /** 刷新：保持当前筛选与页码。 */
  onSpaceRefresh() {
    if (!this._ready) return
    this.loadSpaces({ force: true })
  },

  onSpacePrev() {
    if (!this._ready || this.data.spaceLoading || this.data.spaceCurrent <= 1) return
    this.setData({ spaceCurrent: this.data.spaceCurrent - 1 })
    this.loadSpaces({ force: true })
  },

  onSpaceNext() {
    if (!this._ready || this.data.spaceLoading || !this.data.spaceHasNext) return
    this.setData({ spaceCurrent: this.data.spaceCurrent + 1 })
    this.loadSpaces({ force: true })
  },

  /** 加载更多：在列表末尾追加下一页（去重 ids 由 spaceId 决定）。 */
  onSpaceLoadMore() {
    if (!this._ready || this.data.spaceLoading || !this.data.spaceCanLoadMore) return
    this.loadSpaces({ append: true })
  },

  onSpaceRetry() {
    if (!this._ready) return
    this.loadSpaces({ force: true })
  },

  buildSpacePayload(current) {
    const query = this.data.spaceQuery || {}
    const keyword = typeof query.keyword === 'string' ? query.keyword.trim() : ''
    const payload = {
      current,
      size: this.data.spaceSize,
    }
    if (keyword) payload.keyword = keyword
    if (typeof query.status === 'number') payload.status = query.status
    if (typeof query.visibility === 'number') payload.visibility = query.visibility
    return payload
  },

  /**
   * 加载空间列表。
   * @param {{ force?: boolean, append?: boolean }} options
   */
  async loadSpaces(options) {
    const opts = options && typeof options === 'object' ? options : {}
    const requestId = (this._spaceSeq || 0) + 1
    this._spaceSeq = requestId
    const append = opts.append === true
    const current = append ? this.data.spaceCurrent + 1 : this.data.spaceCurrent
    // 「加载更多」失败时保留已加载行；全新加载失败才清空。
    const payload = this.buildSpacePayload(current)
    this.setData({
      spaceLoading: true,
      spaceError: '',
      spaceRows: append ? this.data.spaceRows : [],
    })
    try {
      const result = await fetchAdminSpacePage(payload)
      if (requestId !== this._spaceSeq) return
      const page = result && typeof result === 'object' ? result : {}
      const records = toArray(page.records)
      const mapped = records.map(row => buildSpaceRow(row))
      const total = numberOrZero(page.total)
      const size = numberOrZero(payload.size) || DEFAULT_PAGE_SIZE
      const totalPages = Math.max(1, Math.ceil(total / size))
      const nextRows = append ? this.data.spaceRows.concat(mapped) : mapped
      const nextCurrent = append ? current : numberOrZero(payload.current) || 1
      this.setData({
        spaceRows: nextRows,
        spaceTotal: total,
        spaceCurrent: nextCurrent,
        spaceTotalPages: totalPages,
        spaceHasPrev: nextCurrent > 1,
        spaceHasNext: nextCurrent < totalPages,
        spaceCanLoadMore: nextCurrent < totalPages && mapped.length > 0,
        spaceLoaded: true,
        spaceLoading: false,
        spaceError: '',
      })
    } catch (error) {
      if (requestId !== this._spaceSeq) return
      if (append) {
        this.setData({
          spaceLoading: false,
          spaceError: describeAdminError(error, '空间列表加载失败'),
        })
        return
      }
      this.setData({
        spaceRows: [],
        spaceTotal: 0,
        spaceTotalPages: 1,
        spaceHasPrev: false,
        spaceHasNext: false,
        spaceCanLoadMore: false,
        spaceLoaded: true,
        spaceLoading: false,
        spaceError: describeAdminError(error, '空间列表加载失败'),
      })
    }
  },

  /* ============================ 空间详情 ============================ */

  onOpenSpaceDetail(event) {
    if (!this._ready) return
    const dataset = event && event.currentTarget ? event.currentTarget.dataset : null
    const spaceId = dataset ? dataset.spaceId : null
    if (spaceId === undefined || spaceId === null || spaceId === '') return
    if (openNativeDetail(this, PAGE_ROUTE, `detailId=${encodeURIComponent(spaceId)}`, {
      switchSpaceView: view => this.onSwitchView({ currentTarget: { dataset: { view } } }),
    })) return
    this.openSpaceDetail(spaceId)
  },

  openSpaceDetail(spaceId) {
    const requestId = (this._detailSeq || 0) + 1
    this._detailSeq = requestId
    this._captureListPosition()
    this._clearDetailCloseTimer()
    this._clearDetailSwipeTimer('space')
    this._spaceDetailSwipe = null
    this._clearArchiveDetailCloseTimer()
    this._clearDetailSwipeTimer('archive')
    this._archiveDetailSwipe = null
    this.setData({
      containerVisible: !this.data.nativeDetail,
      detailVisible: true,
      detailClosing: false,
      detailClosingView: null,
      detailOffset: 0,
      detailTransition: false,
      detailDragging: false,
      detailLoading: true,
      detailError: '',
      detail: null,
      detailSpaceId: spaceId,
      activeTab: 'overview',
    })
    return this._fetchDetail(spaceId, requestId)
  },

  async _fetchDetail(spaceId, requestId) {
    try {
      const result = await fetchAdminSpaceDetail(spaceId)
      if (requestId !== this._detailSeq) return
      this.setData({
        detail: buildDetail(result),
        detailLoading: false,
        detailError: '',
      })
    } catch (error) {
      if (requestId !== this._detailSeq) return
      this.setData({
        detail: null,
        detailLoading: false,
        detailError: describeAdminError(error, '空间详情加载失败'),
      })
    }
  },

  onSpaceDetailRetry() {
    if (!this._ready || this.data.detailSpaceId === null) return
    const requestId = (this._detailSeq || 0) + 1
    this._detailSeq = requestId
    this.setData({ detailLoading: true, detailError: '', detail: null })
    return this._fetchDetail(this.data.detailSpaceId, requestId)
  },

  /* ------------------------ 详情右滑返回手势 ------------------------ */

  onSpaceDetailTouchStart(event) {
    this._startDetailSwipe('space', event)
  },

  onSpaceDetailTouchMove(event) {
    this._moveDetailSwipe('space', event)
  },

  onSpaceDetailTouchEnd(event) {
    this._endDetailSwipe('space', event, false)
  },

  onSpaceDetailTouchCancel(event) {
    this._endDetailSwipe('space', event, true)
  },

  onArchiveDetailTouchStart(event) {
    this._startDetailSwipe('archive', event)
  },

  onArchiveDetailTouchMove(event) {
    this._moveDetailSwipe('archive', event)
  },

  onArchiveDetailTouchEnd(event) {
    this._endDetailSwipe('archive', event, false)
  },

  onArchiveDetailTouchCancel(event) {
    this._endDetailSwipe('archive', event, true)
  },

  _swipeConfig(kind) {
    const archive = kind === 'archive'
    return archive
      ? {
        offsetKey: 'archiveDetailOffset',
        transitionKey: 'archiveDetailTransition',
        draggingKey: 'archiveDetailDragging',
        gestureKey: '_archiveDetailSwipe',
        timerKey: '_archiveDetailSwipeTimer',
        visible: this.data.archiveDetailVisible === true,
        closing: this.data.archiveDetailClosing === true,
        close: offset => this._beginCloseArchiveDetail(offset),
      }
      : {
        offsetKey: 'detailOffset',
        transitionKey: 'detailTransition',
        draggingKey: 'detailDragging',
        gestureKey: '_spaceDetailSwipe',
        timerKey: '_spaceDetailSwipeTimer',
        visible: this.data.detailVisible === true,
        closing: this.data.detailClosing === true,
        close: offset => this._beginCloseSpaceDetail(offset),
      }
  },

  _startDetailSwipe(kind, event) {
    const config = this._swipeConfig(kind)
    if (!config.visible || config.closing) return
    if (event && Array.isArray(event.touches) && event.touches.length > 1) return
    const touch = readSwipeTouch(event, false)
    if (!touch) return
    this._clearDetailSwipeTimer(kind)
    const time = readSwipeEventTime(event)
    this[config.gestureKey] = {
      startX: touch.x,
      startY: touch.y,
      startTime: time,
      hasTime: hasSwipeEventTime(event),
      lastX: touch.x,
      lastTime: time,
      direction: '',
      distance: 0,
    }
    // 手指按下即清掉残留过渡并进入跟手态；记录 drags 次数，仅本次手势维持无过渡。
    // 进入动画由 page-container 负责，手势期间位移直接由 translateX 接管。
    const drags = (this[`${config.gestureKey}Drags`] || 0) + 1
    this[`${config.gestureKey}Drags`] = drags
    const patch = {
      [config.draggingKey]: true,
      [config.transitionKey]: false,
    }
    if (this.data[config.offsetKey] !== 0) patch[config.offsetKey] = 0
    this.setData(patch)
  },

  _moveDetailSwipe(kind, event) {
    const config = this._swipeConfig(kind)
    const gesture = this[config.gestureKey]
    if (!gesture || !config.visible || config.closing) return
    const touch = readSwipeTouch(event, false)
    if (!touch) return
    const dx = touch.x - gesture.startX
    const dy = touch.y - gesture.startY
    if (!gesture.direction) {
      if (Math.abs(dx) < DETAIL_SWIPE_LOCK_SLOP && Math.abs(dy) < DETAIL_SWIPE_LOCK_SLOP) return
      if (dx <= 0 || Math.abs(dy) >= Math.abs(dx)) {
        gesture.direction = 'other'
        return
      }
      gesture.direction = 'horizontal'
      // 确认横向右滑后才切到跟手态：去掉入场动画，位移直接由手指驱动。
      this.setData({ [config.transitionKey]: false })
    }
    if (gesture.direction !== 'horizontal') return
    const width = getWindowWidth()
    const distance = Math.max(0, dx)
    const offset = Math.min(distance, width)
    gesture.distance = distance
    gesture.lastX = touch.x
    gesture.lastTime = readSwipeEventTime(event)
    this.setData({ [config.offsetKey]: offset })
  },

  _endDetailSwipe(kind, event, cancelled) {
    const config = this._swipeConfig(kind)
    const gesture = this[config.gestureKey]
    if (!gesture) return
    this[config.gestureKey] = null
    if (!config.visible || config.closing) return
    if (gesture.direction !== 'horizontal') {
      if (this.data[config.offsetKey] !== 0 || this.data[config.transitionKey]) {
        this.setData({ [config.offsetKey]: 0, [config.transitionKey]: false })
      }
      return
    }
    if (cancelled) {
      this._bounceDetailSwipe(kind, config)
      return
    }
    const touch = readSwipeTouch(event, true) || readSwipeTouch(event, false)
    const width = getWindowWidth()
    const endX = touch ? touch.x : gesture.lastX
    const distance = Math.max(0, endX - gesture.startX)
    const elapsed = readSwipeEventTime(event) - gesture.startTime
    const hasTime = gesture.hasTime && hasSwipeEventTime(event)
    const velocity = elapsed > 0 && (hasTime || elapsed >= 16) ? distance / elapsed : 0
    if (shouldCompleteSwipe(distance, velocity, width)) {
      config.close(Math.min(distance, width))
      return
    }
    this._bounceDetailSwipe(kind, config)
  },

  _bounceDetailSwipe(kind, config) {
    this._clearDetailSwipeTimer(kind)
    const drags = this[`${config.gestureKey}Drags`] || 0
    const isVisible = () => (kind === 'archive'
      ? this.data.archiveDetailVisible === true
      : this.data.detailVisible === true)
    this.setData({ [config.transitionKey]: true }, () => {
      if (!isVisible()) return
      this.setData({ [config.offsetKey]: 0 })
    })
    const timer = setTimeout(() => {
      if (this[config.timerKey] !== timer) return
      this[config.timerKey] = null
      // 仅当期间没有新的手势按下时，才恢复「非跟手态」的入场 / 离场过渡。
      if (isVisible() && this[`${config.gestureKey}Drags`] === drags) {
        this.setData({ [config.transitionKey]: false, [config.draggingKey]: false })
      }
    }, DETAIL_SWIPE_DURATION + 20)
    this[config.timerKey] = timer
  },

  _clearDetailSwipeTimer(kind) {
    const timerKey = kind === 'archive' ? '_archiveDetailSwipeTimer' : '_spaceDetailSwipeTimer'
    if (this[timerKey]) {
      clearTimeout(this[timerKey])
      this[timerKey] = null
    }
  },

  /**
   * 关闭后让旧请求的响应失效；详情内容用离开瞬间的快照继续渲染。
   * 点击返回 / 导航栏返回交给 page-container 滑出；右滑松手从手指当前位置继续滑出。
   */
  onCloseSpaceDetail() {
    if (this.data.nativeDetail) {
      this.onNavBack()
      return
    }
    this._beginCloseSpaceDetail(0)
  },

  _beginCloseSpaceDetail(startOffset) {
    this._detailSeq = (this._detailSeq || 0) + 1
    this._clearDetailCloseTimer()
    this._clearDetailSwipeTimer('space')
    this._spaceDetailSwipe = null
    const wasVisible = this.data.detailVisible === true
    if (!wasVisible) {
      this._finishSpaceDetailClose()
      return
    }
    const closingView = {
      detail: this.data.detail,
      detailLoading: this.data.detailLoading,
      detailError: this.data.detailError,
    }
    const width = getWindowWidth()
    const start = Math.max(0, Math.min(Number(startOffset) || 0, width))
    // 右滑跟手松手完成：详情层从手指当前位置继续滑出，假页容器保持显示；
    // 其余关闭（返回按钮 / 导航栏返回）交给 page-container 的右侧滑出过渡。
    const swipeClose = start > 0
    this._restoreListPosition()
    this.setData({
      containerVisible: swipeClose ? true : false,
      detailVisible: false,
      detailLoading: false,
      detailError: '',
      detail: null,
      detailSpaceId: null,
      detailClosing: true,
      detailClosingView: closingView,
      detailOffset: swipeClose ? start : 0,
      detailTransition: swipeClose,
      detailDragging: false,
    }, () => {
      if (!swipeClose) return
      this.setData({ detailOffset: width })
    })
    // 容器离场由 page-container 的 afterleave 收尾；定时器仅作兜底。
    const cleanupDelay = swipeClose ? DETAIL_LEAVE_DURATION : DETAIL_LEAVE_DURATION + 60
    const timer = setTimeout(() => {
      if (this._detailCloseTimer !== timer) return
      this._detailCloseTimer = null
      this._finishSpaceDetailClose()
    }, cleanupDelay)
    this._detailCloseTimer = timer
  },

  /** 收起空间详情层与页面容器：离场动画结束后清掉快照与位移过渡。 */
  _finishSpaceDetailClose() {
    this._clearDetailCloseTimer()
    if (!this.data.detailClosing) {
      if (this.data.containerVisible && !this.data.archiveDetailVisible) {
        this.setData({ containerVisible: false })
      }
      return
    }
    this._restoreListPosition()
    this.setData({
      containerVisible: false,
      detailClosing: false,
      detailClosingView: null,
      detailOffset: 0,
      detailTransition: false,
      detailDragging: false,
    })
  },

  _clearDetailCloseTimer() {
    if (this._detailCloseTimer) {
      clearTimeout(this._detailCloseTimer)
      this._detailCloseTimer = null
    }
  },

  onSwitchDetailTab(event) {
    const dataset = event && event.currentTarget ? event.currentTarget.dataset : null
    const key = dataset ? dataset.tab : ''
    if (!DETAIL_TABS.some(tab => tab.key === key)) return
    this.setData({ activeTab: key })
  },

  /* ============================ 留档列表 ============================ */

  onArchiveKeywordInput(event) {
    const value = event && event.detail ? event.detail.value : ''
    this.setData({ 'archiveQuery.keyword': typeof value === 'string' ? value : '' })
  },

  onArchiveKeywordConfirm() {
    this.applyArchiveFilters()
  },

  onArchiveRestoredChange(event) {
    const index = Number(event && event.detail ? event.detail.value : 0)
    const safeIndex = Number.isInteger(index) && index >= 0 && index < ARCHIVE_RESTORED_FILTERS.length ? index : 0
    const filter = ARCHIVE_RESTORED_FILTERS[safeIndex]
    this.setData({ archiveRestoredIndex: safeIndex, archiveRestoredLabel: filter.label, 'archiveQuery.restored': filter.value })
    this.applyArchiveFilters()
  },

  applyArchiveFilters() {
    if (!this._ready) return
    if (this.data.archiveCurrent !== 1) {
      this.setData({ archiveCurrent: 1 })
      this.loadArchives({ force: true })
      return
    }
    this.loadArchives({ force: true })
  },

  onArchiveReset() {
    if (!this._ready) return
    this.setData({
      archiveQuery: { keyword: '', restored: null },
      archiveRestoredIndex: 0,
      archiveRestoredLabel: ARCHIVE_RESTORED_FILTERS[0].label,
      archiveCurrent: 1,
    })
    this.loadArchives({ force: true })
  },

  onArchiveRefresh() {
    if (!this._ready) return
    this.loadArchives({ force: true })
  },

  onArchivePrev() {
    if (!this._ready || this.data.archiveLoading || this.data.archiveCurrent <= 1) return
    this.setData({ archiveCurrent: this.data.archiveCurrent - 1 })
    this.loadArchives({ force: true })
  },

  onArchiveNext() {
    if (!this._ready || this.data.archiveLoading || !this.data.archiveHasNext) return
    this.setData({ archiveCurrent: this.data.archiveCurrent + 1 })
    this.loadArchives({ force: true })
  },

  onArchiveLoadMore() {
    if (!this._ready || this.data.archiveLoading || !this.data.archiveCanLoadMore) return
    this.loadArchives({ append: true })
  },

  onArchiveRetry() {
    if (!this._ready) return
    this.loadArchives({ force: true })
  },

  buildArchivePayload(current) {
    const query = this.data.archiveQuery || {}
    const keyword = typeof query.keyword === 'string' ? query.keyword.trim() : ''
    const payload = {
      current,
      size: this.data.archiveSize,
    }
    if (keyword) payload.keyword = keyword
    if (typeof query.restored === 'boolean') payload.restored = query.restored
    return payload
  },

  async loadArchives(options) {
    const opts = options && typeof options === 'object' ? options : {}
    const requestId = (this._archiveSeq || 0) + 1
    this._archiveSeq = requestId
    const append = opts.append === true
    const current = append ? this.data.archiveCurrent + 1 : this.data.archiveCurrent
    const payload = this.buildArchivePayload(current)
    this.setData({
      archiveLoading: true,
      archiveError: '',
      archiveRows: append ? this.data.archiveRows : [],
    })
    try {
      const result = await fetchAdminSpaceArchivePage(payload)
      if (requestId !== this._archiveSeq) return
      const page = result && typeof result === 'object' ? result : {}
      const mapped = toArray(page.records).map(row => buildArchiveRow(row))
      const total = numberOrZero(page.total)
      const size = numberOrZero(payload.size) || DEFAULT_PAGE_SIZE
      const totalPages = Math.max(1, Math.ceil(total / size))
      const nextRows = append ? this.data.archiveRows.concat(mapped) : mapped
      const nextCurrent = append ? current : numberOrZero(payload.current) || 1
      this.setData({
        archiveRows: nextRows,
        archiveTotal: total,
        archiveCurrent: nextCurrent,
        archiveTotalPages: totalPages,
        archiveHasPrev: nextCurrent > 1,
        archiveHasNext: nextCurrent < totalPages,
        archiveCanLoadMore: nextCurrent < totalPages && mapped.length > 0,
        archiveLoaded: true,
        archiveLoading: false,
        archiveError: '',
      })
    } catch (error) {
      if (requestId !== this._archiveSeq) return
      if (append) {
        this.setData({
          archiveLoading: false,
          archiveError: describeAdminError(error, '留档列表加载失败'),
        })
        return
      }
      this.setData({
        archiveRows: [],
        archiveTotal: 0,
        archiveTotalPages: 1,
        archiveHasPrev: false,
        archiveHasNext: false,
        archiveCanLoadMore: false,
        archiveLoaded: true,
        archiveLoading: false,
        archiveError: describeAdminError(error, '留档列表加载失败'),
      })
    }
  },

  /* ============================ 留档详情 ============================ */

  onOpenArchiveDetail(event) {
    if (!this._ready) return
    const dataset = event && event.currentTarget ? event.currentTarget.dataset : null
    const archiveId = dataset ? dataset.archiveId : null
    if (archiveId === undefined || archiveId === null || archiveId === '') return
    if (openNativeDetail(this, PAGE_ROUTE, `detailId=${encodeURIComponent(archiveId)}&view=archives`, {
      switchSpaceView: view => this.onSwitchView({ currentTarget: { dataset: { view } } }),
    })) return
    this.openArchiveDetail(archiveId)
  },

  openArchiveDetail(archiveId) {
    const requestId = (this._archiveDetailSeq || 0) + 1
    this._archiveDetailSeq = requestId
    this._captureListPosition()
    this._clearArchiveDetailCloseTimer()
    this._clearDetailSwipeTimer('archive')
    this._archiveDetailSwipe = null
    this._clearDetailCloseTimer()
    this._clearDetailSwipeTimer('space')
    this._spaceDetailSwipe = null
    this.setData({
      containerVisible: !this.data.nativeDetail,
      archiveDetailVisible: true,
      archiveDetailClosing: false,
      archiveDetailClosingView: null,
      archiveDetailOffset: 0,
      archiveDetailTransition: false,
      archiveDetailDragging: false,
      archiveDetailLoading: true,
      archiveDetailError: '',
      archiveDetail: null,
      archiveDetailId: archiveId,
    })
    return this._fetchArchiveDetail(archiveId, requestId)
  },

  async _fetchArchiveDetail(archiveId, requestId) {
    try {
      const result = await fetchAdminSpaceArchiveDetail(archiveId)
      if (requestId !== this._archiveDetailSeq) return
      this.setData({
        archiveDetail: buildArchiveDetail(result),
        archiveDetailLoading: false,
        archiveDetailError: '',
      })
    } catch (error) {
      if (requestId !== this._archiveDetailSeq) return
      this.setData({
        archiveDetail: null,
        archiveDetailLoading: false,
        archiveDetailError: describeAdminError(error, '留档详情加载失败'),
      })
    }
  },

  onArchiveDetailRetry() {
    if (!this._ready || this.data.archiveDetailId === null) return
    const requestId = (this._archiveDetailSeq || 0) + 1
    this._archiveDetailSeq = requestId
    this.setData({ archiveDetailLoading: true, archiveDetailError: '', archiveDetail: null })
    return this._fetchArchiveDetail(this.data.archiveDetailId, requestId)
  },

  /**
   * 关闭留档详情：同步清理详情状态并保存快照用于滑出动画。
   * 点击返回 / 导航栏返回交给 page-container 滑出；右滑松手从手指当前位置继续滑出。
   */
  onCloseArchiveDetail() {
    if (this.data.nativeDetail) {
      this.onNavBack()
      return
    }
    this._beginCloseArchiveDetail(0)
  },

  _beginCloseArchiveDetail(startOffset) {
    this._archiveDetailSeq = (this._archiveDetailSeq || 0) + 1
    this._clearArchiveDetailCloseTimer()
    this._clearDetailSwipeTimer('archive')
    this._archiveDetailSwipe = null
    const wasVisible = this.data.archiveDetailVisible === true
    if (!wasVisible) {
      this._finishArchiveDetailClose()
      return
    }
    const closingView = {
      archiveDetail: this.data.archiveDetail,
      archiveDetailLoading: this.data.archiveDetailLoading,
      archiveDetailError: this.data.archiveDetailError,
    }
    const width = getWindowWidth()
    const start = Math.max(0, Math.min(Number(startOffset) || 0, width))
    // 右滑跟手松手完成：详情层从手指当前位置继续滑出，假页容器保持显示；
    // 其余关闭（返回按钮 / 导航栏返回）交给 page-container 的右侧滑出过渡。
    const swipeClose = start > 0
    this._restoreListPosition()
    this.setData({
      containerVisible: swipeClose ? true : false,
      archiveDetailVisible: false,
      archiveDetailLoading: false,
      archiveDetailError: '',
      archiveDetail: null,
      archiveDetailId: null,
      archiveDetailClosing: true,
      archiveDetailClosingView: closingView,
      archiveDetailOffset: swipeClose ? start : 0,
      archiveDetailTransition: swipeClose,
      archiveDetailDragging: false,
    }, () => {
      if (!swipeClose) return
      this.setData({ archiveDetailOffset: width })
    })
    // 容器离场由 page-container 的 afterleave 收尾；定时器仅作兜底。
    const cleanupDelay = swipeClose ? DETAIL_LEAVE_DURATION : DETAIL_LEAVE_DURATION + 60
    const timer = setTimeout(() => {
      if (this._archiveDetailCloseTimer !== timer) return
      this._archiveDetailCloseTimer = null
      this._finishArchiveDetailClose()
    }, cleanupDelay)
    this._archiveDetailCloseTimer = timer
  },

  /** 收起留档详情层与页面容器：离场动画结束后清掉快照与位移过渡。 */
  _finishArchiveDetailClose() {
    this._clearArchiveDetailCloseTimer()
    if (!this.data.archiveDetailClosing) {
      if (this.data.containerVisible && !this.data.detailVisible) {
        this.setData({ containerVisible: false })
      }
      return
    }
    this._restoreListPosition()
    this.setData({
      containerVisible: false,
      archiveDetailClosing: false,
      archiveDetailClosingView: null,
      archiveDetailOffset: 0,
      archiveDetailTransition: false,
      archiveDetailDragging: false,
    })
  },

  _clearArchiveDetailCloseTimer() {
    if (this._archiveDetailCloseTimer) {
      clearTimeout(this._archiveDetailCloseTimer)
      this._archiveDetailCloseTimer = null
    }
  },
})
