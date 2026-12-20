/**
 * 管理控制台 · 数据看板（只读）。
 *
 * - onLoad 保留 guardPageReady('pages/admin-dashboard/index', { silent: true })，不放行不发请求；
 * - 只复用 t2 封装的 Web 同源只读接口：POST /admin/dashboard/summary 与
 *   POST /admin/dashboard/activity（参数只带 startDate / endDate）；
 * - 两个区块独立加载、独立报错与重试：概况失败不清空访问区，反之亦然；
 * - 访问情况支持近 7 天 / 近 30 天 / 自定义日期（北京时间今天，跨度 ≤ maxRangeDays，缺省 90）；
 * - 刷新中禁止重复触发；切换日期用请求序号丢弃过期响应；
 * - 换日期立即清空旧数据并显示加载态，同日期刷新失败保留上次结果并明确标注；
 * - 缺失 / null / 非有限数字统一显示 `—`，不出现 NaN / Infinity / undefined。
 */
const { guardPageReady } = require('../../utils/access-control')
const {
  fetchAdminDashboardSummary,
  fetchAdminDashboardActivity,
} = require('../../api/admin-dashboard')
const { ADMIN_PAGE_COPY } = require('../../utils/admin-format')
const {
  DEFAULT_MAX_RANGE_DAYS,
  ACTIVITY_PRESETS,
  isValidDateKey,
  todayKey,
  normalizeMaxRangeDays,
  resolvePresetRange,
  validateCustomRange,
  buildActivityPayload,
  sameDateRange,
} = require('./admin-dashboard-date')
const {
  buildSummaryView,
  buildActivityView,
  describeDashboardError,
} = require('./admin-dashboard-model')

const PAGE_ROUTE = 'pages/admin-dashboard/index'
const DEFAULT_PRESET = '7d'

Page({
  data: {
    pageReady: false,
    copy: {
      loading: ADMIN_PAGE_COPY.loading,
      loadFailed: ADMIN_PAGE_COPY.loadFailed,
    },
    presets: ACTIVITY_PRESETS,
    activePreset: DEFAULT_PRESET,
    today: '',
    activityRange: null,
    customStartDate: '',
    customEndDate: '',
    customValid: true,
    customHint: '',
    maxRangeDays: DEFAULT_MAX_RANGE_DAYS,

    /* -------------------- 平台概况（不随访问日期变化） -------------------- */
    summary: buildSummaryView(null),
    summaryLoading: false,
    summaryLoaded: false,
    summaryError: '',

    /* -------------------- 访问情况（随日期筛选变化） -------------------- */
    activity: null,
    activityLoaded: false,
    activityLoading: false,
    activityRefreshing: false,
    activityError: '',
    loadedRange: null,
  },

  onLoad() {
    this._summarySeq = 0
    this._activitySeq = 0
    this._ready = false
    this.setData({ pageReady: false })
    return this._bootstrap()
  },

  currentNow() {
    return typeof this._now === 'function' ? this._now() : new Date()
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
    const now = this.currentNow()
    const initialRange = resolvePresetRange(DEFAULT_PRESET, now)
    if (!initialRange) return
    this.setData({
      pageReady: true,
      activePreset: DEFAULT_PRESET,
      today: todayKey(now),
      activityRange: initialRange,
      customStartDate: initialRange.startDate,
      customEndDate: initialRange.endDate,
      customValid: true,
      customHint: '',
    })
    this.loadSummary()
    this.loadActivity(initialRange)
  },

  /* ============================ 日期校验 ============================ */

  customCheck(startDate, endDate, maxDays) {
    const limit = maxDays === undefined ? this.data.maxRangeDays : maxDays
    return validateCustomRange(startDate, endDate, {
      today: todayKey(this.currentNow()),
      maxDays: normalizeMaxRangeDays(limit),
    })
  },

  applyCustomDates(startDate, endDate) {
    const check = this.customCheck(startDate, endDate)
    this.setData({
      customStartDate: startDate,
      customEndDate: endDate,
      customValid: check.valid,
      customHint: check.valid ? '' : check.message,
    })
  },

  /** 日期筛选：切换预设（7d / 30d 立即请求；custom 只切换模式，不直接发请求）。 */
  onSelectPreset(event) {
    if (!this._ready) return
    const dataset = event && event.currentTarget ? event.currentTarget.dataset : null
    const key = dataset ? dataset.preset : ''
    const preset = ACTIVITY_PRESETS.find(item => item.key === key)
    if (!preset) return
    if (key === 'custom') {
      const now = this.currentNow()
      const check = this.customCheck(this.data.customStartDate, this.data.customEndDate)
      this.setData({
        activePreset: 'custom',
        today: todayKey(now),
        customValid: check.valid,
        customHint: check.valid ? '' : check.message,
      })
      return
    }
    if (this.data.activePreset === key) {
      // 重复点击当前预设：按刷新处理；刷新中由 onRefreshActivity 忽略重复触发。
      this.onRefreshActivity()
      return
    }
    const range = resolvePresetRange(key, this.currentNow())
    if (!range) return
    this.setData({
      activePreset: key,
      today: todayKey(this.currentNow()),
      customHint: '',
    })
    this.loadActivity(range)
  },

  onCustomStartChange(event) {
    if (!this._ready) return
    const value = event && event.detail ? event.detail.value : ''
    if (!isValidDateKey(value)) return
    this.applyCustomDates(value, this.data.customEndDate)
  },

  onCustomEndChange(event) {
    if (!this._ready) return
    const value = event && event.detail ? event.detail.value : ''
    if (!isValidDateKey(value)) return
    this.applyCustomDates(this.data.customStartDate, value)
  },

  /** 自定义日期“查看”：校验不通过或请求进行中不发请求，避免重复触发。 */
  onApplyCustomRange() {
    if (!this._ready || this.data.activityLoading) return
    const payload = buildActivityPayload(this.data.customStartDate, this.data.customEndDate)
    const check = this.customCheck(
      payload ? payload.startDate : '',
      payload ? payload.endDate : '',
    )
    if (!check.valid) {
      this.setData({ customValid: false, customHint: check.message })
      return
    }
    this.setData({ customValid: true, customHint: '' })
    this.loadActivity(payload)
  },

  /* ============================ 平台概况 ============================ */

  onRefreshSummary() {
    if (!this._ready || this.data.summaryLoading) return
    return this.loadSummary()
  },

  onSummaryRetry() {
    if (!this._ready || this.data.summaryLoading) return
    return this.loadSummary()
  },

  /** 平台概况独立装载：失败只记录概况错误，不影响访问情况，也不清空已加载内容。 */
  async loadSummary() {
    if (!this._ready) return
    if (this.data.summaryLoading) return
    const requestId = (this._summarySeq || 0) + 1
    this._summarySeq = requestId
    this.setData({ summaryLoading: true, summaryError: '' })
    try {
      const result = await fetchAdminDashboardSummary()
      if (requestId !== this._summarySeq) return
      this.setData({
        summary: buildSummaryView(result),
        summaryLoaded: true,
        summaryLoading: false,
        summaryError: '',
      })
    } catch (error) {
      if (requestId !== this._summarySeq) return
      this.setData({
        summaryLoading: false,
        summaryError: describeDashboardError(error, '平台概况加载失败'),
      })
    }
  },

  /* ============================ 访问情况 ============================ */

  onRefreshActivity() {
    if (!this._ready || this.data.activityLoading) return
    return this.loadActivity(this.data.activityRange)
  },

  onActivityRetry() {
    if (!this._ready || this.data.activityLoading) return
    return this.loadActivity(this.data.activityRange)
  },

  /**
   * 加载访问情况。
   * - 换日期：立即清空旧数据并显示加载态（旧日期结果不会冒充新日期）；
   * - 同日期刷新：保留当前结果并标注“更新中…”，失败时继续展示上次成功结果；
   * - 每次请求带序号，过期响应直接丢弃。
   */
  async loadActivity(range) {
    if (!this._ready) return
    const target = range || this.data.activityRange
    const payload = buildActivityPayload(
      target && target.startDate,
      target && target.endDate,
    )
    if (!payload) return
    const requestId = (this._activitySeq || 0) + 1
    this._activitySeq = requestId
    const sameRange = Boolean(
      this.data.activityLoaded
      && this.data.activity
      && sameDateRange(payload, this.data.loadedRange),
    )
    if (sameRange) {
      this.setData({
        activityRange: payload,
        activityLoading: true,
        activityRefreshing: true,
        activityError: '',
      })
    } else {
      this.setData({
        activityRange: payload,
        activity: null,
        activityLoaded: false,
        loadedRange: null,
        activityLoading: true,
        activityRefreshing: false,
        activityError: '',
      })
    }
    try {
      const result = await fetchAdminDashboardActivity({
        startDate: payload.startDate,
        endDate: payload.endDate,
      })
      if (requestId !== this._activitySeq) return
      const view = buildActivityView(result)
      const check = this.customCheck(this.data.customStartDate, this.data.customEndDate, view.maxRangeDays)
      this.setData({
        activity: view,
        activityLoaded: true,
        loadedRange: payload,
        activityLoading: false,
        activityRefreshing: false,
        activityError: '',
        maxRangeDays: view.maxRangeDays,
        customValid: check.valid,
        customHint: check.valid ? '' : check.message,
      })
    } catch (error) {
      if (requestId !== this._activitySeq) return
      this.setData({
        activityLoading: false,
        activityRefreshing: false,
        activityError: describeDashboardError(error, '访问数据加载失败'),
      })
    }
  },
})
