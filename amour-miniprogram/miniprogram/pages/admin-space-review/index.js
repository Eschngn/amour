/**
 * 管理控制台 · 空间审核。
 *
 * 仅管理员可进入（guardPageReady → ADMIN 访问级别）；只调用 t2 提供的 Web 同源接口：
 * - POST /admin/space-review/list、/admin/space-review/detail（查询）
 * - POST /admin/space-review/approve、/admin/space-review/reject（整提交通过 / 驳回）
 * - POST /admin/space-review/item/approve、/admin/space-review/item/reject（项级通过 / 驳回）
 * 不提供 Web 之外的管理能力；未封装的「下架公开内容 / 暂停空间公开」不在小程序端提供。
 *
 * iOS 在页面栈中打开详情，其余端在列表上方显示详情；返回保留列表条件、页码和数据。
 * 竞态：列表、详情各自维护递增序号（_listSeq / _detailSeq），成功与失败都只在「当前序号」时落地，
 * 过期响应 / 错误直接丢弃。审核动作全局互斥（_processing），提交期间按钮禁用防重复提交；
 * 成功后先落地成功提示、再 await Promise.all 重新拉取详情与当前页列表（保持筛选与页码）。
 */
const { guardPageReady } = require('../../utils/access-control')
const { PROFILE_ROUTE } = require('../../utils/session-constants')
const { describeAdminError } = require('../../utils/admin-format')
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
const {
  fetchAdminSpaceReviewPage,
  fetchAdminSpaceReviewDetail,
  approveAdminSpaceReview,
  rejectAdminSpaceReview,
  approveAdminSpaceReviewItem,
  rejectAdminSpaceReviewItem,
} = require('../../api/admin-space-review')
const {
  DEFAULT_PAGE_SIZE,
  TIME_FORMAT_HINT,
  STATUS_OPTIONS,
  REVIEW_TYPE_OPTIONS,
  STATUS_PICKER,
  REVIEW_TYPE_PICKER,
  ACTION_SUCCESS_TITLES,
  createEmptyFilters,
  normalizePageNumber,
  normalizePageSize,
  buildSpaceReviewPagePayload,
  validateSpaceReviewFilters,
  validateRejectReason,
  validateApproveReason,
  buildSpaceReviewRow,
  buildSpaceReviewDetail,
  describeActionError,
} = require('./admin-space-review-model')

const PAGE_ROUTE = 'pages/admin-space-review/index'

const LIST_ERROR_FALLBACK = '审核列表加载失败'
const DETAIL_ERROR_FALLBACK = '审核详情加载失败'
const EMPTY_LIST_TEXT = '暂无符合条件的审核提交'
const EMPTY_LIST_HINT = '调整状态、审核类型或空间关键字后再查询。'
const EMPTY_DETAIL_TEXT = '暂无审核详情'
const STALE_SUBMISSION_TEXT = '该提交已不在待审核状态，请刷新详情后重试'
const STALE_ITEM_TEXT = '该审核项已不在待审核状态，请刷新详情后重试'
const MISSING_ITEM_TEXT = '审核项缺少定位信息（itemType / itemId），无法提交'
/** 与 WXSS 中详情滑出 / 回弹 transition 时长配套的卸载延时。 */
const DETAIL_LEAVE_DURATION = 280

Page({
  data: {
    pageReady: false,
    filters: createEmptyFilters(),
    filtersExpanded: false,
    statusRange: STATUS_PICKER,
    statusIndex: 0,
    reviewTypeRange: REVIEW_TYPE_PICKER,
    reviewTypeIndex: 0,
    startDate: '',
    endDate: '',
    timeFormatHint: TIME_FORMAT_HINT,

    rows: [],
    total: 0,
    current: 1,
    size: DEFAULT_PAGE_SIZE,
    totalPages: 1,
    loaded: false,
    loading: false,
    error: '',
    hasPrev: false,
    hasNext: false,
    canLoadMore: false,
    refresherTriggered: false,

    nativeDetail: false,
    containerVisible: false,
    containerStyle: '',
    detailVisible: false,
    detailClosing: false,
    detailClosingView: null,
    detailOffset: 0,
    detailTransition: false,
    detailDragging: false,
    detailLoading: false,
    detailError: '',
    detail: null,
    detailTargetId: null,

    approveReason: '',
    rejectReason: '',
    processing: false,
    processingKey: '',
    actionError: '',
    actionNotice: '',

    emptyListText: EMPTY_LIST_TEXT,
    emptyListHint: EMPTY_LIST_HINT,
    emptyDetailText: EMPTY_DETAIL_TEXT,
  },

  async onLoad(options) {
    const id = Number(options?.detailId)
    this._nativeDetailId = Number.isFinite(id) && id > 0 ? id : null
    this._ready = false
    this._listSeq = 0
    this._detailSeq = 0
    this._processing = false
    this._detailCloseTimer = null
    this._detailSwipe = null
    this._detailSwipeTimer = null
    this.setData({
      pageReady: false,
      nativeDetail: this._nativeDetailId !== null,
      containerStyle: getDetailContainerStyle(),
    })
    return this._bootstrap()
  },

  onUnload() {
    this._detailSeq += 1
    this._listSeq += 1
    this._ready = false
    this._clearDetailCloseTimer()
    this._clearDetailSwipeTimer()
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
    if (this.data.nativeDetail) {
      this.setData({ pageReady: true, detailVisible: true })
      return this.loadDetail(this._nativeDetailId)
    }
    this.setData({ pageReady: true })
    // 不阻塞 onLoad：列表加载自行管理 loading / 错误状态。
    this.loadList(1)
  },

  /* ------------------------------ 返回层级 ------------------------------ */

  /** 导航栏返回：详情子视图打开时先回到审核列表，列表态才退出页面栈。 */
  onNavBack() {
    if (this.data.nativeDetail || this.data.detailVisible) {
      this.onCloseDetail()
      return
    }
    this.leavePage()
  },

  /** page-container 的系统返回事件不能抢先结束正在进行的自定义触摸手势。 */
  onDetailBeforeLeave() {
    if (this._detailSwipe) return
    if (this.data.detailVisible) this.onCloseDetail()
  },

  /** page-container 离场动画结束：兜底收尾，避免关闭态残留。 */
  onDetailAfterLeave() {
    if (this.data.detailVisible) return
    this._finishDetailClose()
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

  /* ------------------------------ 筛选表单 ------------------------------ */

  /** 展开 / 收起更多筛选条件（仅控制展示，不影响已填写条件）。 */
  onToggleFilters() {
    this.setData({ filtersExpanded: !this.data.filtersExpanded })
  },

  onInputKeyword(event) {
    this.setData({ 'filters.keyword': (event && event.detail && event.detail.value) || '' })
  },

  onInputSpaceId(event) {
    this.setData({ 'filters.spaceId': (event && event.detail && event.detail.value) || '' })
  },

  onInputSubmitter(event) {
    this.setData({ 'filters.submittedByAmourId': (event && event.detail && event.detail.value) || '' })
  },

  onChangeStatus(event) {
    const index = Number(event && event.detail && event.detail.value)
    if (!Number.isInteger(index) || index < 0 || index >= STATUS_OPTIONS.length) return
    this.setData({
      statusIndex: index,
      'filters.status': STATUS_OPTIONS[index].value,
    })
  },

  onChangeReviewType(event) {
    const index = Number(event && event.detail && event.detail.value)
    if (!Number.isInteger(index) || index < 0 || index >= REVIEW_TYPE_OPTIONS.length) return
    this.setData({
      reviewTypeIndex: index,
      'filters.reviewType': REVIEW_TYPE_OPTIONS[index].value,
    })
  },

  /** 开始日期（picker mode=date）→ `yyyy-MM-dd 00:00:00`。 */
  onChangeStartDate(event) {
    const value = String((event && event.detail && event.detail.value) || '').trim()
    if (!value) {
      this.setData({ startDate: '', 'filters.startTime': '' })
      return
    }
    this.setData({ startDate: value, 'filters.startTime': `${value} 00:00:00` })
  },

  /** 结束日期（picker mode=date）→ `yyyy-MM-dd 23:59:59`。 */
  onChangeEndDate(event) {
    const value = String((event && event.detail && event.detail.value) || '').trim()
    if (!value) {
      this.setData({ endDate: '', 'filters.endTime': '' })
      return
    }
    this.setData({ endDate: value, 'filters.endTime': `${value} 23:59:59` })
  },

  onClearDates() {
    this.setData({
      startDate: '',
      endDate: '',
      'filters.startTime': '',
      'filters.endTime': '',
    })
  },

  /** 查询：校验通过后收集条件、回到第 1 页；非法输入只 toast，不请求。 */
  async onQuery() {
    if (!this._ready) return
    const check = validateSpaceReviewFilters(this.data.filters || {})
    if (!check.ok) {
      wx.showToast({ title: check.message, icon: 'none' })
      return
    }
    await this.loadList(1)
  },

  /** 重置：清空全部条件并回到第 1 页。 */
  async onReset() {
    if (!this._ready) return
    this.setData({
      filters: createEmptyFilters(),
      statusIndex: 0,
      reviewTypeIndex: 0,
      startDate: '',
      endDate: '',
    })
    await this.loadList(1)
  },

  /** 刷新按钮：保持筛选条件与当前页；加载中禁用。 */
  async onRefreshList() {
    if (!this._ready || this.data.loading) return
    await this.loadList(this.data.current)
  },

  /** 下拉刷新：列表视图刷新当前页，详情视图刷新当前详情；结束后收起下拉动画。 */
  async onRefresherRefresh() {
    this.setData({ refresherTriggered: true })
    try {
      if (!this._ready) return
      if (this.data.detailVisible) {
        if (this.data.processing) return
        const id = this.data.detailTargetId
        if (id !== null && id !== undefined) {
          await this.loadDetail(id, { keepDetail: true })
        }
        await this._refreshReviewList()
        return
      }
      await this.loadList(this.data.current)
    } finally {
      this.setData({ refresherTriggered: false })
    }
  },

  /** 错误 + 重试：按当前页重试。 */
  async onRetryList() {
    if (!this._ready) return
    await this.loadList(this.data.current)
  },

  async onPrevPage() {
    if (!this._ready || this.data.loading) return
    if (this.data.current <= 1) return
    await this.loadList(this.data.current - 1)
  },

  async onNextPage() {
    if (!this._ready || this.data.loading || !this.data.hasNext) return
    await this.loadList(this.data.current + 1)
  },

  /** 加载更多：接在当前列表尾部追加下一页。 */
  async onLoadMore() {
    if (!this._ready || this.data.loading || !this.data.canLoadMore) return
    await this.loadList(this.data.current + 1, true)
  },

  /* ------------------------------- 列表 ------------------------------- */

  async loadList(page, append) {
    if (!this._ready) return
    const target = normalizePageNumber(page)
    const size = normalizePageSize(this.data.size)
    const filters = this.data.filters || {}
    const check = validateSpaceReviewFilters(filters)
    if (!check.ok) {
      wx.showToast({ title: check.message, icon: 'none' })
      return
    }
    const payload = buildSpaceReviewPagePayload(filters, { current: target, size })
    const requestId = (this._listSeq || 0) + 1
    this._listSeq = requestId
    this.setData({ loading: true, error: '' })

    try {
      const result = await fetchAdminSpaceReviewPage(payload)
      if (requestId !== this._listSeq) return
      const data = result && typeof result === 'object' ? result : {}
      const records = Array.isArray(data.records) ? data.records : []
      const totalNumber = Number(data.total)
      const total = Number.isFinite(totalNumber) && totalNumber > 0 ? Math.floor(totalNumber) : 0
      const totalPages = Math.max(1, Math.ceil(total / size))
      // 当前页被筛掉（审批后条目移出当前筛选）：回退到最后一个有数据的页码重新拉取。
      if (!append && target > 1 && records.length === 0 && total > 0 && target > totalPages) {
        await this.loadList(totalPages)
        return
      }
      const mapped = records.map(buildSpaceReviewRow)
      const rows = append && Array.isArray(this.data.rows) ? this.data.rows.concat(mapped) : mapped
      const hasNext = target < totalPages
      this.setData({
        rows,
        total,
        current: target,
        size,
        totalPages,
        loaded: true,
        loading: false,
        error: '',
        hasPrev: target > 1,
        hasNext,
        canLoadMore: hasNext && records.length > 0,
      })
    } catch (error) {
      if (requestId !== this._listSeq) return
      // 与 Web 一致：失败清空旧列表与总数，不回退旧数据。
      this.setData({
        rows: [],
        total: 0,
        current: target,
        size,
        totalPages: 1,
        loaded: true,
        loading: false,
        error: describeAdminError(error, LIST_ERROR_FALLBACK),
        hasPrev: false,
        hasNext: false,
        canLoadMore: false,
      })
    }
  },

  /* ------------------------------- 详情 ------------------------------- */

  onOpenDetail(event) {
    if (!this._ready) return
    const dataset = (event && event.currentTarget && event.currentTarget.dataset) || {}
    const rawId = dataset.id
    if (rawId === undefined || rawId === null || rawId === '') return
    const id = typeof rawId === 'number' ? rawId : Number(rawId)
    if (!Number.isFinite(id) || id <= 0) return
    if (openNativeDetail(this, PAGE_ROUTE, `detailId=${id}`, {
      refreshReviewList: () => { this.loadList(this.data.current) },
    })) return
    this._clearDetailCloseTimer()
    this._clearDetailSwipeTimer()
    this._detailSwipe = null
    this.setData({
      containerVisible: true,
      detailVisible: true,
      detailClosing: false,
      detailClosingView: null,
      detailOffset: 0,
      detailTransition: false,
      detailDragging: false,
      detail: null,
      detailError: '',
      detailLoading: true,
      approveReason: '',
      rejectReason: '',
      actionError: '',
      actionNotice: '',
    })
    return this.loadDetail(id)
  },

  async loadDetail(id, options) {
    if (!this._ready) return
    const keepDetail = Boolean(options && options.keepDetail)
    const requestId = (this._detailSeq || 0) + 1
    this._detailSeq = requestId
    const patch = {
      detailTargetId: id,
      detailLoading: true,
      detailError: '',
    }
    if (!keepDetail) patch.detail = null
    this.setData(patch)
    try {
      const result = await fetchAdminSpaceReviewDetail(id)
      if (requestId !== this._detailSeq) return
      if (!result || typeof result !== 'object') {
        this.setData({ detail: null, detailLoading: false, detailError: DETAIL_ERROR_FALLBACK })
        return
      }
      this.setData({
        detail: buildSpaceReviewDetail(result),
        detailLoading: false,
        detailError: '',
      })
    } catch (error) {
      if (requestId !== this._detailSeq) return
      this.setData({
        // 刷新失败时保留已展示的旧详情（顶部给出刷新错误提示），首次加载失败则保持空详情 + 错误态。
        detail: keepDetail ? this.data.detail : null,
        detailLoading: false,
        detailError: describeAdminError(error, DETAIL_ERROR_FALLBACK),
      })
    }
  },

  async onDetailRetry() {
    if (!this._ready) return
    const id = this.data.detailTargetId
    if (id === null || id === undefined) return
    this.setData({ actionError: '' })
    await this.loadDetail(id)
  },

  /** 刷新详情：保留当前详情内容直到新响应到达；处理中禁用。 */
  async onRefreshDetail() {
    if (!this._ready || this.data.processing) return
    const id = this.data.detailTargetId
    if (id === null || id === undefined) return
    this.setData({ actionError: '' })
    await this.loadDetail(id, { keepDetail: true })
  },

  /* ---------------------------- 右滑返回手势 ---------------------------- */

  onDetailTouchStart(event) {
    if (!this.data.detailVisible || this.data.detailClosing) return
    if (event && Array.isArray(event.touches) && event.touches.length > 1) return
    const touch = readSwipeTouch(event, false)
    if (!touch) return
    this._clearDetailSwipeTimer()
    const time = readSwipeEventTime(event)
    this._detailSwipe = {
      startX: touch.x,
      startY: touch.y,
      startTime: time,
      hasTime: hasSwipeEventTime(event),
      lastX: touch.x,
      lastTime: time,
      direction: '',
      distance: 0,
    }
    // 手指按下即清掉残留过渡；detailDragging 保持单调（只置位、不在手势中途回退），
    // 否则松手回弹后重新挂上入场动画会重播一次入场。
    const patch = { detailTransition: false }
    if (this.data.detailOffset !== 0) patch.detailOffset = 0
    this.setData(patch)
  },

  onDetailTouchMove(event) {
    const gesture = this._detailSwipe
    if (!gesture || !this.data.detailVisible || this.data.detailClosing) return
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
      this.setData({ detailDragging: true, detailTransition: false })
    }
    if (gesture.direction !== 'horizontal') return
    const width = getWindowWidth()
    const distance = Math.max(0, dx)
    const offset = Math.min(distance, width)
    gesture.distance = distance
    gesture.lastX = touch.x
    gesture.lastTime = readSwipeEventTime(event)
    this.setData({ detailOffset: offset })
  },

  onDetailTouchEnd(event) {
    return this._endDetailTouch(event, false)
  },

  onDetailTouchCancel(event) {
    return this._endDetailTouch(event, true)
  },

  _endDetailTouch(event, cancelled) {
    const gesture = this._detailSwipe
    if (!gesture) return
    this._detailSwipe = null
    if (!this.data.detailVisible || this.data.detailClosing) return
    if (gesture.direction !== 'horizontal') {
      if (this.data.detailOffset !== 0 || this.data.detailTransition) {
        this.setData({ detailOffset: 0, detailTransition: false })
      }
      return
    }
    if (cancelled) {
      this._bounceDetailBack()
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
      this._beginCloseDetail(Math.min(distance, width))
      return
    }
    this._bounceDetailBack()
  },

  _bounceDetailBack() {
    this._clearDetailSwipeTimer()
    this.setData({ detailTransition: true }, () => {
      if (!this.data.detailVisible) return
      this.setData({ detailOffset: 0 })
    })
    const timer = setTimeout(() => {
      if (this._detailSwipeTimer !== timer) return
      this._detailSwipeTimer = null
      if (this.data.detailVisible) this.setData({ detailTransition: false })
    }, DETAIL_SWIPE_DURATION + 20)
    this._detailSwipeTimer = timer
  },

  _clearDetailSwipeTimer() {
    if (this._detailSwipeTimer) {
      clearTimeout(this._detailSwipeTimer)
      this._detailSwipeTimer = null
    }
  },

  /** 关闭详情回列表：清理详情状态并递增详情序号，列表条件 / 页码 / 数据保持不变。 */
  onCloseDetail() {
    if (this.data.nativeDetail) {
      closeNativeDetail(this, `/${PAGE_ROUTE}`)
      return
    }
    this._beginCloseDetail(0)
  },

  _refreshReviewList() {
    if (this.data.nativeDetail) {
      this.getOpenerEventChannel?.()?.emit?.('refreshReviewList')
      return
    }
    return this.loadList(this.data.current)
  },

  _beginCloseDetail(startOffset) {
    this._detailSeq = (this._detailSeq || 0) + 1
    this._clearDetailCloseTimer()
    this._clearDetailSwipeTimer()
    this._detailSwipe = null
    const wasVisible = this.data.detailVisible === true
    if (!wasVisible) {
      this._finishDetailClose()
      return
    }
    const closingView = {
      detail: this.data.detail,
      detailLoading: this.data.detailLoading,
      detailError: this.data.detailError,
      actionNotice: this.data.actionNotice,
      actionError: this.data.actionError,
      approveReason: this.data.approveReason,
      rejectReason: this.data.rejectReason,
    }
    const width = getWindowWidth()
    const start = Math.max(0, Math.min(Number(startOffset) || 0, width))
    // 右滑跟手松手完成：详情层从手指当前位置继续滑出，容器保持显示；
    // 其余关闭（返回按钮 / 系统返回）直接交给 page-container 的滑出过渡。
    const swipeClose = start > 0
    this.setData({
      containerVisible: swipeClose ? true : false,
      detailVisible: false,
      detailLoading: false,
      detailError: '',
      detail: null,
      detailTargetId: null,
      approveReason: '',
      rejectReason: '',
      actionError: '',
      actionNotice: '',
      detailClosing: true,
      detailClosingView: closingView,
      detailOffset: swipeClose ? start : 0,
      detailTransition: swipeClose,
      detailDragging: false,
    }, () => {
      if (!swipeClose) return
      this.setData({ detailOffset: width })
    })
    // 容器离场由 page-container 的 transitionend / afterleave 收尾；定时器仅作兜底。
    const cleanupDelay = swipeClose ? DETAIL_LEAVE_DURATION : DETAIL_LEAVE_DURATION + 60
    const timer = setTimeout(() => {
      if (this._detailCloseTimer !== timer) return
      this._detailCloseTimer = null
      this._finishDetailClose()
    }, cleanupDelay)
    this._detailCloseTimer = timer
  },

  /** 收起详情层与页面容器：离场动画结束后清掉快照与位移过渡。 */
  _finishDetailClose() {
    this._clearDetailCloseTimer()
    if (!this.data.detailClosing) {
      if (this.data.containerVisible) this.setData({ containerVisible: false })
      return
    }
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

  /* ----------------------------- 审核操作 ----------------------------- */

  onInputApproveReason(event) {
    this.setData({ approveReason: (event && event.detail && event.detail.value) || '' })
  },

  onInputRejectReason(event) {
    this.setData({ rejectReason: (event && event.detail && event.detail.value) || '' })
  },

  /** 点击审核项上的按钮：按下标取当前详情里的审核项展示模型。 */
  _itemFromEvent(event) {
    const dataset = (event && event.currentTarget && event.currentTarget.dataset) || {}
    const index = Number(dataset.index)
    const detail = this.data.detail
    const list = detail && Array.isArray(detail.reviewItems) ? detail.reviewItems : []
    if (!Number.isInteger(index) || index < 0 || index >= list.length) return null
    return list[index]
  },

  async onApproveAll() {
    if (!this._ready || this._processing) return false
    const detail = this.data.detail
    if (!detail) return false
    if (!detail.isPending || !detail.canProcess) {
      wx.showToast({ title: STALE_SUBMISSION_TEXT, icon: 'none' })
      return false
    }
    const check = validateApproveReason(this.data.approveReason)
    if (!check.ok) {
      wx.showToast({ title: check.message, icon: 'none' })
      return false
    }
    const submissionId = detail.submissionId
    if (submissionId === null || submissionId === undefined) {
      wx.showToast({ title: STALE_SUBMISSION_TEXT, icon: 'none' })
      return false
    }
    return this._submitAction({
      key: 'approve-all',
      successText: ACTION_SUCCESS_TITLES['approve-all'],
      fallback: '审核通过失败',
      detailId: detail.submissionId,
      request: () => approveAdminSpaceReview(submissionId, check.value),
    })
  },

  async onRejectAll() {
    if (!this._ready || this._processing) return false
    const detail = this.data.detail
    if (!detail) return false
    if (!detail.isPending || !detail.canProcess) {
      wx.showToast({ title: STALE_SUBMISSION_TEXT, icon: 'none' })
      return false
    }
    const check = validateRejectReason(this.data.rejectReason)
    if (!check.ok) {
      wx.showToast({ title: check.message, icon: 'none' })
      return false
    }
    const submissionId = detail.submissionId
    if (submissionId === null || submissionId === undefined) {
      wx.showToast({ title: STALE_SUBMISSION_TEXT, icon: 'none' })
      return false
    }
    return this._submitAction({
      key: 'reject-all',
      successText: ACTION_SUCCESS_TITLES['reject-all'],
      fallback: '驳回失败',
      detailId: detail.submissionId,
      // 不传 item：整提交驳回。
      request: () => rejectAdminSpaceReview(submissionId, check.value),
    })
  },

  async onApproveItem(event) {
    if (!this._ready || this._processing) return false
    const detail = this.data.detail
    const item = this._itemFromEvent(event)
    if (!detail || !item) return false
    if (!detail.isPending || !item.isPending) {
      wx.showToast({ title: STALE_ITEM_TEXT, icon: 'none' })
      return false
    }
    if (!item.itemType || item.itemId === null || item.itemId === undefined) {
      wx.showToast({ title: MISSING_ITEM_TEXT, icon: 'none' })
      return false
    }
    const check = validateApproveReason(this.data.approveReason)
    if (!check.ok) {
      wx.showToast({ title: check.message, icon: 'none' })
      return false
    }
    const submissionId = detail.submissionId
    if (submissionId === null || submissionId === undefined) {
      wx.showToast({ title: STALE_SUBMISSION_TEXT, icon: 'none' })
      return false
    }
    const ref = { itemType: item.itemType, itemId: item.itemId }
    return this._submitAction({
      key: item.approveKey,
      successText: ACTION_SUCCESS_TITLES['approve-item'],
      fallback: '审核通过失败',
      detailId: detail.submissionId,
      request: () => approveAdminSpaceReviewItem(submissionId, ref, check.value),
    })
  },

  async onRejectItem(event) {
    if (!this._ready || this._processing) return false
    const detail = this.data.detail
    const item = this._itemFromEvent(event)
    if (!detail || !item) return false
    if (!detail.isPending || !item.isPending) {
      wx.showToast({ title: STALE_ITEM_TEXT, icon: 'none' })
      return false
    }
    if (!item.itemType || item.itemId === null || item.itemId === undefined) {
      wx.showToast({ title: MISSING_ITEM_TEXT, icon: 'none' })
      return false
    }
    const check = validateRejectReason(this.data.rejectReason)
    if (!check.ok) {
      wx.showToast({ title: check.message, icon: 'none' })
      return false
    }
    const submissionId = detail.submissionId
    if (submissionId === null || submissionId === undefined) {
      wx.showToast({ title: STALE_SUBMISSION_TEXT, icon: 'none' })
      return false
    }
    const ref = { itemType: item.itemType, itemId: item.itemId }
    return this._submitAction({
      key: item.rejectKey,
      successText: ACTION_SUCCESS_TITLES['reject-item'],
      fallback: '驳回失败',
      detailId: detail.submissionId,
      request: () => rejectAdminSpaceReviewItem(submissionId, ref, check.value),
    })
  },

  /**
   * 统一的审核动作提交：
   * - 同步置 _processing + data.processing，所有按钮禁用、重复点击直接忽略；
   * - 失败：toast + 页面内 actionError 展示后端 message，不清空已填写的备注 / 原因，可重试；
   * - 成功：先 toast + 页面内 actionNotice（保留到下次操作 / 刷新 / 关闭详情），清空输入，
   *   再 await Promise.all 重新拉取详情（若详情仍打开）与列表（保持当前筛选与页码）。
   */
  async _submitAction(options) {
    if (!this._ready || this._processing) return false
    const { key, successText, fallback, detailId, request } = options || {}
    this._processing = true
    this.setData({ processing: true, processingKey: key, actionError: '', actionNotice: '' })

    let succeeded = false
    try {
      await request()
      succeeded = true
    } catch (error) {
      const message = describeActionError(error, fallback)
      this.setData({ actionError: message })
      wx.showToast({ title: message, icon: 'none' })
    }
    if (!succeeded) {
      this._processing = false
      this.setData({ processing: false, processingKey: '' })
      return false
    }

    const message = successText || '处理成功'
    this.setData({ actionNotice: message, approveReason: '', rejectReason: '' })
    wx.showToast({ title: message, icon: 'none', duration: 2500 })

    try {
      const tasks = [this._refreshReviewList()]
      if (this.data.detailVisible && this.data.detailTargetId === detailId) {
        tasks.unshift(this.loadDetail(detailId, { keepDetail: true }))
      }
      await Promise.all(tasks)
    } catch (error) {
      // loadList / loadDetail 内部已落地各自的错误态与错误文案，这里不重复提示。
    } finally {
      this._processing = false
      this.setData({ processing: false, processingKey: '' })
    }
    return true
  },

  /* ----------------------------- 图片预览 ----------------------------- */

  onPreviewImage(event) {
    const dataset = (event && event.currentTarget && event.currentTarget.dataset) || {}
    const detail = this.data.detail
    const list = detail && Array.isArray(detail.reviewItems) ? detail.reviewItems : []
    const item = list[Number(dataset.itemIndex)]
    if (!item) return
    const images = dataset.group === 'before' ? item.beforeImages : item.afterImages
    if (!Array.isArray(images) || !images.length) return
    const rawIndex = Number(dataset.imageIndex)
    const index = Number.isInteger(rawIndex) && rawIndex >= 0 && rawIndex < images.length ? rawIndex : 0
    const current = images[index]
    if (!current || !current.src) return
    if (typeof wx.previewImage !== 'function') return
    wx.previewImage({
      urls: images.map(image => image.src),
      current: current.src,
    })
  },
})
