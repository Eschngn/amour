/**
 * 管理员「空间审核」页面的纯函数模型：筛选项、查询 payload 构造、原因校验与展示映射。
 *
 * 口径对齐 Web `amour-vue3/src/pages/admin/AdminSpaceReviewManage.vue`：
 * - 列表查询请求体只带非空条件（t2 的 API 封装同样会剔除 null / undefined）；
 * - 小程序时间筛选使用「日期 picker」选到「日」：开始取 00:00:00、结束取 23:59:59，
 *   与 Web 的 timeRange（yyyy-MM-dd HH:mm:ss 闭区间）保持一致；
 * - 审核原因：驳回（整提交 / 单项）必填、去首尾空白、最多 500 字；通过时备注选填、最多 500 字；
 * - 展示字段全部在 JS 侧预计算（WXML 只做渲染），空值统一显示为 `—`（与 Web 的占位文案对齐者除外）。
 */

const { normalizeAdminText, formatAdminText, describeAdminError } = require('../../utils/admin-format')

const DEFAULT_PAGE_SIZE = 20
const MAX_PAGE_SIZE = 100
const REASON_MAX_LENGTH = 500

const TIME_FORMAT_HINT = '提交时间按整天筛选：开始日 00:00:00 至结束日 23:59:59（与 Web 时间范围口径一致，可只填一端）'

/** 审核提交状态（与 Web statusOptions 同序同文案）。 */
const STATUS_OPTIONS = Object.freeze([
  { value: '', label: '全部状态' },
  { value: 'PENDING', label: '待审核' },
  { value: 'APPROVED', label: '已通过' },
  { value: 'PARTIALLY_APPROVED', label: '部分通过' },
  { value: 'REJECTED', label: '已驳回' },
  { value: 'WITHDRAWN', label: '已撤回' },
  { value: 'SUPERSEDED', label: '已被新版本替代' },
])

/** 审核类型（与 Web reviewTypeOptions 同序同文案）。 */
const REVIEW_TYPE_OPTIONS = Object.freeze([
  { value: '', label: '全部审核类型' },
  { value: 'FIRST_PUBLISH', label: '首次公开' },
  { value: 'CONTENT_UPDATE', label: '公开内容修改' },
  { value: 'REPUBLISH', label: '重新公开' },
])

const STATUS_LABELS = Object.freeze({
  PENDING: '待审核',
  APPROVED: '已通过',
  PARTIALLY_APPROVED: '部分通过',
  REJECTED: '已驳回',
  WITHDRAWN: '已撤回',
  SUPERSEDED: '已被新版本替代',
})

const REVIEW_TYPE_LABELS = Object.freeze({
  FIRST_PUBLISH: '首次公开',
  CONTENT_UPDATE: '公开内容修改',
  REPUBLISH: '重新公开',
})

const ITEM_STATUS_LABELS = Object.freeze({
  PENDING: '待审核',
  APPROVED: '已通过',
  REJECTED: '已驳回',
  WITHDRAWN: '已撤回',
  SUPERSEDED: '已被新版本替代',
})

const ITEM_TYPE_LABELS = Object.freeze({
  SPACE: '空间信息',
  HOME_CONFIG: '主页配置',
  STORY: '故事',
  PHOTO: '照片',
  ANNIVERSARY: '纪念日',
})

const ACTION_LABELS = Object.freeze({
  FIRST_PUBLISH: '首次公开',
  CREATE: '新增',
  UPDATE: '修改',
  REPUBLISH: '重新公开',
})

const DIFF_STATE_LABELS = Object.freeze({
  FIRST_SUBMISSION: '首次提交',
  CHANGED: '有变更',
  NO_CHANGE: '无变更',
  NO_BASELINE: '暂无基线',
})

/** 审核动作成功反馈（与 Web ElMessage.success 文案一致）。 */
const ACTION_SUCCESS_TITLES = Object.freeze({
  'approve-all': '已通过全部待审核变更，公开内容已更新',
  'reject-all': '已驳回全部待审核变更，当前广场仍展示旧版本',
  'approve-item': '已通过此项审核',
  'reject-item': '已驳回此项',
})

const STATUS_PICKER = STATUS_OPTIONS.map(item => item.label)
const REVIEW_TYPE_PICKER = REVIEW_TYPE_OPTIONS.map(item => item.label)

const DATE_TIME_PATTERN = /^(\d{4})-(\d{2})-(\d{2}) (\d{2}):(\d{2}):(\d{2})$/
const SAFE_IMAGE_SRC_PATTERN = /^(https?:\/\/|\/)[^\s]*$/i

function createEmptyFilters() {
  return {
    status: '',
    reviewType: '',
    keyword: '',
    spaceId: '',
    submittedByAmourId: '',
    startTime: '',
    endTime: '',
  }
}

function isBlankValue(value) {
  return value === null || value === undefined || value === ''
}

/** 非负整数计数：null / undefined / 非数字按 0 处理。 */
function toNonNegativeInteger(value) {
  if (isBlankValue(value)) return 0
  const number = Number(value)
  return Number.isFinite(number) && number > 0 ? Math.floor(number) : 0
}

/** 正整数（number 或纯数字字符串）；其余返回 undefined。 */
function parsePositiveInteger(value) {
  if (value === null || value === undefined) return undefined
  if (typeof value === 'number') {
    return Number.isSafeInteger(value) && value > 0 ? value : undefined
  }
  const text = String(value).trim()
  if (!/^\d+$/.test(text)) return undefined
  const number = Number(text)
  return Number.isSafeInteger(number) && number > 0 ? number : undefined
}

function normalizePageNumber(value) {
  const number = Number(value)
  if (!Number.isFinite(number) || number < 1) return 1
  return Math.floor(number)
}

function normalizePageSize(value) {
  const number = Number(value)
  if (!Number.isFinite(number) || number < 1) return DEFAULT_PAGE_SIZE
  return Math.min(MAX_PAGE_SIZE, Math.floor(number))
}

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

/**
 * 构造 `/admin/space-review/list` 请求体（字段名严格对齐 AdminSpaceReviewPageReqVO）：
 * - current / size：默认 20，最大 100；
 * - status / reviewType：大写枚举，空值不发送；
 * - keyword / submittedByAmourId：去首尾空白，空串不发送；
 * - spaceId：正整数（number），非法或空不发送；
 * - startTime / endTime：`yyyy-MM-dd HH:mm:ss`，空值不发送。
 */
function buildSpaceReviewPagePayload(filters, paging) {
  const source = filters && typeof filters === 'object' ? filters : {}
  const pageInfo = paging && typeof paging === 'object' ? paging : {}
  const payload = {
    current: normalizePageNumber(pageInfo.current),
    size: normalizePageSize(pageInfo.size),
  }

  const status = normalizeAdminText(source.status).toUpperCase()
  if (status) payload.status = status

  const reviewType = normalizeAdminText(source.reviewType).toUpperCase()
  if (reviewType) payload.reviewType = reviewType

  const keyword = normalizeAdminText(source.keyword)
  if (keyword) payload.keyword = keyword

  const spaceId = parsePositiveInteger(source.spaceId)
  if (spaceId !== undefined) payload.spaceId = spaceId

  const submittedByAmourId = normalizeAdminText(source.submittedByAmourId)
  if (submittedByAmourId) payload.submittedByAmourId = submittedByAmourId

  const startTime = normalizeAdminText(source.startTime)
  if (startTime) payload.startTime = startTime

  const endTime = normalizeAdminText(source.endTime)
  if (endTime) payload.endTime = endTime

  return payload
}

/**
 * 校验筛选条件（发请求之前）：非法时由页面 toast 提示且不发请求。
 * @returns {{ ok: boolean, message: string }}
 */
function validateSpaceReviewFilters(filters) {
  const source = filters && typeof filters === 'object' ? filters : {}
  const spaceIdText = normalizeAdminText(source.spaceId)
  if (spaceIdText && parsePositiveInteger(source.spaceId) === undefined) {
    return { ok: false, message: '空间 ID 需为正整数' }
  }
  const startTime = normalizeAdminText(source.startTime)
  const endTime = normalizeAdminText(source.endTime)
  if (startTime && !isValidDateTimeText(startTime)) {
    return { ok: false, message: '开始时间格式应为 yyyy-MM-dd HH:mm:ss' }
  }
  if (endTime && !isValidDateTimeText(endTime)) {
    return { ok: false, message: '结束时间格式应为 yyyy-MM-dd HH:mm:ss' }
  }
  if (startTime && endTime && startTime > endTime) {
    return { ok: false, message: '开始时间不能晚于结束时间' }
  }
  return { ok: true, message: '' }
}

/** 驳回原因：必填、去首尾空白、最多 500 字。 */
function validateRejectReason(raw) {
  const value = normalizeAdminText(raw)
  if (!value) return { ok: false, value: '', message: '请填写驳回原因' }
  if (value.length > REASON_MAX_LENGTH) {
    return { ok: false, value, message: `驳回原因不能超过 ${REASON_MAX_LENGTH} 字` }
  }
  return { ok: true, value, message: '' }
}

/** 通过备注：选填、去首尾空白、最多 500 字。 */
function validateApproveReason(raw) {
  const value = normalizeAdminText(raw)
  if (value.length > REASON_MAX_LENGTH) {
    return { ok: false, value, message: `处理备注不能超过 ${REASON_MAX_LENGTH} 字` }
  }
  return { ok: true, value, message: '' }
}

function statusBadgeTone(status) {
  switch (normalizeAdminText(status)) {
    case 'PENDING':
      return 'amber'
    case 'APPROVED':
      return 'emerald'
    case 'PARTIALLY_APPROVED':
      return 'sky'
    case 'REJECTED':
      return 'rose'
    default:
      return 'slate'
  }
}

function diffBadgeTone(state) {
  switch (normalizeAdminText(state)) {
    case 'CHANGED':
      return 'amber'
    case 'NO_BASELINE':
      return 'sky'
    default:
      return 'slate'
  }
}

/** 无字段差异时按后端 diffState 区分原因（与 Web diffEmptyText 一致）。 */
function diffEmptyText(state) {
  switch (normalizeAdminText(state)) {
    case 'FIRST_SUBMISSION':
      return '首次提交，暂无已发布版本可对比。'
    case 'NO_BASELINE':
      return '暂无已发布版本可对比。'
    case 'NO_CHANGE':
      return '待审核版本与当前已发布版本一致，可能是重复提交。'
    default:
      return '暂无可展示的字段差异。'
  }
}

function rawFieldText(value) {
  if (value === null || value === undefined || value === '') return '（空）'
  return String(value)
}

function normalizePreviewImages(list, titleText, groupLabel) {
  const sources = Array.isArray(list) ? list : []
  const result = []
  sources.forEach((raw) => {
    const src = normalizeAdminText(raw)
    if (!src || !SAFE_IMAGE_SRC_PATTERN.test(src)) return
    result.push({ src, alt: `${titleText} · ${groupLabel}` })
  })
  return result
}

function summaryText(summary) {
  if (!summary || typeof summary !== 'object') return { title: '', subtitle: '' }
  return {
    title: normalizeAdminText(summary.title),
    subtitle: normalizeAdminText(summary.subtitle),
  }
}

/** 摘要单行文案：`标题 · 副标题`；两者都为空时返回空串（由 WXML 按 hasXxx 隐藏）。 */
function summaryTextLine(summary) {
  return [summary.title, summary.subtitle].filter(Boolean).join(' · ')
}

/** 列表项 → 展示模型（字段覆盖 Web 列表全部摘要列）。 */
function buildSpaceReviewRow(row, index) {
  const item = row && typeof row === 'object' ? row : {}
  const rawId = item.submissionId
  const hasId = !isBlankValue(rawId) && Number.isFinite(Number(rawId))
  const rejectText = normalizeAdminText(item.itemRejectReason) || normalizeAdminText(item.rejectReason)
  const memberNames = Array.isArray(item.memberNames)
    ? item.memberNames.map(normalizeAdminText).filter(Boolean)
    : []
  const memberSummary = normalizeAdminText(item.memberSummary) || memberNames.join(' · ')
  const submittedByName = normalizeAdminText(item.submittedByName) || '恋人'
  const submittedByAmourId = normalizeAdminText(item.submittedByAmourId)
  const submittedLine = submittedByAmourId
    ? `${submittedByName} · 恋语 ID ${submittedByAmourId}`
    : submittedByName
  const spaceIdText = formatAdminText(item.spaceId)
  const spaceCodeText = formatAdminText(item.spaceCode)
  const reviewType = normalizeAdminText(item.reviewType)
  const status = normalizeAdminText(item.status)
  return {
    key: hasId ? `submission-${rawId}` : `submission-row-${index}`,
    submissionId: hasId ? rawId : null,
    spaceNameText: normalizeAdminText(item.spaceName) || '未知空间',
    spaceIdText,
    spaceCodeText,
    spaceMeta: `ID ${spaceIdText} · ${spaceCodeText}`,
    memberSummaryText: formatAdminText(memberSummary),
    spaceStatusText: formatAdminText(item.spaceStatusText),
    spaceVisibilityText: normalizeAdminText(item.spaceVisibilityText) || '私密',
    spaceVisibilityTone: Number(item.spaceVisibility) === 1 ? 'emerald' : 'slate',
    reviewTypeText: normalizeAdminText(item.reviewTypeText) || REVIEW_TYPE_LABELS[reviewType] || formatAdminText(reviewType),
    status,
    statusText: normalizeAdminText(item.statusText) || STATUS_LABELS[status] || formatAdminText(status),
    statusTone: statusBadgeTone(status),
    itemCountText: `${toNonNegativeInteger(item.itemCount)} 项`,
    countsLineText: `待审核 ${toNonNegativeInteger(item.pendingItemCount)} · 已通过 ${toNonNegativeInteger(item.approvedItemCount)} · 已驳回 ${toNonNegativeInteger(item.rejectedItemCount)}`,
    submittedLineText: submittedLine,
    submittedAtText: formatAdminText(item.submittedAt),
    handledAtText: formatAdminText(item.handledAt),
    rejectReasonText: rejectText,
    hasRejectReason: Boolean(rejectText),
    updateTimeText: formatAdminText(item.updateTime),
  }
}

/** 审核项 → 展示模型（差异、图片、驳回原因、处理时间、项级动作 key）。 */
function buildReviewItem(rawItem, index, submissionPending) {
  const item = rawItem && typeof rawItem === 'object' ? rawItem : {}
  const itemStatus = normalizeAdminText(item.itemStatus)
  const isPending = itemStatus === 'PENDING'
  const itemType = normalizeAdminText(item.itemType)
  const rawItemId = item.itemId
  const hasItemId = !isBlankValue(rawItemId) && Number.isFinite(Number(rawItemId))
  const itemTypeText = normalizeAdminText(item.itemTypeText) || ITEM_TYPE_LABELS[itemType] || formatAdminText(itemType)
  const action = normalizeAdminText(item.action)
  const actionText = normalizeAdminText(item.actionText) || ACTION_LABELS[action] || formatAdminText(action)
  const titleText = normalizeAdminText(item.title) || itemTypeText || '审核项'
  const handledAt = normalizeAdminText(item.handledAt)
  let handledLine = ''
  if (itemStatus === 'APPROVED' && handledAt) handledLine = `已通过 · 处理时间 ${handledAt}`
  else if (itemStatus === 'REJECTED' && handledAt) handledLine = `处理时间 ${handledAt}`

  const baseRevision = item.baseRevision
  const currentRevision = item.currentRevision
  let revisionLine = ''
  if (!isBlankValue(currentRevision)) {
    revisionLine = `当前版本 V${currentRevision} / 审核版本 V${isBlankValue(baseRevision) ? '—' : baseRevision}`
  }

  const diffState = normalizeAdminText(item.diffState)
  const diffSummary = normalizeAdminText(item.diffSummary)
  const changedFields = (Array.isArray(item.changedFields) ? item.changedFields : []).map((rawField, fieldIndex) => {
    const field = rawField && typeof rawField === 'object' ? rawField : {}
    return {
      key: `field-${fieldIndex}`,
      labelText: formatAdminText(field.label),
      beforeText: rawFieldText(field.before),
      afterText: rawFieldText(field.after),
    }
  })
  const beforeImages = normalizePreviewImages(item.beforeImages, titleText, '当前图片')
  const afterImages = normalizePreviewImages(item.afterImages, titleText, '待审核图片')
  const beforeSummary = summaryText(item.beforeSummary)
  const afterSummary = summaryText(item.afterSummary)
  const beforeSummaryText = summaryTextLine(beforeSummary)
  const afterSummaryText = summaryTextLine(afterSummary)

  return {
    index,
    key: `${itemType || 'item'}-${hasItemId ? rawItemId : 'na'}-${index}`,
    approveKey: `approve-item:${itemType}:${rawItemId}`,
    rejectKey: `reject-item:${itemType}:${rawItemId}`,
    itemType,
    itemId: hasItemId ? item.itemId : null,
    itemTypeText,
    action,
    actionText,
    titleText,
    itemStatus,
    itemStatusText: normalizeAdminText(item.itemStatusText) || ITEM_STATUS_LABELS[itemStatus] || formatAdminText(itemStatus),
    statusTone: statusBadgeTone(itemStatus),
    isPending,
    isApproved: itemStatus === 'APPROVED',
    isRejected: itemStatus === 'REJECTED',
    metaLine: `${itemTypeText} · 动作 ${actionText}${revisionLine ? ` · ${revisionLine}` : ''}`,
    rejectReasonText: normalizeAdminText(item.rejectReason) || (itemStatus === 'REJECTED' ? '未填写原因' : ''),
    handledLine,
    hasHandledLine: Boolean(handledLine),
    diffState,
    diffStateText: DIFF_STATE_LABELS[diffState] || formatAdminText(diffState),
    diffTone: diffBadgeTone(diffState),
    diffSummaryText: diffSummary,
    hasDiffSummary: Boolean(diffSummary),
    changedFields,
    hasChangedFields: changedFields.length > 0,
    diffEmptyText: diffEmptyText(diffState),
    beforeImages,
    afterImages,
    hasBeforeImages: beforeImages.length > 0,
    hasAfterImages: afterImages.length > 0,
    hasReviewImages: beforeImages.length > 0 || afterImages.length > 0,
    beforeSummaryText,
    afterSummaryText,
    hasBeforeSummary: Boolean(beforeSummaryText),
    hasAfterSummary: Boolean(afterSummaryText),
    // 项级动作：仅当整提交仍待审核且该项 PENDING 时展示；缺少 itemType / itemId 时提交前会拦截提示。
    canAct: isPending && submissionPending === true,
  }
}

/** 当前已发布版本（恋爱广场展示项）→ 展示模型。 */
function buildPublishedItem(rawItem, index) {
  const item = rawItem && typeof rawItem === 'object' ? rawItem : {}
  const itemType = normalizeAdminText(item.itemType)
  const itemTypeText = normalizeAdminText(item.itemTypeText) || ITEM_TYPE_LABELS[itemType] || formatAdminText(itemType)
  const afterSummary = summaryText(item.afterSummary)
  const titleText = afterSummary.title || normalizeAdminText(item.title) || itemTypeText || '审核项'
  const revisionRaw = !isBlankValue(item.currentRevision)
    ? item.currentRevision
    : (!isBlankValue(item.baseRevision) ? item.baseRevision : 0)
  return {
    key: `published-${itemType || 'item'}-${!isBlankValue(item.itemId) ? item.itemId : 'na'}-${index}`,
    titleText,
    itemTypeText,
    metaLine: `${itemTypeText} · 版本 V${revisionRaw}${afterSummary.subtitle ? ` · ${afterSummary.subtitle}` : ''}`,
    subtitleText: afterSummary.subtitle,
  }
}

/** 历史审核记录 → 展示模型。 */
function buildHistoryItem(rawHistory, index) {
  const history = rawHistory && typeof rawHistory === 'object' ? rawHistory : {}
  const status = normalizeAdminText(history.status)
  const rejectReason = normalizeAdminText(history.rejectReason)
  return {
    key: `history-${!isBlankValue(history.submissionId) ? history.submissionId : 'na'}-${index}`,
    submissionIdText: isBlankValue(history.submissionId) ? '#—' : `#${history.submissionId}`,
    reviewTypeText: normalizeAdminText(history.reviewTypeText) || REVIEW_TYPE_LABELS[normalizeAdminText(history.reviewType)] || '—',
    status,
    statusText: normalizeAdminText(history.statusText) || STATUS_LABELS[status] || formatAdminText(status),
    statusTone: statusBadgeTone(status),
    timeLine: `${formatAdminText(history.submittedAt)} → ${normalizeAdminText(history.handledAt) || '未处理'}`,
    rejectReasonText: rejectReason,
    hasRejectReason: Boolean(rejectReason),
  }
}

/** 审核提交详情 → 展示模型（含计数、审核项、已发布项、历史与可操作标志）。 */
function buildSpaceReviewDetail(detail) {
  const raw = detail && typeof detail === 'object' ? detail : {}
  const space = raw.space && typeof raw.space === 'object' ? raw.space : {}
  const status = normalizeAdminText(raw.status)
  const isPending = status === 'PENDING'
  const submissionId = isBlankValue(raw.submissionId) ? null : raw.submissionId
  const spaceId = isBlankValue(raw.spaceId) ? (isBlankValue(space.spaceId) ? null : space.spaceId) : raw.spaceId

  const reviewItemsRaw = Array.isArray(raw.reviewItems) ? raw.reviewItems : []
  const publishedItemsRaw = Array.isArray(raw.publishedItems) ? raw.publishedItems : []
  const historyRaw = Array.isArray(raw.history) ? raw.history : []
  const membersRaw = Array.isArray(space.members) ? space.members : []

  const reviewItems = reviewItemsRaw.map((item, index) => buildReviewItem(item, index, isPending))
  const publishedItems = publishedItemsRaw.map((item, index) => buildPublishedItem(item, index))
  const history = historyRaw.map((item, index) => buildHistoryItem(item, index))
  const members = membersRaw.map((member, index) => {
    const source = member && typeof member === 'object' ? member : {}
    const name = normalizeAdminText(source.displayName) || normalizeAdminText(source.amourId) || '成员'
    return {
      key: `member-${normalizeAdminText(source.amourId) || index}`,
      nameText: name,
      roleText: normalizeAdminText(source.roleText),
      hasRole: Boolean(normalizeAdminText(source.roleText)),
    }
  })

  const rejectedCount = toNonNegativeInteger(raw.rejectedItemCount)
  const itemCount = toNonNegativeInteger(raw.itemCount) || reviewItemsRaw.length
  let pendingCount = toNonNegativeInteger(raw.pendingItemCount)
  const anyPendingItem = reviewItems.some(item => item.isPending)
  if (pendingCount === 0 && anyPendingItem) pendingCount = reviewItems.filter(item => item.isPending).length
  const approvedCount = toNonNegativeInteger(raw.approvedItemCount)
  const canProcess = isPending && (pendingCount > 0 || anyPendingItem)

  const handledAt = normalizeAdminText(raw.handledAt)
  const handledByName = normalizeAdminText(raw.handledByName)
  const handledByAmourId = normalizeAdminText(raw.handledByAmourId)
  const submittedByName = normalizeAdminText(raw.submittedByName)
  const submittedByAmourId = normalizeAdminText(raw.submittedByAmourId)
  const rejectReason = normalizeAdminText(raw.rejectReason)
  const changeSummary = normalizeAdminText(raw.changeSummary)

  return {
    submissionId,
    submissionIdText: submissionId === null ? '—' : `#${submissionId}`,
    spaceId,
    status,
    isPending,
    statusText: normalizeAdminText(raw.statusText) || STATUS_LABELS[status] || formatAdminText(status),
    statusTone: statusBadgeTone(status),
    reviewType: normalizeAdminText(raw.reviewType),
    reviewTypeText: normalizeAdminText(raw.reviewTypeText)
      || REVIEW_TYPE_LABELS[normalizeAdminText(raw.reviewType)]
      || formatAdminText(raw.reviewType),
    spaceNameText: normalizeAdminText(space.spaceName) || '未知空间',
    spaceIdText: formatAdminText(spaceId),
    spaceCodeText: formatAdminText(space.spaceCode),
    spaceStatusText: formatAdminText(space.statusText),
    visibility: space.visibility,
    visibilityText: normalizeAdminText(space.visibilityText) || '私密',
    visibilityTone: Number(space.visibility) === 1 ? 'emerald' : 'slate',
    descriptionText: normalizeAdminText(space.description) || '暂无空间简介',
    loveStartTimeText: formatAdminText(space.loveStartTime),
    publicAtText: formatAdminText(space.publicAt),
    members,
    hasMembers: members.length > 0,
    membersText: members.length ? members.map(member => member.nameText).join(' · ') : '—',
    submitterText: `${formatAdminText(submittedByName)} · ${formatAdminText(submittedByAmourId)}`,
    submittedAtText: formatAdminText(raw.submittedAt),
    handledByAmourIdText: formatAdminText(handledByAmourId),
    handledInfoText: handledAt ? `${formatAdminText(handledByName)} · ${formatAdminText(handledAt)}` : '尚未处理',
    handledLineText: handledAt
      ? `处理人 ${formatAdminText(handledByName)}${handledByAmourId ? ` · 恋语 ID ${handledByAmourId}` : ''} · ${handledAt}`
      : '尚未处理',
    rejectReasonText: rejectReason,
    hasRejectReason: Boolean(rejectReason),
    changeSummaryText: changeSummary,
    hasChangeSummary: Boolean(changeSummary),
    storyCount: toNonNegativeInteger(raw.publicStoryCount),
    photoCount: toNonNegativeInteger(raw.publicPhotoCount),
    anniversaryCount: toNonNegativeInteger(raw.publicAnniversaryCount),
    publishedCountsText: `故事 ${toNonNegativeInteger(raw.publicStoryCount)} · 照片 ${toNonNegativeInteger(raw.publicPhotoCount)} · 纪念日 ${toNonNegativeInteger(raw.publicAnniversaryCount)}`,
    itemCount,
    pendingItemCount: pendingCount,
    approvedItemCount: approvedCount,
    rejectedItemCount: rejectedCount,
    reviewItems,
    hasReviewItems: reviewItems.length > 0,
    publishedItems,
    publishedItemCount: publishedItems.length,
    hasPublishedItems: publishedItems.length > 0,
    history,
    hasHistory: history.length > 0,
    canProcess,
  }
}

/**
 * 审核动作失败文案（对齐 Web handleActionError）：
 * - 20091：该审核项已被处理，请刷新后重试；
 * - 20079 / 20080 / 20081：后端 message + 「请刷新详情后重试」；
 * - 其余：describeAdminError（优先展示 ApiError.message，401 / 403 / 网络错误统一兜底）。
 */
function describeActionError(error, fallback) {
  const code = normalizeAdminText(error && error.errorCode)
  if (code === '20091') return '该审核项已被处理，请刷新后重试'
  const base = describeAdminError(error, fallback)
  if (code === '20079' || code === '20080' || code === '20081') {
    return `${base}，请刷新详情后重试`
  }
  return base
}

module.exports = {
  DEFAULT_PAGE_SIZE,
  MAX_PAGE_SIZE,
  REASON_MAX_LENGTH,
  TIME_FORMAT_HINT,
  STATUS_OPTIONS,
  REVIEW_TYPE_OPTIONS,
  STATUS_PICKER,
  REVIEW_TYPE_PICKER,
  STATUS_LABELS,
  REVIEW_TYPE_LABELS,
  ITEM_STATUS_LABELS,
  ITEM_TYPE_LABELS,
  ACTION_LABELS,
  DIFF_STATE_LABELS,
  ACTION_SUCCESS_TITLES,
  DATE_TIME_PATTERN,
  createEmptyFilters,
  toNonNegativeInteger,
  parsePositiveInteger,
  normalizePageNumber,
  normalizePageSize,
  isValidDateTimeText,
  buildSpaceReviewPagePayload,
  validateSpaceReviewFilters,
  validateRejectReason,
  validateApproveReason,
  statusBadgeTone,
  diffBadgeTone,
  diffEmptyText,
  buildSpaceReviewRow,
  buildReviewItem,
  buildPublishedItem,
  buildHistoryItem,
  buildSpaceReviewDetail,
  describeActionError,
}
