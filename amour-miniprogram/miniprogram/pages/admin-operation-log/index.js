/**
 * 管理控制台 · 操作日志（只读）。
 *
 * 仅管理员可进入（guardPageReady → ADMIN 访问级别）；只调用 Web 同源的两个查询接口：
 * POST /admin/operation-log/list 与 POST /admin/operation-log/detail。
 * 不提供任何写 / 删 / 导出入口；请求正文、响应正文仅原样纯文本展示。
 * iOS 在页面栈中打开详情，其余端在列表上方显示详情；返回保留列表位置。
 *
 * 竞态：列表与详情各自维护递增序号（_listSeq / _detailSeq），成功与失败都只在
 * 「当前序号」时落地状态，过期响应 / 错误直接丢弃；列表请求失败会清空旧列表并展示错误。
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
  fetchAdminOperationLogPage,
  fetchAdminOperationLogDetail,
} = require('../../api/admin-operation-log')
const {
  DEFAULT_PAGE_SIZE,
  CLIENT_TYPE_OPTIONS,
  HTTP_METHOD_OPTIONS,
  TIME_FORMAT_HINT,
  createEmptyOperationLogFilters,
  normalizePageNumber,
  normalizePageSize,
  buildOperationLogPagePayload,
  validateOperationLogFilters,
  buildOperationLogRow,
  buildOperationLogDetail,
} = require('./admin-operation-log-query')

const PAGE_ROUTE = 'pages/admin-operation-log/index'

const LIST_ERROR_FALLBACK = '操作日志加载失败'
const DETAIL_ERROR_FALLBACK = '操作日志详情加载失败'
const EMPTY_LIST_TEXT = '暂无符合条件的操作日志'
const EMPTY_DETAIL_TEXT = '暂无日志详情'
const BODY_NOTICE = '以下正文为采集时已脱敏并截断后的存储值，仅原样只读展示。'
/** 与 WXSS 中详情入场 / 离场 / 回弹动画时长保持一致。 */
const DETAIL_LEAVE_DURATION = DETAIL_SWIPE_DURATION

const CLIENT_TYPE_PICKER = CLIENT_TYPE_OPTIONS.map(item => item.label)
const HTTP_METHOD_PICKER = ['全部方法'].concat(HTTP_METHOD_OPTIONS)
const CLIENT_TYPE_VALUES = CLIENT_TYPE_OPTIONS.map(item => item.value)

Page({
  data: {
    pageReady: false,
    filters: createEmptyOperationLogFilters(),
    filtersExpanded: false,
    startDate: '',
    endDate: '',
    clientTypeIndex: 0,
    clientTypeRange: CLIENT_TYPE_PICKER,
    httpMethodIndex: 0,
    httpMethodRange: HTTP_METHOD_PICKER,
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
    /* 列表滚动位置：进入详情前记录，返回后由 scroll-top 对齐恢复。 */
    listScrollTop: 0,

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
    emptyListText: EMPTY_LIST_TEXT,
    emptyDetailText: EMPTY_DETAIL_TEXT,
    bodyNotice: BODY_NOTICE,
  },

  async onLoad(options) {
    const id = Number(options?.detailId)
    this._nativeDetailId = Number.isFinite(id) ? id : null
    this._ready = false
    this._listSeq = 0
    this._detailSeq = 0
    this._detailCloseTimer = null
    this._detailSwipe = null
    this._detailSwipeTimer = null
    this._listScrollTop = 0
    this._savedDetailScrollTop = 0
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

  /* ------------------------------ 筛选表单 ------------------------------ */

  /** 展开 / 收起更多筛选条件（仅控制展示，不影响已填写条件）。 */
  onToggleFilters() {
    this.setData({ filtersExpanded: !this.data.filtersExpanded })
  },

  onInputUserId(event) {
    this.setData({ 'filters.userId': (event && event.detail && event.detail.value) || '' })
  },

  onInputHttpStatus(event) {
    this.setData({ 'filters.httpStatus': (event && event.detail && event.detail.value) || '' })
  },

  onInputBusinessErrorCode(event) {
    this.setData({ 'filters.businessErrorCode': (event && event.detail && event.detail.value) || '' })
  },

  onInputTraceId(event) {
    this.setData({ 'filters.traceId': (event && event.detail && event.detail.value) || '' })
  },

  onInputRequestPath(event) {
    this.setData({ 'filters.requestPath': (event && event.detail && event.detail.value) || '' })
  },

  onInputHttpMethod(event) {
    this.setData({ 'filters.httpMethod': (event && event.detail && event.detail.value) || '' })
  },

  onChangeClientType(event) {
    const index = Number(event && event.detail && event.detail.value)
    if (!Number.isInteger(index) || index < 0 || index >= CLIENT_TYPE_VALUES.length) return
    this.setData({
      clientTypeIndex: index,
      'filters.clientType': CLIENT_TYPE_VALUES[index],
    })
  },

  onChangeHttpMethod(event) {
    const index = Number(event && event.detail && event.detail.value)
    if (!Number.isInteger(index) || index < 0 || index >= HTTP_METHOD_PICKER.length) return
    this.setData({
      httpMethodIndex: index,
      'filters.httpMethod': index === 0 ? '' : HTTP_METHOD_PICKER[index],
    })
  },

  /** 开始日期（picker mode=date）→ `yyyy-MM-dd 00:00:00`。 */
  onChangeStartDate(event) {
    const value = String((event && event.detail && event.detail.value) || '').trim()
    if (!value) {
      this.onClearDates()
      return
    }
    this.setData({
      startDate: value,
      'filters.startTime': `${value} 00:00:00`,
    })
  },

  /** 结束日期（picker mode=date）→ `yyyy-MM-dd 23:59:59`。 */
  onChangeEndDate(event) {
    const value = String((event && event.detail && event.detail.value) || '').trim()
    if (!value) {
      this.onClearDates()
      return
    }
    this.setData({
      endDate: value,
      'filters.endTime': `${value} 23:59:59`,
    })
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
    const filters = this.data.filters || {}
    const check = validateOperationLogFilters(filters)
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
      filters: createEmptyOperationLogFilters(),
      startDate: '',
      endDate: '',
      clientTypeIndex: 0,
      httpMethodIndex: 0,
    })
    await this.loadList(1)
  },

  /** 刷新：保持筛选条件与当前页；加载中禁用。 */
  async onRefresh() {
    if (!this._ready || this.data.loading) return
    await this.loadList(this.data.current)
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
    const payload = buildOperationLogPagePayload(this.data.filters || {}, { current: target, size })
    const requestId = (this._listSeq || 0) + 1
    this._listSeq = requestId
    this.setData({ loading: true, error: '' })

    try {
      const result = await fetchAdminOperationLogPage(payload)
      if (requestId !== this._listSeq) return
      const data = result && typeof result === 'object' ? result : {}
      const records = Array.isArray(data.records) ? data.records : []
      const totalNumber = Number(data.total)
      const total = Number.isFinite(totalNumber) && totalNumber > 0 ? totalNumber : 0
      const mapped = records.map(buildOperationLogRow)
      const rows = append && Array.isArray(this.data.rows) ? this.data.rows.concat(mapped) : mapped
      const totalPages = Math.max(1, Math.ceil(total / size))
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
      // Web 同样：失败清空旧列表与总数，不回退旧数据。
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
    if (!Number.isFinite(id)) return
    if (openNativeDetail(this, PAGE_ROUTE, `detailId=${id}`)) return
    this._captureListPosition()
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
    })
    return this.loadDetail(id)
  },

  async loadDetail(id) {
    if (!this._ready) return
    const requestId = (this._detailSeq || 0) + 1
    this._detailSeq = requestId
    this.setData({
      detailTargetId: id,
      detailLoading: true,
      detailError: '',
      detail: null,
    })
    try {
      const result = await fetchAdminOperationLogDetail({ id })
      if (requestId !== this._detailSeq) return
      this.setData({
        detail: result && typeof result === 'object' ? buildOperationLogDetail(result) : null,
        detailLoading: false,
        detailError: '',
      })
    } catch (error) {
      if (requestId !== this._detailSeq) return
      this.setData({
        detail: null,
        detailLoading: false,
        detailError: describeAdminError(error, DETAIL_ERROR_FALLBACK),
      })
    }
  },

  async onDetailRetry() {
    if (!this._ready) return
    const id = this.data.detailTargetId
    if (id === null || id === undefined) return
    await this.loadDetail(id)
  },

  /* ---------------------------- 右滑返回手势 ---------------------------- */

  onDetailTouchStart(event) {
    if (!this.data.detailVisible || this.data.detailClosing) return
    if (event && Array.isArray(event.touches) && event.touches.length > 1) return
    const touch = readSwipeTouch(event, false)
    if (!touch) return
    this._clearDetailSwipeTimer()
    const time = readSwipeEventTime(event)
    const drags = (this._detailSwipeDrags || 0) + 1
    this._detailSwipeDrags = drags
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
    // 手指按下即清掉残留过渡并进入跟手态；记录 drags 次数，仅本次手势维持无过渡。
    // 进入动画由 page-container 负责，手势期间位移直接由 translateX 接管。
    const patch = { detailDragging: true, detailTransition: false }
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
      // 仅响应向右滑动；纵向或左滑交给页面滚动 / 不处理。
      if (dx <= 0 || Math.abs(dy) >= Math.abs(dx)) {
        gesture.direction = 'other'
        return
      }
      gesture.direction = 'horizontal'
      // 确认横向右滑后才切到跟手态：去掉入场动画，位移直接由手指驱动。
      this.setData({ detailTransition: false })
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

  /** 未达到阈值：以过渡动画回弹回详情原位置。 */
  _bounceDetailBack() {
    this._clearDetailSwipeTimer()
    const drags = this._detailSwipeDrags || 0
    this.setData({ detailTransition: true }, () => {
      if (!this.data.detailVisible) return
      this.setData({ detailOffset: 0 })
    })
    const timer = setTimeout(() => {
      if (this._detailSwipeTimer !== timer) return
      this._detailSwipeTimer = null
      // 仅当期间没有新的手势按下时，才恢复「非跟手态」的入场 / 离场过渡。
      if (this.data.detailVisible && this._detailSwipeDrags === drags) {
        this.setData({ detailTransition: false, detailDragging: false })
      }
    }, DETAIL_SWIPE_DURATION + 20)
    this._detailSwipeTimer = timer
  },

  _clearDetailSwipeTimer() {
    if (this._detailSwipeTimer) {
      clearTimeout(this._detailSwipeTimer)
      this._detailSwipeTimer = null
    }
  },

  /**
   * 关闭详情回列表：同步清理详情状态并递增详情序号，列表条件 / 页码 / 数据保持不变。
   * 点击返回 / 导航栏返回交给 page-container 滑出；右滑松手从手指当前位置继续滑出。
   */
  onCloseDetail() {
    if (this.data.nativeDetail) {
      closeNativeDetail(this, `/${PAGE_ROUTE}`)
      return
    }
    this._beginCloseDetail(0)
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
      detailTargetId: null,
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

  /* ------------------------------ 返回层级 ------------------------------ */

  /**
   * 活动中的触摸手势由 touchend 按自定义阈值收尾，不能被 page-container 抢先关闭。
   * 安卓返回键 / navigateBack 等没有活动触摸的系统返回仍逐级关闭详情。
   */
  onDetailBeforeLeave() {
    if (this._detailSwipe) return
    if (this.data.detailVisible) this._beginCloseDetail(0)
  },

  /** page-container 离场动画结束：收尾关闭态，避免容器残留。 */
  onDetailAfterLeave() {
    if (this.data.detailVisible) return
    this._finishDetailClose()
  },

  /* ------------------------------ 上一级列表位置 ------------------------------ */

  /** 列表 scroll-view 滚动时记录停留位置，供进入详情后再返回时恢复。 */
  onListScroll(event) {
    const top = event && event.detail ? Number(event.detail.scrollTop) : NaN
    if (Number.isFinite(top) && top >= 0) this._listScrollTop = top
  },

  /** 进入详情前记住上一级日志列表的滚动位置（筛选、页码与已加载数据随页面保留）。 */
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

  /** 导航栏返回：详情打开时先回到日志列表，列表态才退出页面栈。 */
  onNavBack() {
    if (this.data.nativeDetail || this.data.detailVisible) {
      this.onCloseDetail()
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
})

module.exports = {
  CLIENT_TYPE_PICKER,
  HTTP_METHOD_PICKER,
  BODY_NOTICE,
  EMPTY_LIST_TEXT,
  EMPTY_DETAIL_TEXT,
}
