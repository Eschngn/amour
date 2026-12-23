import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'

/**
 * 管理控制台 · 数据看板（只读）测试。
 *
 * 覆盖三层：
 * 1. 页内纯日期工具 admin-dashboard-date.js：北京时间“今天”（跨北京时间零点）、
 *    预设区间 7d / 30d、区间天数、maxRangeDays 归一化、自定义校验、payload 构造；
 * 2. 页内纯视图模型 admin-dashboard-model.js：平台概况 / 访问情况字段渲染、
 *    缺失值 `—`、环比 null、渠道顺序与名称、每日明细 7 字段、空态标记、说明项；
 * 3. 真实页面 pages/admin-dashboard/index.js：守卫拦截不发请求、管理员放行后的首屏请求
 *    与参数、独立错误重试、加载态、空态、刷新中防重复、换日期竞态丢弃、自定义校验。
 */

const storage = new Map()
const requests = []
const held = []
const routes = new Map()
const navigations = []
const toasts = []
let pageOptions = null

function installWx() {
  globalThis.wx = {
    getAccountInfoSync: () => ({ miniProgram: { envVersion: 'release' } }),
    getStorageSync: key => (storage.has(key) ? storage.get(key) : ''),
    setStorageSync: (key, value) => storage.set(key, value),
    removeStorageSync: key => storage.delete(key),
    request(options) {
      const path = String(options.url).replace(/^https?:\/\/[^/]+/, '').replace(/^\/api/, '')
      const record = { path, data: options.data, method: options.method, options }
      requests.push(record)
      const handler = routes.get(path)
      if (handler) {
        handler(options, record)
        return
      }
      held.push(record)
    },
    showToast(options) {
      toasts.push(options && options.title)
      if (options && options.success) options.success()
    },
    reLaunch(options) {
      navigations.push({ type: 'reLaunch', url: options.url })
      if (options.success) options.success()
    },
    navigateTo(options) {
      navigations.push({ type: 'navigateTo', url: options.url })
      if (options.success) options.success()
    },
    navigateBack() {},
    switchTab(options) {
      navigations.push({ type: 'switchTab', url: options.url })
      if (options.success) options.success()
    },
    login(options) {
      if (options && options.success) options.success({ code: 'mock-wechat-code' })
    },
  }
  globalThis.getApp = () => ({ globalData: {} })
  globalThis.getCurrentPages = () => [{ route: 'pages/admin-dashboard/index' }]
}

installWx()
globalThis.Page = (options) => {
  pageOptions = options
}

await import('../miniprogram/pages/admin-dashboard/index.js')
const auth = await import('../miniprogram/utils/auth.js')
const sessionState = await import('../miniprogram/utils/session-state.js')

const DATE = await import('../miniprogram/pages/admin-dashboard/admin-dashboard-date.js')
const MODEL = await import('../miniprogram/pages/admin-dashboard/admin-dashboard-model.js')
const FORMAT = await import('../miniprogram/utils/admin-format.js')

const PAGE_FILE = new URL('../miniprogram/pages/admin-dashboard/index.js', import.meta.url)
const WXML_FILE = new URL('../miniprogram/pages/admin-dashboard/index.wxml', import.meta.url)
const JSON_FILE = new URL('../miniprogram/pages/admin-dashboard/index.json', import.meta.url)
const LESS_FILE = new URL('../miniprogram/pages/admin-dashboard/index.less', import.meta.url)

const ADMIN_PROFILE = {
  username: 'admin',
  displayName: '平台管理员',
  avatar: '',
  email: '',
  passwordSet: true,
  permissions: [],
  platformAdmin: true,
}

const NOW = new Date('2026-12-20T04:00:00Z') // 北京时间 2026-12-20 12:00
const flush = () => new Promise(resolve => setTimeout(resolve, 0))
async function settle() {
  await flush()
  await flush()
}

function ok(options, data) {
  options.success({ statusCode: 200, data: { success: true, data } })
}

function bizError(options, message = '服务异常', statusCode = 500) {
  options.success({ statusCode, data: { success: false, message, errorCode: String(statusCode) } })
}

function networkFail(options, errMsg = 'request:fail timeout') {
  options.fail({ errMsg })
}

function takeHeld(path) {
  const record = held.find(item => item.path === path && !item.taken)
  assert.ok(record, `期望存在挂起请求：${path}`)
  record.taken = true
  return record
}

function adminRequests() {
  return requests.filter(record => record.path.startsWith('/admin/dashboard/'))
}

function seedStorage({ token = 'token-a', platformAdmin = true } = {}) {
  if (token) {
    storage.set('amour_token', token)
    storage.set('amour_username', 'admin')
    storage.set('amour_display_name', '平台管理员')
    storage.set('amour_avatar', '')
    storage.set('amour_email', '')
    storage.set('amour_password_set', true)
    storage.set('amour_permissions', [])
  }
  if (platformAdmin !== undefined) storage.set('amour_platform_admin', platformAdmin)
}

function routeOk(path, data) {
  routes.set(path, options => ok(options, data))
}

function createPage() {
  const instance = Object.create(null)
  Object.keys(pageOptions).forEach((key) => {
    if (key === 'data') return
    instance[key] = pageOptions[key]
  })
  instance.data = JSON.parse(JSON.stringify(pageOptions.data))
  instance.setData = (patch, callback) => {
    Object.keys(patch).forEach((key) => {
      if (key.indexOf('.') === -1) {
        instance.data[key] = patch[key]
        return
      }
      const parts = key.split('.')
      let target = instance.data
      parts.slice(0, -1).forEach((part) => {
        if (!target[part] || typeof target[part] !== 'object') target[part] = {}
        target = target[part]
      })
      target[parts[parts.length - 1]] = patch[key]
    })
    if (typeof callback === 'function') callback()
  }
  return instance
}

/** 以管理员会话挂载页面：固定“现在”为北京时间 2026-12-20 12:00。 */
async function mountAdminPage(now = NOW) {
  seedStorage()
  routeOk('/user/profile', ADMIN_PROFILE)
  routeOk('/space/status', null)
  const page = createPage()
  page._now = () => now
  await page.onLoad({})
  return page
}

/* ============================ 夹具（对齐后端 VO） ============================ */

function summaryFixture(overrides = {}) {
  return {
    pendingSpaceReviewCount: 2,
    pendingReviewItemCount: 5,
    pendingContentReviewCount: 3,
    recentRejectedReviewCount: 4,
    recentUnpublishedCount: 6,
    totalSpaceCount: 120,
    waitingSpaceCount: 7,
    normalSpaceCount: 88,
    frozenSpaceCount: 3,
    archivedSpaceCount: 9,
    unbindPendingSpaceCount: 2,
    unboundSpaceCount: 11,
    publicSpaceCount: 42,
    totalUserCount: 1000,
    activeUserCount: 66,
    platformAdminCount: 2,
    destroyedSpaceCount: 13,
    generatedAt: '2026-12-20 12:00:00',
    ...overrides,
  }
}

function channelFixture(overrides = {}) {
  return {
    clientType: 'web',
    clientTypeText: '网页端',
    totalPv: 120,
    totalUv: 30,
    averagePv: 17.1,
    averageUv: 4.3,
    pvShare: 60,
    uvShare: 50,
    previousTotalPv: 100,
    previousTotalUv: 40,
    pvChangeRate: 20,
    uvChangeRate: -25,
    ...overrides,
  }
}

function dailyFixture(overrides = {}) {
  return {
    date: '2026-12-20',
    pv: 10,
    uv: 4,
    webPv: 6,
    webUv: 3,
    miniprogramPv: 4,
    miniprogramUv: 2,
    ...overrides,
  }
}

function activityFixture(overrides = {}) {
  return {
    startDate: '2026-12-14',
    endDate: '2026-12-20',
    days: 7,
    totalPv: 200,
    totalUv: 50,
    averagePv: 28.6,
    averageUv: 7.1,
    previousStartDate: '2026-12-07',
    previousEndDate: '2026-12-13',
    previousTotalPv: 160,
    previousTotalUv: 40,
    pvChangeRate: 25,
    uvChangeRate: 25,
    daily: [
      dailyFixture({ date: '2026-12-19', pv: 20, uv: 8, webPv: 16, webUv: 6 }),
      dailyFixture({ date: '2026-12-20' }),
    ],
    channels: [
      channelFixture({ clientType: 'miniprogram', clientTypeText: '微信小程序', totalPv: 80, totalUv: 20, pvShare: 40, uvShare: 50, pvChangeRate: 33.3, uvChangeRate: null }),
      channelFixture(),
    ],
    generatedAt: '2026-12-20 12:00:00',
    timezone: 'Asia/Shanghai',
    coverage: '网页端与微信小程序的用户内容页面',
    channelNote: '来源字段上线前的历史记录归入网页端',
    historyNote: '更早的数据可能缺少来源信息',
    maxRangeDays: 60,
    retentionDays: 180,
    ...overrides,
  }
}

test.beforeEach(() => {
  installWx()
  auth.clearAuth()
  sessionState.resetForTests()
  storage.clear()
  requests.length = 0
  held.length = 0
  routes.clear()
  navigations.length = 0
  toasts.length = 0
})

/* ============================ 纯日期工具 ============================ */

test('todayKey：按北京时间取今天，跨 UTC 零点不串日', () => {
  // 北京时间 2026-12-20 00:30 → UTC 还是 12-19：不能直接用 toISOString 的日期。
  assert.equal(DATE.todayKey(new Date('2026-12-19T16:30:00Z')), '2026-12-20')
  // 北京时间 2026-12-20 23:59 → UTC 12-20 15:59。
  assert.equal(DATE.todayKey(new Date('2026-12-20T15:59:00Z')), '2026-12-20')
  // 北京时间 2026-12-21 00:00 → UTC 仍是 12-20。
  assert.equal(DATE.todayKey(new Date('2026-12-20T16:00:00Z')), '2026-12-21')
  // 北京时间 2026-01-01 00:10 → 跨年。
  assert.equal(DATE.todayKey(new Date('2025-12-31T16:10:00Z')), '2026-01-01')
  assert.notEqual(DATE.todayKey(new Date('2026-12-19T16:30:00Z')), new Date('2026-12-19T16:30:00Z').toISOString().slice(0, 10))
})

test('resolvePresetRange：近 7 天 / 近 30 天含今天与起止两天；custom 不产生请求区间', () => {
  assert.deepEqual(DATE.resolvePresetRange('7d', NOW), { startDate: '2026-12-14', endDate: '2026-12-20' })
  assert.deepEqual(DATE.resolvePresetRange('30d', NOW), { startDate: '2026-11-21', endDate: '2026-12-20' })
  assert.equal(DATE.resolvePresetRange('custom', NOW), null)
  assert.equal(DATE.resolvePresetRange('unknown', NOW), null)
  assert.equal(DATE.ACTIVITY_PRESETS.length, 3)
  assert.deepEqual(DATE.ACTIVITY_PRESETS.map(item => item.label), ['近 7 天', '近 30 天', '自定义日期'])
  // 跨月 / 跨年：北京时间 2026-01-02 的 7 天从 2025-12-27 开始。
  assert.deepEqual(
    DATE.resolvePresetRange('7d', new Date('2026-01-01T17:00:00Z')),
    { startDate: '2025-12-27', endDate: '2026-01-02' },
  )
  assert.equal(DATE.countDays('2026-12-14', '2026-12-20'), 7)
  assert.equal(DATE.countDays('2026-12-14', '2026-12-14'), 1)
  assert.equal(DATE.countDays('2026-12-20', '2026-12-14'), 0)
  assert.equal(DATE.addDays('2026-12-31', 1), '2027-01-01')
  assert.equal(DATE.addDays('2026-12-01', -1), '2026-11-30')
})

test('validateCustomRange：必填 → 合法日期 → 开始≤结束 → 结束≤今天 → 跨度≤maxRangeDays', () => {
  const options = { today: '2026-12-20', maxDays: 90 }
  assert.equal(DATE.validateCustomRange('', '2026-12-20', options).message, '请选择开始和结束日期')
  assert.equal(DATE.validateCustomRange('2026-12-20', '', options).message, '请选择开始和结束日期')
  assert.equal(DATE.validateCustomRange('2026-02-30', '2026-12-20', options).message, '请选择有效的日期')
  assert.equal(DATE.validateCustomRange('2026-12-20', '2026-13-01', options).message, '请选择有效的日期')
  assert.equal(DATE.validateCustomRange('2026-12-21', '2026-12-20', options).message, '结束日期不能早于开始日期')
  assert.equal(DATE.validateCustomRange('2026-12-01', '2026-12-21', options).message, '结束日期不能晚于今天')
  // 90 天整合法，91 天超限。
  assert.equal(DATE.validateCustomRange('2026-09-22', '2026-12-20', options).valid, true)
  assert.equal(DATE.validateCustomRange('2026-09-21', '2026-12-20', options).message, '最多可查看 90 天')
  // maxDays 使用接口返回的 maxRangeDays；缺省 / 非法回退 90。
  assert.equal(DATE.validateCustomRange('2026-11-01', '2026-12-20', { today: '2026-12-20', maxDays: 30 }).message, '最多可查看 30 天')
  assert.equal(DATE.normalizeMaxRangeDays(undefined), 90)
  assert.equal(DATE.normalizeMaxRangeDays(0), 90)
  assert.equal(DATE.normalizeMaxRangeDays('abc'), 90)
  assert.equal(DATE.normalizeMaxRangeDays('60'), 60)
  assert.equal(DATE.normalizeMaxRangeDays(Infinity), 90)
  // 闰年合法。
  assert.equal(DATE.isValidDateKey('2028-02-29'), true)
  assert.equal(DATE.isValidDateKey('2026-02-29'), false)
})

test('buildActivityPayload：只带 startDate / endDate；缺任一返回 null', () => {
  assert.deepEqual(DATE.buildActivityPayload('2026-12-14', '2026-12-20'), {
    startDate: '2026-12-14',
    endDate: '2026-12-20',
  })
  assert.deepEqual(Object.keys(DATE.buildActivityPayload(' 2026-12-14 ', '2026-12-20 ')).sort(), ['endDate', 'startDate'])
  assert.equal(DATE.buildActivityPayload('', '2026-12-20'), null)
  assert.equal(DATE.buildActivityPayload('2026-12-14', undefined), null)
})

test('formatRangeLabel / formatWeekday / sameDateRange', () => {
  assert.equal(DATE.formatRangeLabel('2026-12-14', '2026-12-20', 7), '2026-12-14 至 2026-12-20（共 7 天）')
  assert.equal(DATE.formatRangeLabel('2026-12-14', '2026-12-20'), '2026-12-14 至 2026-12-20')
  assert.equal(DATE.formatRangeLabel('', ''), '—')
  assert.equal(DATE.formatRangeLabel('2026-12-14', ''), '2026-12-14')
  assert.equal(DATE.formatWeekday('2026-12-20'), '周日')
  assert.equal(DATE.formatWeekday('2026-12-14'), '周一')
  assert.equal(DATE.formatWeekday('bad'), '')
  assert.equal(DATE.sameDateRange({ startDate: 'a', endDate: 'b' }, { startDate: 'a', endDate: 'b' }), true)
  assert.equal(DATE.sameDateRange({ startDate: 'a', endDate: 'b' }, { startDate: 'a', endDate: 'c' }), false)
  assert.equal(DATE.sameDateRange(null, { startDate: 'a', endDate: 'b' }), false)
})

/* ============================ 纯视图模型 ============================ */

test('buildSummaryView：Web 同源 4 概览卡（含 note）/ 空间状态 6 项 / 待办 / 用户与销毁空间 / generatedAt', () => {
  const view = MODEL.buildSummaryView(summaryFixture())
  assert.deepEqual(view.cards.map(card => [card.label, card.value, card.note]), [
    ['待审核空间', '2', '等待处理的公开提交'],
    ['待审核内容', '3', '故事、照片与纪念日'],
    ['空间总数', '120', '含等待绑定与已解绑'],
    ['公开空间', '42', '在恋爱广场可见'],
  ])
  assert.deepEqual(view.cards.map(card => card.key), [
    'pendingSpaceReviewCount',
    'pendingContentReviewCount',
    'totalSpaceCount',
    'publicSpaceCount',
  ])
  assert.deepEqual(view.spaceStatus.map(item => [item.label, item.value]), [
    ['等待绑定', '7'],
    ['正常', '88'],
    ['已冻结', '3'],
    ['已归档', '9'],
    ['待确认解绑', '2'],
    ['双方已解绑', '11'],
  ])
  assert.deepEqual(view.todoStats.map(item => [item.label, item.value]), [
    ['待审核项数', '5'],
    ['最近 7 天被驳回审核', '4'],
    ['最近 7 天下架', '6'],
  ])
  assert.deepEqual(view.userStats.map(item => [item.label, item.value]), [
    ['用户总数', '1,000'],
    ['活跃用户', '66'],
    ['平台管理员', '2'],
    ['已销毁空间', '13'],
  ])
  assert.equal(view.pendingBadge, '5 项待处理')
  assert.equal(view.generatedAt, '2026-12-20 12:00:00')
  // 待审核项数为 0 时不显示徽标。
  assert.equal(MODEL.buildSummaryView(summaryFixture({ pendingReviewItemCount: 0 })).pendingBadge, '')
})

test('buildSummaryView：缺失 / null / 非有限数字统一显示 —，不出现 NaN / Infinity / undefined', () => {
  const view = MODEL.buildSummaryView({
    pendingSpaceReviewCount: null,
    pendingContentReviewCount: undefined,
    totalSpaceCount: Number.NaN,
    publicSpaceCount: Infinity,
    waitingSpaceCount: 'abc',
    destroyedSpaceCount: null,
    generatedAt: '',
  })
  view.cards.forEach(card => assert.equal(card.value, '—'))
  view.spaceStatus.forEach(item => assert.equal(item.value, '—'))
  view.todoStats.forEach(item => assert.equal(item.value, '—'))
  assert.equal(view.userStats.find(item => item.key === 'destroyedSpaceCount').value, '—')
  assert.equal(view.generatedAt, '—')
  assert.equal(MODEL.buildSummaryView(null).cards[0].value, '—')
  assert.equal(MODEL.buildSummaryView(undefined).generatedAt, '—')
  const dump = JSON.stringify(view)
  assert.doesNotMatch(dump, /NaN|Infinity|undefined/)
})

test('buildActivityView：核心指标 / 上一区间 / 环比与 null 环比显示 —', () => {
  const view = MODEL.buildActivityView(activityFixture())
  assert.equal(view.activityRangeText, '2026-12-14 至 2026-12-20（共 7 天）')
  assert.equal(view.activityPreviousRange, '2026-12-07 至 2026-12-13')
  assert.equal(view.previousTotalPvText, '160')
  assert.equal(view.previousTotalUvText, '40')
  assert.equal(view.pvChangeRateText, '+25%')
  assert.equal(view.uvChangeRateText, '+25%')
  assert.equal(view.pvChangeRateTone, 'up')

  const byKey = Object.fromEntries(view.metricCards.map(card => [card.key, card]))
  assert.deepEqual(Object.keys(byKey).sort(), ['averagePv', 'averageUv', 'totalPv', 'totalUv'])
  assert.equal(byKey.totalPv.value, '200')
  assert.equal(byKey.totalPv.unit, '次')
  assert.equal(byKey.totalPv.rateText, '+25%')
  assert.equal(byKey.totalPv.comparison.text, '比上一时段增加 25%')
  assert.equal(byKey.totalPv.comparison.detail, '上一时段 160 次')
  assert.equal(byKey.totalPv.comparison.tone, 'up')
  assert.equal(byKey.totalUv.value, '50')
  assert.equal(byKey.totalUv.unit, '人')
  assert.equal(byKey.totalUv.tag, '所选时间去重')
  assert.equal(byKey.averagePv.value, '28.6')
  assert.equal(byKey.averagePv.unit, '次/天')
  assert.equal(byKey.averagePv.comparison, null)
  assert.equal(byKey.averagePv.hint, '所选时间浏览次数 ÷ 7 天。')
  assert.equal(byKey.averageUv.value, '7.1')
  assert.equal(byKey.averageUv.unit, '人/天')
  assert.equal(byKey.averageUv.hint, '所选时间访客人数 ÷ 7 天。')

  // 环比为 null：与 Web activityCopy.describeComparison 同口径——
  // 上一时段明确为 0 → “上一时段暂无访问”；上一时段缺失 → “暂无对比数据”；两者都不附 detail。
  const nullRates = MODEL.buildActivityView(activityFixture({
    pvChangeRate: null,
    uvChangeRate: null,
    previousTotalPv: 0,
    previousTotalUv: null,
  }))
  const nullByKey = Object.fromEntries(nullRates.metricCards.map(card => [card.key, card]))
  assert.equal(nullByKey.totalPv.rateText, '—')
  assert.equal(nullByKey.totalPv.comparison.direction, 'none')
  assert.equal(nullByKey.totalPv.comparison.detail, '')
  assert.equal(nullByKey.totalPv.comparison.text, '上一时段暂无访问')
  assert.equal(nullByKey.totalUv.rateText, '—')
  assert.equal(nullByKey.totalUv.comparison.detail, '')
  assert.equal(nullByKey.totalUv.comparison.text, '暂无对比数据')
  assert.equal(nullRates.previousTotalPvText, '0')
  assert.equal(nullRates.previousTotalUvText, '—')

  // 完全缺失的响应：全部 —，无 NaN / Infinity。
  const empty = MODEL.buildActivityView(null)
  empty.metricCards.forEach((card) => {
    assert.equal(card.value, '—')
    assert.equal(card.rateText, '—')
  })
  assert.equal(empty.maxRangeDays, 90)
  assert.equal(empty.dailyEmpty, true)
  assert.equal(empty.channelsUnavailable, true)
  assert.equal(empty.activityEmpty, true)
  assert.doesNotMatch(JSON.stringify(empty), /NaN|Infinity|undefined/)
})

test('buildActivityView：渠道顺序固定在网页端→微信小程序，展示 Web 同源字段与环比', () => {
  const view = MODEL.buildActivityView(activityFixture())
  assert.equal(view.channelsUnavailable, false)
  assert.deepEqual(view.channels.map(item => item.clientType), ['web', 'miniprogram'])
  assert.deepEqual(view.channels.map(item => item.clientTypeText), ['网页端', '微信小程序'])

  const web = view.channels[0]
  assert.equal(web.totalPvText, '120')
  assert.equal(web.totalUvText, '30')
  assert.equal(web.averagePvText, '17.1')
  assert.equal(web.averageUvText, '4.3')
  assert.equal(web.pvShareText, '60%')
  assert.equal(web.uvShareText, '50%')
  assert.equal(web.pvChangeText, '+20%')
  assert.equal(web.uvChangeText, '-25%')
  assert.equal(web.pvChangeTone, 'up')
  assert.equal(web.uvChangeTone, 'down')
  assert.equal(web.pvComparison.text, '比上一时段增加 20%')
  assert.equal(web.uvComparison.text, '比上一时段减少 25%')
  assert.equal(web.uvComparison.detail, '上一时段 40 人')
  assert.equal(web.emptyText, '')

  const mini = view.channels[1]
  assert.equal(mini.totalPvText, '80')
  assert.equal(mini.totalUvText, '20')
  assert.equal(mini.pvChangeText, '+33.3%')
  assert.equal(mini.uvChangeText, '—')
  assert.equal(mini.uvComparison.direction, 'none')
  // 上一时段有访问（40 人）但变化率为 null：属“对比数据缺失”，不附 detail（与 Web 一致）。
  assert.equal(mini.uvComparison.text, '暂无对比数据')
  assert.equal(mini.uvComparison.detail, '')

  // 空数组：channelsUnavailable；未知来源回退标签；缺 clientTypeText 用兜底文案。
  assert.equal(MODEL.buildActivityView(activityFixture({ channels: [] })).channelsUnavailable, true)
  assert.equal(MODEL.buildActivityView({ channels: null }).channelsUnavailable, true)
  const fallback = MODEL.buildActivityView({
    channels: [
      { clientType: 'miniprogram', totalPv: 0, totalUv: 0 },
      { clientType: 'web', totalPv: null, totalUv: null },
      { clientType: 'pad', clientTypeText: '', totalPv: 5 },
    ],
  })
  assert.deepEqual(fallback.channels.map(item => item.clientType), ['web', 'miniprogram', 'pad'])
  assert.equal(fallback.channels[1].clientTypeText, '微信小程序')
  assert.equal(fallback.channels[0].clientTypeText, '网页端')
  assert.equal(fallback.channels[0].totalPvText, '—')
  assert.equal(fallback.channels[1].emptyText, '该渠道暂无访问')
  assert.equal(fallback.channels[2].clientTypeText, 'pad')
})

test('buildActivityView：每日明细逐日保留 7 字段、日期较新在前，空数组给空态，全 0 视为空', () => {
  const view = MODEL.buildActivityView(activityFixture())
  assert.equal(view.dailyEmpty, false)
  const displayFields = ['date', 'weekday', 'pvText', 'uvText', 'webPvText', 'webUvText', 'miniprogramPvText', 'miniprogramUvText']
  assert.deepEqual(view.dailyRows.map(row => Object.fromEntries(displayFields.map(key => [key, row[key]]))), [
    { date: '2026-12-20', weekday: '周日', pvText: '10', uvText: '4', webPvText: '6', webUvText: '3', miniprogramPvText: '4', miniprogramUvText: '2' },
    { date: '2026-12-19', weekday: '周六', pvText: '20', uvText: '8', webPvText: '16', webUvText: '6', miniprogramPvText: '4', miniprogramUvText: '2' },
  ])
  // 柱状图宽度由已有数值按比例派生，峰值归一为 100%，不是新数据。
  assert.equal(view.dailyPvMax, 20)
  assert.equal(view.dailyUvMax, 8)
  assert.equal(view.dailyRows[0].webBarWidth, 30)
  assert.equal(view.dailyRows[1].webBarWidth, 80)
  assert.equal(view.dailyRows[1].miniprogramBarWidth, 20)
  assert.equal(view.dailyRows[1].webUvBarWidth, 75)
  // 空 daily：空态；缺失值显示 —。
  const emptyDaily = MODEL.buildActivityView(activityFixture({ daily: [] }))
  assert.equal(emptyDaily.dailyEmpty, true)
  assert.equal(emptyDaily.activityEmpty, true)
  const missing = MODEL.buildActivityView(activityFixture({ daily: [{ date: '2026-12-20' }] }))
  assert.equal(missing.dailyRows[0].pvText, '—')
  assert.equal(missing.dailyRows[0].uvText, '—')
  assert.equal(missing.dailyRows[0].webPvText, '—')
  assert.equal(missing.dailyRows[0].miniprogramUvText, '—')
  assert.equal(missing.activityEmpty, true, 'daily 全 0 视为空')
  // totalPv=0 也是空。
  assert.equal(MODEL.buildActivityView(activityFixture({ totalPv: 0 })).activityEmpty, true)
  assert.equal(MODEL.buildActivityView(activityFixture({ totalPv: 0 })).activityEmptyText, '所选时间暂无访问数据')
})

test('buildActivityView：口径说明 timezone / coverage / channelNote / historyNote 与保留天数', () => {
  const view = MODEL.buildActivityView(activityFixture())
  const notes = Object.fromEntries(view.noteItems.map(item => [item.key, item.text]))
  assert.equal(notes.timezone, '北京时间')
  assert.equal(notes.coverage, '网页端与微信小程序的用户内容页面')
  assert.equal(notes.channelNote, '来源字段上线前的历史记录归入网页端')
  assert.equal(notes.historyNote, '更早的数据可能缺少来源信息')
  assert.equal(notes.retention, '180 天')
  assert.equal(notes.maxRange, '60 天')
  // 非北京时区原样展示；缺失的选项不展示。
  const other = MODEL.buildActivityView({ timezone: 'UTC', maxRangeDays: 30, retentionDays: 90 })
  assert.equal(other.noteItems.find(item => item.key === 'timezone').text, 'UTC')
  assert.equal(other.noteItems.find(item => item.key === 'maxRange').text, '30 天')
  assert.equal(other.noteItems.some(item => item.key === 'coverage'), false)
})

test('describeDashboardError / formatAdminChangeRate：保留业务错误原文并统一 401 / 403 / 网络错误', async () => {
  assert.equal(MODEL.describeDashboardError(null, '加载失败'), '加载失败')
  assert.equal(MODEL.describeDashboardError(new Error('看板服务异常')), '看板服务异常')
  assert.equal(MODEL.describeDashboardError({ statusCode: 401 }), '登录已失效，请重新登录')
  assert.equal(MODEL.describeDashboardError({ statusCode: 403 }), '没有权限执行该操作')
  assert.equal(MODEL.describeDashboardError({ isNetworkError: true, message: 'request:fail' }), '网络异常，请检查网络后重试')
  assert.equal(FORMAT.formatAdminChangeRate(null), '—')
  assert.equal(FORMAT.formatAdminChangeRate(undefined), '—')
  assert.equal(FORMAT.formatAdminChangeRate(Number.NaN), '—')
  assert.equal(FORMAT.formatAdminChangeRate(Infinity), '—')
  assert.equal(FORMAT.formatAdminChangeRate(0), '持平')
  assert.equal(FORMAT.formatAdminChangeRate(12.5), '+12.5%')
  assert.equal(FORMAT.formatAdminChangeRate(-3), '-3%')
})

/* ============================ 页面结构与只读边界 ============================ */

test('页面结构：自定义导航、无底部导航、加载/错误/重试/空态/刷新齐备、wx:for 与条件不同元素、事件处理器均有定义', () => {
  const wxml = readFileSync(WXML_FILE, 'utf8')
  const json = JSON.parse(readFileSync(JSON_FILE, 'utf8'))
  const js = readFileSync(PAGE_FILE, 'utf8')
  const less = readFileSync(LESS_FILE, 'utf8')

  assert.equal(json.disableScroll, true)
  assert.deepEqual(json.usingComponents, { 'navigation-bar': '/components/navigation-bar/navigation-bar' })
  assert.doesNotMatch(wxml, /bottom-nav/)
  assert.match(wxml, /<navigation-bar[^>]*title="数据看板"/)
  assert.match(wxml, /<navigation-bar[^>]*back="\{\{true\}\}"/)

  // 加载态 / 错误 + 重试 / 空态 / 刷新入口
  assert.ok(wxml.includes('{{copy.loading}}'))
  assert.ok(wxml.includes('正在校验管理员权限'))
  assert.ok(wxml.includes('平台概况加载失败：'))
  assert.ok(wxml.includes('访问数据加载失败'))
  assert.ok(wxml.includes('bindtap="onSummaryRetry"'))
  assert.ok(wxml.includes('bindtap="onActivityRetry"'))
  assert.ok(wxml.includes('bindtap="onRefreshActivity"'))
  assert.ok(wxml.includes('bindtap="onRefreshSummary"'))
  // 空态标题来自视图模型 activity.activityEmptyText（默认“所选时间暂无访问数据”，见上方模型用例）。
  assert.ok(wxml.includes('{{activity.activityEmptyText}}'))
  assert.ok(wxml.includes('可切换日期或稍后刷新。'))
  assert.ok(wxml.includes('所选时间没有每日数据。'))
  assert.ok(wxml.includes('更新中…'))
  assert.ok(wxml.includes('刷新失败，显示上次结果'))
  assert.ok(wxml.includes('更新：'))

  // 图形化展示：空间状态柱状图 / 访问来源占比条 / 每日浏览+访客柱状图，宽度由已有数值派生。
  assert.ok(wxml.includes('item.barWidth'))
  assert.ok(wxml.includes('item.pvBarWidth'))
  assert.ok(wxml.includes('item.uvBarWidth'))
  assert.ok(wxml.includes('item.webBarWidth'))
  assert.ok(wxml.includes('item.webUvBarWidth'))
  assert.ok(wxml.includes('dailyPvMax'))
  assert.ok(wxml.includes('dailyUvMax'))

  // 日期筛选：近 7 天 / 近 30 天 / 自定义 + 原生日期 picker
  assert.ok(wxml.includes('bindtap="onSelectPreset"'))
  assert.match(wxml, /<picker[^>]*mode="date"[^>]*bindchange="onCustomStartChange"/)
  assert.match(wxml, /<picker[^>]*mode="date"[^>]*bindchange="onCustomEndChange"/)
  assert.ok(wxml.includes('bindtap="onApplyCustomRange"'))

  // 平台概况与访问情况字段（Web 同源命名）
  ;[
    'summary.cards', 'summary.spaceStatus', 'summary.todoStats', 'summary.userStats',
    'summary.pendingBadge', 'summary.generatedAt',
    'activity.metricCards', 'activity.channels', 'activity.dailyRows',
    'activity.previousTotalPvText', 'activity.previousTotalUvText', 'activity.activityPreviousRange',
  ].forEach(text => assert.ok(wxml.includes(text), `WXML 缺少字段绑定：${text}`))

  // wx:for 与 wx:if / wx:elif / wx:else 不能在同一元素上
  const tags = wxml.match(/<[a-zA-Z][\w-]*\b[^>]*>/g) || []
  const forTags = tags.filter(tag => /wx:for\s*=/.test(tag))
  assert.ok(forTags.length >= 8, 'WXML 应包含多处列表渲染')
  forTags.forEach((tag) => {
    assert.doesNotMatch(tag, /wx:(?:if|elif|else)\s*=/, `wx:for 与 wx:if 不能同元素：${tag}`)
  })

  // 事件处理器均已在页面定义
  const handlers = new Set()
  const handlerPattern = /\b(?:bind|catch)[\w:]+="([^"]+)"/g
  let match = handlerPattern.exec(wxml)
  while (match) {
    handlers.add(match[1])
    match = handlerPattern.exec(wxml)
  }
  assert.deepEqual([...handlers].sort(), [
    'onActivityRetry',
    'onApplyCustomRange',
    'onCustomEndChange',
    'onCustomStartChange',
    'onRefreshActivity',
    'onRefreshSummary',
    'onSelectPreset',
    'onSummaryRetry',
  ])
  handlers.forEach((name) => {
    assert.equal(typeof pageOptions[name], 'function', `WXML 事件 ${name} 必须有页面方法`)
  })

  // 只读边界：不引入图表库 / 状态库，不调用写接口
  assert.doesNotMatch(js, /require\(['"](?:echarts|@antv|f2|canvas|redux|mobx|pinia|vue)/)
  assert.doesNotMatch(wxml, /<canvas/)
  assert.match(js, /guardPageReady\(PAGE_ROUTE, \{ silent: true \}\)/)
  assert.match(less, /@import "\.\.\/\.\.\/styles\/tokens\.less"/)
})

test('页面只申请 Web 同源的两个看板接口（summary / activity）', async () => {
  const apiSource = readFileSync(new URL('../miniprogram/api/admin-dashboard.ts', import.meta.url), 'utf8')
  const paths = [...apiSource.matchAll(/post<[^>]*>\('([^']+)'/g)].map(m => m[1]).sort()
  assert.deepEqual(paths, ['/admin/dashboard/activity', '/admin/dashboard/summary'])

  const page = await mountAdminPage()
  ok(takeHeld('/admin/dashboard/summary').options, summaryFixture())
  ok(takeHeld('/admin/dashboard/activity').options, activityFixture())
  await settle()

  const pathsUsed = [...new Set(adminRequests().map(record => record.path))].sort()
  assert.deepEqual(pathsUsed, ['/admin/dashboard/activity', '/admin/dashboard/summary'])
  adminRequests().forEach((record) => {
    assert.equal(record.method, 'POST')
  })
})

/* ============================ onLoad 守卫 ============================ */

test('onLoad 守卫：非管理员静默拦截回「我的」，不发任何管理员请求', async () => {
  seedStorage({ platformAdmin: false })
  routeOk('/user/profile', { ...ADMIN_PROFILE, platformAdmin: false })
  routeOk('/space/status', null)
  const page = createPage()
  page._now = () => NOW
  await page.onLoad({})
  await settle()

  assert.equal(page.data.pageReady, false)
  assert.equal(held.length, 0)
  assert.equal(adminRequests().length, 0)
  assert.deepEqual(navigations[navigations.length - 1], {
    type: 'reLaunch',
    url: '/pages/profile/profile?guide=admin',
  })
  assert.equal(toasts.length, 0, 'silent 模式不弹 toast')

  // 未放行前：所有交互都被忽略，不发请求。
  page.onSelectPreset({ currentTarget: { dataset: { preset: '30d' } } })
  page.onApplyCustomRange()
  page.onRefreshSummary()
  page.onRefreshActivity()
  page.onActivityRetry()
  page.onSummaryRetry()
  await settle()
  assert.equal(page.data.activePreset, '7d')
  assert.equal(adminRequests().length, 0)
})

test('onLoad 守卫：未登录走登录引导，不发任何请求', async () => {
  storage.set('amour_logged_out', true)
  const page = createPage()
  await page.onLoad({})
  await settle()

  assert.equal(page.data.pageReady, false)
  assert.equal(requests.length, 0)
  const last = navigations[navigations.length - 1]
  assert.equal(last.type, 'reLaunch')
  assert.equal(last.url, '/pages/login/login?redirect=%2Fpages%2Fadmin-dashboard%2Findex')
})

/* ============================ 首屏与渲染 ============================ */

test('onLoad 管理员放行：并行请求 summary 与 activity，activity 默认近 7 天且只带 startDate/endDate', async () => {
  const page = await mountAdminPage()
  await settle()

  assert.equal(page.data.pageReady, true)
  assert.equal(page.data.activePreset, '7d')
  assert.equal(page.data.today, '2026-12-20')
  assert.deepEqual(page.data.activityRange, { startDate: '2026-12-14', endDate: '2026-12-20' })
  assert.equal(page.data.customStartDate, '2026-12-14')
  assert.equal(page.data.customEndDate, '2026-12-20')
  assert.equal(page.data.summaryLoading, true)
  assert.equal(page.data.activityLoading, true)
  assert.equal(page.data.activityLoaded, false)
  assert.equal(page.data.summaryLoaded, false)
  assert.equal(page.data.activity, null)
  assert.ok(navigations.length === 0)

  const summaryReq = takeHeld('/admin/dashboard/summary')
  const activityReq = takeHeld('/admin/dashboard/activity')
  assert.deepEqual(activityReq.data, { startDate: '2026-12-14', endDate: '2026-12-20' })
  assert.deepEqual(Object.keys(activityReq.data).sort(), ['endDate', 'startDate'])
  assert.deepEqual(summaryReq.data, {})

  ok(summaryReq.options, summaryFixture())
  ok(activityReq.options, activityFixture())
  await settle()

  assert.equal(page.data.summaryLoading, false)
  assert.equal(page.data.summaryLoaded, true)
  assert.equal(page.data.summaryError, '')
  assert.equal(page.data.summary.cards[0].value, '2')
  assert.equal(page.data.summary.cards[3].note, '在恋爱广场可见')
  assert.equal(page.data.summary.generatedAt, '2026-12-20 12:00:00')
  assert.equal(page.data.summary.spaceStatus.find(item => item.key === 'unboundSpaceCount').value, '11')
  assert.equal(page.data.summary.userStats.find(item => item.key === 'destroyedSpaceCount').value, '13')

  assert.equal(page.data.activityLoading, false)
  assert.equal(page.data.activityRefreshing, false)
  assert.equal(page.data.activityLoaded, true)
  assert.equal(page.data.activityError, '')
  assert.deepEqual(page.data.loadedRange, { startDate: '2026-12-14', endDate: '2026-12-20' })
  assert.equal(page.data.activity.metricCards.find(card => card.key === 'totalPv').value, '200')
  assert.equal(page.data.activity.metricCards.find(card => card.key === 'totalPv').rateText, '+25%')
  assert.deepEqual(page.data.activity.channels.map(item => item.clientType), ['web', 'miniprogram'])
  assert.equal(page.data.activity.dailyRows.length, 2)
  assert.equal(page.data.maxRangeDays, 60)
})

/* ============================ 日期筛选 ============================ */

test('预设切换：近 30 天按北京时间计算区间并发请求；切换后立即清空旧数据并显示加载态', async () => {
  const page = await mountAdminPage()
  ok(takeHeld('/admin/dashboard/summary').options, summaryFixture())
  ok(takeHeld('/admin/dashboard/activity').options, activityFixture())
  await settle()
  assert.ok(page.data.activity)

  // 北京时间 2026-12-20 00:30（UTC 仍是 12-19）：今天仍取 12-20。
  page._now = () => new Date('2026-12-19T16:30:00Z')
  page.onSelectPreset({ currentTarget: { dataset: { preset: '30d' } } })
  assert.equal(page.data.activePreset, '30d')
  assert.equal(page.data.activity, null, '换日期立即清空旧数据')
  assert.equal(page.data.activityLoaded, false)
  assert.equal(page.data.activityLoading, true)
  assert.equal(page.data.activityRefreshing, false)

  const req = takeHeld('/admin/dashboard/activity')
  assert.deepEqual(req.data, { startDate: '2026-11-21', endDate: '2026-12-20' })
  ok(req.options, activityFixture({ startDate: '2026-11-21', endDate: '2026-12-20', days: 30, totalPv: 900 }))
  await settle()
  assert.equal(page.data.activityLoaded, true)
  assert.equal(page.data.activity.metricCards[0].value, '900')
  assert.equal(page.data.activity.activityRangeText, '2026-11-21 至 2026-12-20（共 30 天）')
})

test('自定义日期：切到 custom 不发请求；非法输入给出提示且不发请求；合法后只带 startDate/endDate', async () => {
  const page = await mountAdminPage()
  ok(takeHeld('/admin/dashboard/summary').options, summaryFixture())
  ok(takeHeld('/admin/dashboard/activity').options, activityFixture())
  await settle()
  const before = requests.length

  page.onSelectPreset({ currentTarget: { dataset: { preset: 'custom' } } })
  await settle()
  assert.equal(page.data.activePreset, 'custom')
  assert.equal(requests.length, before, '切到 custom 不直接发请求')
  assert.equal(page.data.customStartDate, '2026-12-14')
  assert.equal(page.data.customEndDate, '2026-12-20')

  // 结束早于开始：提示且不发请求。
  page.onCustomStartChange({ detail: { value: '2026-12-18' } })
  page.onCustomEndChange({ detail: { value: '2026-12-15' } })
  assert.equal(page.data.customValid, false)
  assert.equal(page.data.customHint, '结束日期不能早于开始日期')
  page.onApplyCustomRange()
  assert.equal(requests.length, before)
  assert.equal(page.data.customValid, false)

  // 结束晚于今天：拒绝。
  page.onCustomEndChange({ detail: { value: '2026-12-21' } })
  page.onCustomStartChange({ detail: { value: '2026-12-01' } })
  assert.equal(page.data.customValid, false)
  assert.equal(page.data.customHint, '结束日期不能晚于今天')
  page.onApplyCustomRange()
  assert.equal(requests.length, before)

  // 超过接口返回的 maxRangeDays（60 天）。
  page.onCustomStartChange({ detail: { value: '2026-10-01' } })
  page.onCustomEndChange({ detail: { value: '2026-12-20' } })
  assert.equal(page.data.customValid, false)
  assert.equal(page.data.customHint, '最多可查看 60 天')
  page.onApplyCustomRange()
  assert.equal(requests.length, before)

  // 合法范围：查看 → 请求参数仅 startDate/endDate。
  page.onCustomStartChange({ detail: { value: '2026-12-01' } })
  page.onCustomEndChange({ detail: { value: '2026-12-10' } })
  assert.equal(page.data.customValid, true)
  assert.equal(page.data.customHint, '')
  page.onApplyCustomRange()
  const req = takeHeld('/admin/dashboard/activity')
  assert.deepEqual(req.data, { startDate: '2026-12-01', endDate: '2026-12-10' })
  assert.deepEqual(page.data.activityRange, { startDate: '2026-12-01', endDate: '2026-12-10' })
  ok(req.options, activityFixture({ startDate: '2026-12-01', endDate: '2026-12-10', days: 10, totalPv: 300 }))
  await settle()
  assert.equal(page.data.activityLoaded, true)
  assert.equal(page.data.activity.metricCards[0].value, '300')

  // 非法 picker 值直接忽略，不改状态。
  page.onCustomStartChange({ detail: { value: '2026-02-30' } })
  page.onCustomEndChange({ detail: { value: '' } })
  assert.equal(page.data.customStartDate, '2026-12-01')
  assert.equal(page.data.customEndDate, '2026-12-10')
})

test('日期切换最多可查看天数使用接口返回的 maxRangeDays，未返回时缺省 90 天', async () => {
  const page = await mountAdminPage()
  ok(takeHeld('/admin/dashboard/summary').options, summaryFixture())
  ok(takeHeld('/admin/dashboard/activity').options, activityFixture({ maxRangeDays: null }))
  await settle()
  assert.equal(page.data.maxRangeDays, 90)

  page.onSelectPreset({ currentTarget: { dataset: { preset: 'custom' } } })
  // 90 天整合法（2026-09-22 至 2026-12-20 共 90 天）。
  page.onCustomStartChange({ detail: { value: '2026-09-22' } })
  page.onCustomEndChange({ detail: { value: '2026-12-20' } })
  assert.equal(page.data.customValid, true)
  page.onCustomStartChange({ detail: { value: '2026-09-21' } })
  assert.equal(page.data.customValid, false)
  assert.equal(page.data.customHint, '最多可查看 90 天')
})

/* ============================ 加载 / 空 / 错误 / 重试 ============================ */

test('平台概况失败：显示错误与重试，不清空访问情况；重试成功后恢复', async () => {
  const page = await mountAdminPage()
  bizError(takeHeld('/admin/dashboard/summary').options, '概况服务异常')
  ok(takeHeld('/admin/dashboard/activity').options, activityFixture())
  await settle()

  assert.equal(page.data.summaryLoading, false)
  assert.equal(page.data.summaryLoaded, false)
  assert.equal(page.data.summaryError, '概况服务异常')
  assert.equal(page.data.summary.generatedAt, '—')
  // 访问区不受影响。
  assert.equal(page.data.activityLoaded, true)
  assert.equal(page.data.activityError, '')
  assert.equal(page.data.activity.metricCards[0].value, '200')

  // 重试：重新发 summary，不重复发 activity。
  const activityCount = adminRequests().filter(r => r.path === '/admin/dashboard/activity').length
  page.onSummaryRetry()
  assert.equal(page.data.summaryLoading, true)
  assert.equal(page.data.summaryError, '')
  const retry = takeHeld('/admin/dashboard/summary')
  ok(retry.options, summaryFixture({ pendingSpaceReviewCount: 9 }))
  await settle()
  assert.equal(page.data.summaryLoaded, true)
  assert.equal(page.data.summaryError, '')
  assert.equal(page.data.summary.cards[0].value, '9')
  assert.equal(adminRequests().filter(r => r.path === '/admin/dashboard/activity').length, activityCount)
})

test('访问情况失败：显示错误与重试，不清空平台概况；重试从错误态恢复', async () => {
  const page = await mountAdminPage()
  ok(takeHeld('/admin/dashboard/summary').options, summaryFixture())
  networkFail(takeHeld('/admin/dashboard/activity').options)
  await settle()

  assert.equal(page.data.summaryLoaded, true)
  assert.equal(page.data.summary.cards[0].value, '2')
  assert.equal(page.data.activityLoaded, false)
  assert.equal(page.data.activity, null)
  assert.equal(page.data.activityLoading, false)
  assert.equal(page.data.activityError, '网络异常，请检查网络后重试')
  // 重试
  page.onActivityRetry()
  const retry = takeHeld('/admin/dashboard/activity')
  assert.deepEqual(retry.data, { startDate: '2026-12-14', endDate: '2026-12-20' })
  ok(retry.options, activityFixture())
  await settle()
  assert.equal(page.data.activityLoaded, true)
  assert.equal(page.data.activityError, '')
  assert.equal(page.data.activity.metricCards[0].value, '200')
})

test('同日期刷新：保留上次成功数据并标注更新中；刷新失败保留数据并给出错误与重试', async () => {
  const page = await mountAdminPage()
  ok(takeHeld('/admin/dashboard/summary').options, summaryFixture())
  ok(takeHeld('/admin/dashboard/activity').options, activityFixture())
  await settle()

  page.onRefreshActivity()
  assert.equal(page.data.activityLoading, true)
  assert.equal(page.data.activityRefreshing, true)
  assert.ok(page.data.activity, '同日期刷新保留旧数据')
  assert.equal(page.data.activityLoaded, true)
  const refresh = takeHeld('/admin/dashboard/activity')
  assert.deepEqual(refresh.data, { startDate: '2026-12-14', endDate: '2026-12-20' })

  // 刷新中重复触发被忽略。
  const countDuring = adminRequests().length
  page.onRefreshActivity()
  page.onActivityRetry()
  page.onApplyCustomRange()
  assert.equal(adminRequests().length, countDuring)

  bizError(refresh.options, '刷新超时')
  await settle()
  assert.equal(page.data.activityLoading, false)
  assert.equal(page.data.activityRefreshing, false)
  assert.equal(page.data.activityError, '刷新超时')
  assert.equal(page.data.activityLoaded, true)
  assert.ok(page.data.activity, '刷新失败继续展示上次成功结果')
  assert.equal(page.data.activity.metricCards[0].value, '200')

  // 再次重试（同日期）成功清除错误。
  page.onRefreshActivity()
  ok(takeHeld('/admin/dashboard/activity').options, activityFixture({ totalPv: 260 }))
  await settle()
  assert.equal(page.data.activityError, '')
  assert.equal(page.data.activity.metricCards[0].value, '260')
})

test('空数据：channels 为空 / daily 为空 / totalPv=0 给出明确空态，核心指标仍显示 — 而不是 NaN', async () => {
  const page = await mountAdminPage()
  ok(takeHeld('/admin/dashboard/summary').options, summaryFixture())
  ok(takeHeld('/admin/dashboard/activity').options, activityFixture({
    totalPv: 0,
    totalUv: 0,
    averagePv: null,
    averageUv: null,
    pvChangeRate: null,
    uvChangeRate: null,
    channels: [],
    daily: [],
  }))
  await settle()

  const activity = page.data.activity
  assert.equal(page.data.activityLoaded, true)
  assert.equal(activity.channelsUnavailable, true)
  assert.equal(activity.dailyEmpty, true)
  assert.equal(activity.activityEmpty, true)
  assert.equal(activity.activityEmptyText, '所选时间暂无访问数据')
  assert.equal(activity.dailyRows.length, 0)
  assert.equal(activity.channels.length, 0)
  activity.metricCards.forEach((card) => {
    assert.equal(card.rateText, '—')
  })
  assert.equal(activity.metricCards.find(card => card.key === 'averagePv').value, '—')
  assert.equal(activity.metricCards.find(card => card.key === 'totalUv').value, '0')
  assert.doesNotMatch(JSON.stringify(page.data), /NaN|Infinity|undefined/)
})

/* ============================ 并发与竞态 ============================ */

test('切换日期竞态：先发后到的旧响应被丢弃，不覆盖新日期结果', async () => {
  const page = await mountAdminPage()
  ok(takeHeld('/admin/dashboard/summary').options, summaryFixture())
  ok(takeHeld('/admin/dashboard/activity').options, activityFixture())
  await settle()

  page.onSelectPreset({ currentTarget: { dataset: { preset: '30d' } } })
  const first = takeHeld('/admin/dashboard/activity')
  assert.deepEqual(first.data, { startDate: '2026-11-21', endDate: '2026-12-20' })

  // 旧日期仍在加载：切到自定义只切换模式；请求进行中的“查看”与刷新都不重复触发。
  page.onSelectPreset({ currentTarget: { dataset: { preset: 'custom' } } })
  page.onCustomStartChange({ detail: { value: '2026-12-01' } })
  page.onCustomEndChange({ detail: { value: '2026-12-05' } })
  page.onApplyCustomRange()
  page.onRefreshActivity()
  assert.equal(adminRequests().filter(r => r.path === '/admin/dashboard/activity').length, 2)
  assert.equal(page.data.activePreset, 'custom')

  // 换回近 7 天：新日期请求才开始（旧请求随后返回时必须被丢弃）。
  page.onSelectPreset({ currentTarget: { dataset: { preset: '7d' } } })
  const second = takeHeld('/admin/dashboard/activity')
  assert.deepEqual(second.data, { startDate: '2026-12-14', endDate: '2026-12-20' })

  // 新日期先返回。
  ok(second.options, activityFixture({ totalPv: 555 }))
  await settle()
  assert.equal(page.data.activity.metricCards[0].value, '555')
  assert.deepEqual(page.data.loadedRange, { startDate: '2026-12-14', endDate: '2026-12-20' })

  // 旧日期后返回：必须被丢弃（成功或失败都不改状态）。
  ok(first.options, activityFixture({ days: 30, totalPv: 111 }))
  await settle()
  assert.equal(page.data.activity.metricCards[0].value, '555')
  assert.equal(page.data.activityError, '')
  assert.equal(page.data.activityLoading, false)
  assert.deepEqual(page.data.loadedRange, { startDate: '2026-12-14', endDate: '2026-12-20' })
  assert.equal(page.data.activityRange.startDate, '2026-12-14')
  assert.equal(page.data.activePreset, '7d')
  assert.equal(page.data.activity.activityRangeText, '2026-12-14 至 2026-12-20（共 7 天）')
})

test('切换日期竞态：旧请求后到且失败时不会把新日期的成功结果改成错误态', async () => {
  const page = await mountAdminPage()
  ok(takeHeld('/admin/dashboard/summary').options, summaryFixture())
  ok(takeHeld('/admin/dashboard/activity').options, activityFixture())
  await settle()

  page.onSelectPreset({ currentTarget: { dataset: { preset: '30d' } } })
  const slow = takeHeld('/admin/dashboard/activity')
  page.onSelectPreset({ currentTarget: { dataset: { preset: '7d' } } })
  const fast = takeHeld('/admin/dashboard/activity')
  ok(fast.options, activityFixture({ totalPv: 777 }))
  await settle()
  assert.equal(page.data.activityLoaded, true)
  assert.equal(page.data.activity.metricCards[0].value, '777')

  bizError(slow.options, '旧请求失败')
  await settle()
  assert.equal(page.data.activityError, '')
  assert.equal(page.data.activityLoaded, true)
  assert.equal(page.data.activity.metricCards[0].value, '777')
})

test('请求进行中禁止重复触发：概况与访问各自防重，互不阻塞', async () => {
  const page = await mountAdminPage()
  // 首屏两个请求都挂起中：刷新/重试/再次点击当前预设都不产生新请求。
  page.onRefreshSummary()
  page.onSummaryRetry()
  page.onRefreshActivity()
  page.onActivityRetry()
  page.onSelectPreset({ currentTarget: { dataset: { preset: '7d' } } })
  assert.equal(adminRequests().filter(r => r.path === '/admin/dashboard/summary').length, 1)
  assert.equal(adminRequests().filter(r => r.path === '/admin/dashboard/activity').length, 1)
  assert.equal(page.data.activePreset, '7d')
  assert.equal(page.data.activityLoading, true)
  assert.equal(page.data.activity, null)

  // 概况先完成并释放：概况可再次刷新，不重复发访问首屏请求。
  ok(takeHeld('/admin/dashboard/summary').options, summaryFixture())
  await settle()
  assert.equal(page.data.summaryLoading, false)
  page.onRefreshSummary()
  assert.equal(adminRequests().filter(r => r.path === '/admin/dashboard/summary').length, 2)
  const secondSummary = takeHeld('/admin/dashboard/summary')
  ok(secondSummary.options, summaryFixture({ totalUserCount: 2000 }))
  await settle()
  assert.equal(page.data.summary.userStats.find(item => item.key === 'totalUserCount').value, '2,000')
  assert.equal(adminRequests().filter(r => r.path === '/admin/dashboard/activity').length, 1)
  assert.equal(page.data.activityLoading, true)

  // 访问首屏完成后，切换预设才发新请求。
  ok(takeHeld('/admin/dashboard/activity').options, activityFixture())
  await settle()
  page.onSelectPreset({ currentTarget: { dataset: { preset: '30d' } } })
  assert.equal(adminRequests().filter(r => r.path === '/admin/dashboard/activity').length, 2)
  // 新日期加载中：刷新/重试/再次点击当前预设均不重复触发。
  page.onRefreshActivity()
  page.onActivityRetry()
  page.onSelectPreset({ currentTarget: { dataset: { preset: '30d' } } })
  assert.equal(adminRequests().filter(r => r.path === '/admin/dashboard/activity').length, 2)
  ok(takeHeld('/admin/dashboard/activity').options, activityFixture({ days: 30 }))
  await settle()
  assert.equal(page.data.activityLoading, false)
})

test('重复点击当前预设按同日期刷新处理；刷新中忽略重复点击', async () => {
  const page = await mountAdminPage()
  ok(takeHeld('/admin/dashboard/summary').options, summaryFixture())
  ok(takeHeld('/admin/dashboard/activity').options, activityFixture())
  await settle()

  page.onSelectPreset({ currentTarget: { dataset: { preset: '7d' } } })
  assert.equal(page.data.activityRefreshing, true)
  assert.ok(page.data.activity, '同日期刷新保留上次结果')
  const req = takeHeld('/admin/dashboard/activity')
  page.onSelectPreset({ currentTarget: { dataset: { preset: '7d' } } })
  assert.equal(adminRequests().filter(r => r.path === '/admin/dashboard/activity').length, 2, '刷新中不再发请求')
  ok(req.options, activityFixture({ totalPv: 321 }))
  await settle()
  assert.equal(page.data.activity.metricCards[0].value, '321')
})
