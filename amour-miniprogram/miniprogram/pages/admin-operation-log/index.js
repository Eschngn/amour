/**
 * 管理控制台 · 操作日志（只读）。
 *
 * 仅管理员可进入（guardPageReady → ADMIN 访问级别）；只调用 Web 同源的两个查询接口：
 * POST /admin/operation-log/list 与 POST /admin/operation-log/detail。
 * 不提供任何写 / 删 / 导出入口；请求正文、响应正文仅原样纯文本展示。
 *
 * 竞态：列表与详情各自维护递增序号（_listSeq / _detailSeq），成功与失败都只在
 * 「当前序号」时落地状态，过期响应 / 错误直接丢弃；列表请求失败会清空旧列表并展示错误。
 */
const { guardPageReady } = require('../../utils/access-control')
const { describeAdminError } = require('../../utils/admin-format')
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

const CLIENT_TYPE_PICKER = CLIENT_TYPE_OPTIONS.map(item => item.label)
const HTTP_METHOD_PICKER = ['全部方法'].concat(HTTP_METHOD_OPTIONS)
const CLIENT_TYPE_VALUES = CLIENT_TYPE_OPTIONS.map(item => item.value)

Page({
  data: {
    pageReady: false,
    filters: createEmptyOperationLogFilters(),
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

    detailVisible: false,
    detailLoading: false,
    detailError: '',
    detail: null,
    detailTargetId: null,
    emptyListText: EMPTY_LIST_TEXT,
    emptyDetailText: EMPTY_DETAIL_TEXT,
    bodyNotice: BODY_NOTICE,
  },

  async onLoad() {
    this._ready = false
    this._listSeq = 0
    this._detailSeq = 0
    this.setData({ pageReady: false })
    return this._bootstrap()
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
    // 不阻塞 onLoad：列表加载自行管理 loading / 错误状态。
    this.loadList(1)
  },

  /* ------------------------------ 筛选表单 ------------------------------ */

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
    this.setData({ detailVisible: true })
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

  /** 关闭详情回列表：只清理详情状态并递增详情序号，列表条件 / 页码 / 数据保持不变。 */
  onCloseDetail() {
    this._detailSeq = (this._detailSeq || 0) + 1
    this.setData({
      detailVisible: false,
      detailLoading: false,
      detailError: '',
      detail: null,
      detailTargetId: null,
    })
  },
})

module.exports = {
  CLIENT_TYPE_PICKER,
  HTTP_METHOD_PICKER,
  BODY_NOTICE,
  EMPTY_LIST_TEXT,
  EMPTY_DETAIL_TEXT,
}
