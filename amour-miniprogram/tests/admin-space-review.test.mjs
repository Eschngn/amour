import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { createRequire } from 'node:module'

/**
 * 管理员「空间审核」页面测试（真实页面脚本 + 真实 t2 基础层）。
 *
 * 用最小的小程序运行时桩（wx / Page / 全局存储）加载真实页面定义与真实基础层：
 * guardPageReady / session-state / auth / request / admin-space-review API。
 * 覆盖：
 * - 页面结构：自定义 navigation-bar、无 bottom-nav、wx:for 与 wx:if 不同节点、
 *   WXML 事件处理器均有定义、四件套齐备；
 * - 纯函数模型：列表 payload（非空字段、数字转换、空白省略、时间格式）、筛选校验、
 *   驳回 / 备注原因校验（去空白、必填、≤500）、展示映射（空值 —、徽标、差异 / 图片 / 历史）；
 * - onLoad 守卫：非管理员 / 未登录被拦截且不发任何请求；
 * - 列表：首屏 current=1,size=20、筛选条件回填与全部字段、空态、错误 + 重试、刷新保持当前页、
 *   上一页 / 下一页 / 加载更多、查询 / 重置回第 1 页、过期响应 / 过期错误丢弃、当前页被筛掉回退；
 * - 详情：请求 detail {submissionId}、核心字段 / 审核项 / 差异 / 图片 / 已发布 / 历史展示、
 *   加载 / 空 / 错误 + 重试、切换竞态、关闭回列表保持条件与页码；
 * - 审核动作：整提交通过 / 驳回、项级通过 / 驳回的接口路径与请求体（submissionId / reason /
 *   itemType / itemId 字段名严格一致）、原因必填 / 去空白 / ≤500 校验（不通过不发请求）、
 *   提交中按钮禁用与重复提交忽略、成功后 toast + 刷新详情与列表（保持筛选与页码）、
 *   失败展示后端 message 且保留输入可重试、20091 / 20079 等错误码文案、非 PENDING 不再提交；
 * - 边界：只调用 t2 已封装的 Web 同源接口（无 unpublish 等额外接口）。
 */

/* ================================ 运行时桩 ================================ */

const storage = new Map()
const requests = []
const held = []
const routes = new Map()
let routeHandler = null
const navigations = []
const toasts = []
const previews = []
let pageOptions = null
/** 模拟真实页面栈：默认停留在「我的」→ 空间审核；可临时替换以覆盖栈底直达场景。 */
let currentPages = [
  { route: 'pages/profile/profile' },
  { route: 'pages/admin-space-review/index' },
]

const PAGE_ROUTE = 'pages/admin-space-review/index'
const LIST_PATH = '/admin/space-review/list'
const DETAIL_PATH = '/admin/space-review/detail'
const APPROVE_PATH = '/admin/space-review/approve'
const REJECT_PATH = '/admin/space-review/reject'
const ITEM_APPROVE_PATH = '/admin/space-review/item/approve'
const ITEM_REJECT_PATH = '/admin/space-review/item/reject'

function installWx() {
  globalThis.wx = {
    getAccountInfoSync: () => ({ miniProgram: { envVersion: 'release' } }),
    getStorageSync: key => (storage.has(key) ? storage.get(key) : ''),
    setStorageSync: (key, value) => storage.set(key, value),
    removeStorageSync: key => storage.delete(key),
    request(options) {
      const path = String(options.url).replace(/^https?:\/\/[^/]+/, '').replace(/^\/api/, '')
      const record = { path, data: options.data, header: options.header, options }
      requests.push(record)
      if (routeHandler) {
        const handled = routeHandler(record)
        if (handled) return
      }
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
    hideToast() {},
    showLoading() {},
    hideLoading() {},
    showModal(options) {
      if (options && options.success) options.success({ confirm: true, cancel: false })
    },
    previewImage(options) {
      previews.push(options)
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
    redirectTo(options) {
      navigations.push({ type: 'redirectTo', url: options.url })
      if (options.success) options.success()
    },
    switchTab(options) {
      navigations.push({ type: 'switchTab', url: options.url })
    },
    navigateBack(options) {
      navigations.push({ type: 'navigateBack', delta: options && options.delta, url: '' })
      if (options && options.success) options.success()
    },
    login(options) {
      if (options && options.success) options.success({ code: 'mock-wechat-code' })
    },
    setClipboardData() {},
  }
  globalThis.getApp = () => ({ globalData: {} })
  globalThis.getCurrentPages = () => currentPages
}

installWx()
globalThis.Page = options => {
  pageOptions = options
}

// 真实页面定义：其依赖（守卫 / 请求层 / API 封装）全部被加载。
await import('../miniprogram/pages/admin-space-review/index.js')
const require = createRequire(import.meta.url)
const model = require('../miniprogram/pages/admin-space-review/admin-space-review-model.js')
const auth = await import('../miniprogram/utils/auth.js')
const sessionState = await import('../miniprogram/utils/session-state.js')

const PAGE_FILE = new URL('../miniprogram/pages/admin-space-review/index.js', import.meta.url)
const WXML_FILE = new URL('../miniprogram/pages/admin-space-review/index.wxml', import.meta.url)
const LESS_FILE = new URL('../miniprogram/pages/admin-space-review/index.less', import.meta.url)
const JSON_FILE = new URL('../miniprogram/pages/admin-space-review/index.json', import.meta.url)
const MODEL_FILE = new URL('../miniprogram/pages/admin-space-review/admin-space-review-model.js', import.meta.url)

const ADMIN_PROFILE = {
  username: 'admin',
  displayName: '平台管理员',
  avatar: '',
  email: '',
  passwordSet: true,
  permissions: [],
  platformAdmin: true,
}

const flush = () => new Promise(resolve => setTimeout(resolve, 0))
async function settle() {
  await flush()
  await flush()
  await flush()
}

function ok(options, data) {
  options.success({ statusCode: 200, data: { success: true, data } })
}

function bizError(options, message = '服务异常', statusCode = 500, errorCode) {
  options.success({
    statusCode,
    data: { success: false, message, errorCode: errorCode === undefined ? String(statusCode) : String(errorCode) },
  })
}

function networkFail(options, errMsg = 'request:fail timeout') {
  options.fail({ errMsg })
}

function takeHeld(path) {
  const record = held.find(item => item.path === path && !item.taken)
  assert.ok(record, `期望存在挂起请求：${path}（现有：${held.map(item => item.path).join(',')}）`)
  record.taken = true
  return record
}

function heldCount(path) {
  return held.filter(record => record.path === path && !record.taken).length
}

function adminRequests() {
  return requests.filter(record => record.path.startsWith('/admin/'))
}

function requestPaths() {
  return requests.map(record => record.path)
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

async function mountAdminPage() {
  seedStorage()
  routeOk('/user/profile', ADMIN_PROFILE)
  routeOk('/space/status', null)
  const page = createPage()
  await page.onLoad({})
  return page
}

async function mountWithFirstPage(records, total) {
  const page = await mountAdminPage()
  const first = takeHeld(LIST_PATH)
  ok(first.options, { current: 1, size: 20, total: total === undefined ? records.length : total, records })
  await settle()
  return page
}

/* ================================ 测试夹具 ================================ */

function reviewRow(overrides = {}) {
  return {
    submissionId: 5001,
    spaceId: 88,
    spaceCode: 'SP-0088',
    spaceName: '晚风与橘子',
    memberSummary: '小晚 · 橘子',
    memberNames: ['小晚', '橘子'],
    spaceStatus: 1,
    spaceStatusText: '正常',
    spaceVisibility: 1,
    spaceVisibilityText: '公开',
    reviewType: 'CONTENT_UPDATE',
    reviewTypeText: '公开内容修改',
    itemCount: 5,
    contentItemCount: 3,
    pendingItemCount: 2,
    approvedItemCount: 2,
    rejectedItemCount: 1,
    withdrawnItemCount: 0,
    itemRejectReason: '照片太模糊，请更换',
    submittedByAmourId: 'A-1024',
    submittedByName: '小晚',
    submittedAt: '2026-03-01 10:00:00',
    status: 'PENDING',
    statusText: '待审核',
    handledAt: '',
    rejectReason: '',
    updateTime: '2026-03-01 10:00:00',
    ...overrides,
  }
}

function reviewItem(overrides = {}) {
  return {
    itemType: 'STORY',
    itemTypeText: '故事',
    itemId: 301,
    action: 'UPDATE',
    actionText: '修改',
    itemStatus: 'PENDING',
    itemStatusText: '待审核',
    rejectReason: '',
    handledBy: '',
    handledAt: '',
    baseRevision: 2,
    currentRevision: 2,
    title: '海边的日落',
    hasPublishedBaseline: true,
    diffState: 'CHANGED',
    diffSummary: '修改了标题、正文',
    changedFields: [
      { label: '标题', before: '海边日落', after: '海边的日落' },
      { label: '正文', before: '那天风很大', after: '那天风很大，日落很慢' },
    ],
    beforeImages: ['https://cdn.example.com/before-1.jpg'],
    afterImages: ['/uploads/after-1.jpg', 'https://cdn.example.com/after-2.jpg'],
    beforeSummary: { title: '海边日落', subtitle: '2025-08-01', coverImage: '' },
    afterSummary: { title: '海边的日落', subtitle: '2025-08-02', coverImage: '' },
    ...overrides,
  }
}

function reviewDetail(overrides = {}) {
  return {
    submissionId: 5001,
    spaceId: 88,
    status: 'PENDING',
    statusText: '待审核',
    reviewType: 'CONTENT_UPDATE',
    reviewTypeText: '公开内容修改',
    baseRevision: 2,
    changeSummary: '更新 1 篇故事、新增 1 张照片',
    submittedByAmourId: 'A-1024',
    submittedByName: '小晚',
    submittedAt: '2026-03-01 10:00:00',
    handledByAmourId: '',
    handledByName: '',
    handledAt: '',
    rejectReason: '',
    space: {
      spaceId: 88,
      spaceCode: 'SP-0088',
      spaceName: '晚风与橘子',
      description: '记录我们的第 1000 天',
      coverImage: '',
      status: 1,
      statusText: '正常',
      visibility: 1,
      visibilityText: '公开',
      loveStartTime: '2022-05-20',
      publicAt: '2026-01-01 00:00:00',
      members: [
        { amourId: 'A-1024', displayName: '小晚', avatar: '', roleText: '创建者' },
        { amourId: 'A-2048', displayName: '橘子', avatar: '', roleText: '成员' },
      ],
    },
    publishedItems: [
      { itemType: 'STORY', itemTypeText: '故事', itemId: 301, currentRevision: 2, baseRevision: 2, title: '海边日落', afterSummary: { title: '海边日落', subtitle: '2025-08-01', coverImage: '' } },
      { itemType: 'PHOTO', itemTypeText: '照片', itemId: 401, currentRevision: 1, baseRevision: 1, title: '合照', afterSummary: { title: '合照', subtitle: '', coverImage: '' } },
    ],
    reviewItems: [
      reviewItem(),
      reviewItem({
        itemType: 'PHOTO',
        itemTypeText: '照片',
        itemId: 402,
        action: 'CREATE',
        actionText: '新增',
        title: '夕阳合照',
        diffState: 'NO_BASELINE',
        diffSummary: '',
        changedFields: [],
        baseRevision: 0,
        currentRevision: 1,
        beforeImages: [],
        afterImages: ['https://cdn.example.com/new-photo.jpg'],
        beforeSummary: null,
        afterSummary: { title: '夕阳合照', subtitle: '2026-03-01', coverImage: '' },
      }),
      reviewItem({
        itemType: 'ANNIVERSARY',
        itemTypeText: '纪念日',
        itemId: 502,
        action: 'UPDATE',
        actionText: '修改',
        itemStatus: 'APPROVED',
        itemStatusText: '已通过',
        title: '一周年',
        handledAt: '2026-03-01 11:30:00',
      }),
      reviewItem({
        itemType: 'SPACE',
        itemTypeText: '空间信息',
        itemId: 0,
        action: 'UPDATE',
        actionText: '修改',
        itemStatus: 'REJECTED',
        itemStatusText: '已驳回',
        title: '空间简介',
        rejectReason: '简介包含联系方式',
        handledAt: '2026-03-01 11:30:00',
        diffState: 'NO_CHANGE',
        changedFields: [],
      }),
    ],
    pendingItems: [],
    itemCount: 4,
    pendingItemCount: 2,
    approvedItemCount: 1,
    rejectedItemCount: 1,
    withdrawnItemCount: 0,
    publicStoryCount: 3,
    publicPhotoCount: 12,
    publicAnniversaryCount: 2,
    history: [
      { submissionId: 4999, status: 'APPROVED', statusText: '已通过', reviewType: 'FIRST_PUBLISH', reviewTypeText: '首次公开', submittedAt: '2026-01-01 09:00:00', handledAt: '2026-01-01 10:00:00', rejectReason: '' },
      { submissionId: 4988, status: 'REJECTED', statusText: '已驳回', reviewType: 'CONTENT_UPDATE', reviewTypeText: '公开内容修改', submittedAt: '2025-12-01 09:00:00', handledAt: '2025-12-01 10:00:00', rejectReason: '照片不清晰' },
    ],
    ...overrides,
  }
}

/** 列表响应成功后进入详情并返回详情请求。 */
async function openDetailOn(page, detail, submissionId = 5001) {
  page.onOpenDetail({ currentTarget: { dataset: { id: submissionId } } })
  const heldDetail = takeHeld(DETAIL_PATH)
  ok(heldDetail.options, detail === undefined ? reviewDetail() : detail)
  await settle()
  return heldDetail
}

test.beforeEach(() => {
  installWx()
  currentPages = [
    { route: 'pages/profile/profile' },
    { route: PAGE_ROUTE },
  ]
  auth.clearAuth()
  sessionState.resetForTests()
  storage.clear()
  requests.length = 0
  held.length = 0
  routes.clear()
  routeHandler = null
  navigations.length = 0
  toasts.length = 0
  previews.length = 0
})

/* ================================ 页面结构 ================================ */

test('页面结构：自定义 navigation-bar、无 bottom-nav、四件套齐备、wx:for 与 wx:if 不同节点、事件处理器均已定义', () => {
  const js = readFileSync(PAGE_FILE, 'utf8')
  const wxml = readFileSync(WXML_FILE, 'utf8')
  const less = readFileSync(LESS_FILE, 'utf8')
  const json = JSON.parse(readFileSync(JSON_FILE, 'utf8'))

  assert.ok(json.usingComponents && json.usingComponents['navigation-bar'])
  // 现代客户端已不再支持 disableSwipeBack，右滑返回由 page-container 假页接管，不能依赖该旧配置。
  assert.equal('disableSwipeBack' in json, false)
  assert.doesNotMatch(wxml, /bottom-nav/)
  assert.doesNotMatch(Object.keys(json.usingComponents || {}).join(','), /bottom-nav/)
  assert.ok(!('enablePullDownRefresh' in json), '不使用页面下拉刷新（详情也是子视图），改用 scroll-view 的 refresher')
  assert.equal((wxml.match(/<navigation-bar[\s>]/g) || []).length, 1)
  assert.ok(wxml.includes('title="空间审核"'))
  assert.ok(wxml.includes('refresher-enabled="{{true}}"'))
  assert.ok(wxml.includes('bindrefresherrefresh="onRefresherRefresh"'))
  assert.ok(wxml.includes('refresher-triggered="{{refresherTriggered}}"'))
  assert.match(less, /@import "\.\.\/\.\.\/styles\/tokens\.less"/)
  assert.match(less, /\.page-scroll\s*\{[^}]*flex:\s*1/s)

  // 事件处理器全部存在。
  const handlers = [...wxml.matchAll(/(?:bind|catch)(?:tap|input|change|refresherrefresh|confirm|blur|focus)="([A-Za-z_][A-Za-z0-9_]*)"/g)].map(m => m[1])
  assert.ok(handlers.length >= 15)
  handlers.forEach((name) => {
    assert.match(js, new RegExp(`^\\s*(?:async\\s+)?${name}\\s*\\([^)]*\\)\\s*\\{`, 'm'), `页面脚本缺少处理器 ${name}`)
  })

  // 不使用 wx:for 与 wx:if / wx:elif / wx:else 同节点。
  const tags = wxml.match(/<[a-zA-Z-]+(\s+[^>]*)?>/g) || []
  tags.forEach((tag) => {
    assert.ok(!(/\bwx:for=/.test(tag) && /\bwx:if=|\bwx:elif=|\bwx:else\b/.test(tag)), `wx:for 与条件指令同节点：${tag.slice(0, 160)}`)
  })

  // 不使用 > 或 >= 写在 WXML 属性表达式里（极简解析按第一个 > 截断）。
  assert.ok(!/="{{[^"]*[<>]=?[^"]*}}"/.test(wxml), 'WXML 属性表达式里不应出现 < / > 比较')

  // 关键状态文案（空态文案在页面脚本常量中，WXML 通过数据绑定渲染）。
  assert.ok(wxml.includes('{{emptyListText}}'))
  assert.ok(wxml.includes('{{emptyListHint}}'))
  assert.ok(wxml.includes('{{emptyDetailText}}'))
  assert.ok(js.includes('暂无符合条件的审核提交'))
  assert.ok(js.includes('调整状态、审核类型或空间关键字后再查询。'))
  assert.ok(wxml.includes('暂无历史审核记录。'))
  assert.ok(wxml.includes('恋爱广场当前没有展示该空间的内容。'))
  assert.ok(wxml.includes('审核项') || js.includes('审核项'))

  // 审核项摘要对比（beforeSummary / afterSummary）：WXML 真实绑定模型产出的文案与显隐标志，
  // 不再是只计算不渲染的死字段。
  assert.ok(wxml.includes('{{item.beforeSummaryText}}'))
  assert.ok(wxml.includes('{{item.afterSummaryText}}'))
  assert.ok(wxml.includes('wx:if="{{item.hasBeforeSummary}}"'))
  assert.ok(wxml.includes('wx:if="{{item.hasAfterSummary}}"'))
  assert.ok(wxml.includes('当前摘要') && wxml.includes('待审核摘要'))
  // 死字段已清理：模型不再产出页面未消费的重复字段。
  const modelSource = readFileSync(MODEL_FILE, 'utf8')
  ;['canActItems', 'baseRevisionText', 'hasHandledByAmourId', 'withdrawnItemCount'].forEach((field) => {
    assert.ok(!new RegExp(`\\b${field}\\b`).test(modelSource), `模型不应再保留未消费字段 ${field}`)
  })
  assert.ok(wxml.includes('全部通过'))
  assert.ok(wxml.includes('全部驳回'))
  assert.ok(wxml.includes('通过此项'))
  assert.ok(wxml.includes('驳回此项'))
  assert.ok(wxml.includes('当前已发布版本'))
  assert.ok(wxml.includes('待审核版本'))
  assert.ok(wxml.includes('当前已发布版本'))
  assert.ok(wxml.includes('查看详情与审核'))

  // 不提供下架 / 暂停公开等 Web 端未封装的额外入口。
  assert.doesNotMatch(js, /unpublish/i)
  assert.doesNotMatch(wxml, /下架|暂停公开/)
  assert.ok(!/unpublish/i.test(readFileSync(MODEL_FILE, 'utf8')))
})

test('边界：页面脚本只依赖 t2 的 Web 同源 API，不自行拼接请求地址', () => {
  const js = readFileSync(PAGE_FILE, 'utf8')
  assert.doesNotMatch(js, /wx\.request\s*\(/)
  const code = js.replace(/\/\*[\s\S]*?\*\//g, '')
  assert.doesNotMatch(code, /admin\/space-review\/(list|detail|approve|reject|item|unpublish)/)
  assert.match(js, /guardPageReady\(PAGE_ROUTE, \{ silent: true \}\)/)
  assert.match(js, /require\('\.\.\/\.\.\/api\/admin-space-review'\)/)
  for (const name of ['fetchAdminSpaceReviewPage', 'fetchAdminSpaceReviewDetail', 'approveAdminSpaceReview', 'rejectAdminSpaceReview', 'approveAdminSpaceReviewItem', 'rejectAdminSpaceReviewItem']) {
    assert.ok(js.includes(name), `未使用 ${name}`)
  }
})

/* ================================ 纯函数模型 ================================ */

test('buildSpaceReviewPagePayload：空筛选只带 current/size（默认 20，上限 100，下限 1）', () => {
  assert.deepEqual(model.buildSpaceReviewPagePayload(model.createEmptyFilters(), {}), { current: 1, size: 20 })
  assert.deepEqual(model.buildSpaceReviewPagePayload({}, { current: 0, size: 0 }), { current: 1, size: 20 })
  assert.deepEqual(model.buildSpaceReviewPagePayload({}, { current: 2, size: 500 }), { current: 2, size: 100 })
  assert.deepEqual(model.buildSpaceReviewPagePayload({}, { current: 3.9, size: 10 }), { current: 3, size: 10 })
  assert.deepEqual(model.buildSpaceReviewPagePayload(null, null), { current: 1, size: 20 })
})

test('buildSpaceReviewPagePayload：全部筛选字段按后端契约构造（status/reviewType 大写、keyword 去空白、spaceId 转 number、时间保持 yyyy-MM-dd HH:mm:ss）', () => {
  const payload = model.buildSpaceReviewPagePayload({
    status: 'pending',
    reviewType: 'CONTENT_UPDATE',
    keyword: '  晚风 SP-0088  ',
    spaceId: ' 88 ',
    submittedByAmourId: '  A-1024 ',
    startTime: '2026-03-01 00:00:00',
    endTime: '2026-03-31 23:59:59',
  }, { current: 2, size: 20 })
  assert.deepEqual(payload, {
    current: 2,
    size: 20,
    status: 'PENDING',
    reviewType: 'CONTENT_UPDATE',
    keyword: '晚风 SP-0088',
    spaceId: 88,
    submittedByAmourId: 'A-1024',
    startTime: '2026-03-01 00:00:00',
    endTime: '2026-03-31 23:59:59',
  })
  assert.equal(typeof payload.spaceId, 'number')
  // 全部 6 个状态 / 3 个审核类型都会被接受（大写）。
  for (const status of ['PENDING', 'APPROVED', 'PARTIALLY_APPROVED', 'REJECTED', 'WITHDRAWN', 'SUPERSEDED']) {
    assert.equal(model.buildSpaceReviewPagePayload({ status }, {}).status, status)
  }
  for (const reviewType of ['FIRST_PUBLISH', 'CONTENT_UPDATE', 'REPUBLISH']) {
    assert.equal(model.buildSpaceReviewPagePayload({ reviewType }, {}).reviewType, reviewType)
  }
})

test('buildSpaceReviewPagePayload：空白字段省略、非法 spaceId 不发送、仅一端时间可用', () => {
  assert.deepEqual(model.buildSpaceReviewPagePayload({
    status: '', reviewType: '  ', keyword: '   ', spaceId: '  ', submittedByAmourId: '', startTime: '', endTime: '',
  }, { current: 1, size: 20 }), { current: 1, size: 20 })
  assert.deepEqual(model.buildSpaceReviewPagePayload({ spaceId: 'abc', status: 'pending' }, { current: 1 }), { current: 1, size: 20, status: 'PENDING' })
  assert.deepEqual(model.buildSpaceReviewPagePayload({ spaceId: '12.5' }, {}), { current: 1, size: 20 })
  assert.deepEqual(model.buildSpaceReviewPagePayload({ startTime: '2026-03-01 00:00:00' }, {}), { current: 1, size: 20, startTime: '2026-03-01 00:00:00' })
  assert.deepEqual(model.buildSpaceReviewPagePayload({ endTime: '2026-03-31 23:59:59' }, {}), { current: 1, size: 20, endTime: '2026-03-31 23:59:59' })
})

test('status / reviewType 选项：与 Web 顺序、取值、文案一致', () => {
  assert.deepEqual(model.STATUS_OPTIONS.map(o => o.value), ['', 'PENDING', 'APPROVED', 'PARTIALLY_APPROVED', 'REJECTED', 'WITHDRAWN', 'SUPERSEDED'])
  assert.deepEqual(model.STATUS_OPTIONS.map(o => o.label), ['全部状态', '待审核', '已通过', '部分通过', '已驳回', '已撤回', '已被新版本替代'])
  assert.deepEqual(model.REVIEW_TYPE_OPTIONS.map(o => o.value), ['', 'FIRST_PUBLISH', 'CONTENT_UPDATE', 'REPUBLISH'])
  assert.deepEqual(model.REVIEW_TYPE_OPTIONS.map(o => o.label), ['全部审核类型', '首次公开', '公开内容修改', '重新公开'])
  assert.deepEqual(model.STATUS_PICKER, model.STATUS_OPTIONS.map(o => o.label))
  assert.deepEqual(model.REVIEW_TYPE_PICKER, model.REVIEW_TYPE_OPTIONS.map(o => o.label))
})

test('validateSpaceReviewFilters：合法条件（空白 / 仅一端时间）通过，非法 spaceId / 时间格式 / 时间倒挂被拦截', () => {
  assert.equal(model.validateSpaceReviewFilters(model.createEmptyFilters()).ok, true)
  assert.equal(model.validateSpaceReviewFilters({ keyword: '晚风', startTime: '2026-03-01 00:00:00' }).ok, true)
  assert.equal(model.validateSpaceReviewFilters({ endTime: '2026-03-31 23:59:59' }).ok, true)
  assert.equal(model.validateSpaceReviewFilters({ startTime: '2026-03-01 00:00:00', endTime: '2026-03-01 00:00:00' }).ok, true)

  assert.deepEqual(model.validateSpaceReviewFilters({ spaceId: 'abc' }), { ok: false, message: '空间 ID 需为正整数' })
  assert.equal(model.validateSpaceReviewFilters({ spaceId: '0' }).ok, false)
  assert.equal(model.validateSpaceReviewFilters({ spaceId: '-3' }).ok, false)
  assert.equal(model.validateSpaceReviewFilters({ startTime: '2026-03-01' }).ok, false)
  assert.equal(model.validateSpaceReviewFilters({ startTime: '2026-02-30 00:00:00' }).ok, false)
  assert.equal(model.validateSpaceReviewFilters({ endTime: '2026-03-01 24:00:00' }).ok, false)
  assert.deepEqual(model.validateSpaceReviewFilters({ startTime: '2026-03-10 00:00:00', endTime: '2026-03-09 23:59:59' }), { ok: false, message: '开始时间不能晚于结束时间' })
})

test('validateRejectReason / validateApproveReason：驳回必填去空白、通过备注选填，均 ≤500 字', () => {
  assert.deepEqual(model.validateRejectReason('  '), { ok: false, value: '', message: '请填写驳回原因' })
  assert.equal(model.validateRejectReason(null).ok, false)
  assert.equal(model.validateRejectReason(undefined).ok, false)
  assert.deepEqual(model.validateRejectReason('  照片太模糊  '), { ok: true, value: '照片太模糊', message: '' })
  assert.equal(model.validateRejectReason('字'.repeat(500)).ok, true)
  assert.deepEqual(model.validateRejectReason('字'.repeat(501)), { ok: false, value: '字'.repeat(501), message: '驳回原因不能超过 500 字' })

  assert.deepEqual(model.validateApproveReason('   '), { ok: true, value: '', message: '' })
  assert.deepEqual(model.validateApproveReason(undefined), { ok: true, value: '', message: '' })
  assert.deepEqual(model.validateApproveReason('  通过  '), { ok: true, value: '通过', message: '' })
  assert.equal(model.validateApproveReason('字'.repeat(500)).ok, true)
  assert.deepEqual(model.validateApproveReason('字'.repeat(501)), { ok: false, value: '字'.repeat(501), message: '处理备注不能超过 500 字' })
})

test('展示映射：列表行空值退化、徽标 tone、计数与拒绝原因', () => {
  const row = model.buildSpaceReviewRow(reviewRow({ spaceName: '', spaceCode: '', memberSummary: '', submittedByName: '', submittedByAmourId: '', submittedAt: '', handledAt: '', itemRejectReason: '', rejectReason: '  整提交驳回原因  ', itemCount: null, pendingItemCount: null, approvedItemCount: undefined, rejectedItemCount: '3', spaceStatusText: '', reviewType: '', reviewTypeText: '', statusText: '', status: 'APPROVED', updateTime: '' }), 0)
  assert.equal(row.spaceNameText, '未知空间')
  assert.equal(row.spaceIdText, '88')
  assert.equal(row.spaceCodeText, '—')
  assert.equal(row.spaceMeta, 'ID 88 · —')
  assert.equal(row.memberSummaryText, '小晚 · 橘子', 'memberSummary 为空时回退到 memberNames')
  assert.equal(row.submittedAtText, '—')
  assert.equal(row.handledAtText, '—')
  assert.equal(row.updateTimeText, '—')
  assert.equal(row.rejectReasonText, '整提交驳回原因')
  assert.equal(row.hasRejectReason, true)
  assert.equal(row.itemCountText, '0 项')
  assert.equal(row.countsLineText, '待审核 0 · 已通过 0 · 已驳回 3')
  assert.equal(row.spaceStatusText, '—')
  assert.equal(row.reviewTypeText, '—')
  assert.equal(row.statusText, '已通过')
  assert.equal(row.statusTone, 'emerald')

  const pending = model.buildSpaceReviewRow(reviewRow(), 3)
  assert.equal(pending.submissionId, 5001)
  assert.equal(pending.spaceMeta, 'ID 88 · SP-0088')
  assert.equal(pending.memberSummaryText, '小晚 · 橘子')
  assert.equal(pending.submittedLineText, '小晚 · 恋语 ID A-1024')
  assert.equal(pending.itemCountText, '5 项')
  assert.equal(pending.countsLineText, '待审核 2 · 已通过 2 · 已驳回 1')
  assert.equal(pending.statusTone, 'amber')
  assert.equal(pending.reviewTypeText, '公开内容修改')
  assert.equal(pending.rejectReasonText, '照片太模糊，请更换')
  assert.equal(pending.spaceVisibilityText, '公开')
  assert.equal(pending.spaceVisibilityTone, 'emerald')
  assert.equal(model.statusBadgeTone('PARTIALLY_APPROVED'), 'sky')
  assert.equal(model.statusBadgeTone('REJECTED'), 'rose')
  assert.equal(model.statusBadgeTone('WITHDRAWN'), 'slate')
})

test('展示映射：详情字段 / 审核项差异 / 图片过滤 / 已发布 / 历史 / 空值 —', () => {
  const detail = model.buildSpaceReviewDetail(reviewDetail())
  assert.equal(detail.submissionId, 5001)
  assert.equal(detail.submissionIdText, '#5001')
  assert.equal(detail.statusText, '待审核')
  assert.equal(detail.statusTone, 'amber')
  assert.equal(detail.isPending, true)
  assert.equal(detail.reviewTypeText, '公开内容修改')
  assert.equal(detail.changeSummaryText, '更新 1 篇故事、新增 1 张照片')
  assert.equal(detail.submitterText, '小晚 · A-1024')
  assert.equal(detail.submittedAtText, '2026-03-01 10:00:00')
  assert.equal(detail.handledInfoText, '尚未处理')
  assert.equal(detail.handledByAmourIdText, '—')
  assert.equal(detail.spaceNameText, '晚风与橘子')
  assert.equal(detail.spaceCodeText, 'SP-0088')
  assert.equal(detail.spaceStatusText, '正常')
  assert.equal(detail.visibilityText, '公开')
  assert.equal(detail.descriptionText, '记录我们的第 1000 天')
  assert.equal(detail.membersText, '小晚 · 橘子')
  assert.equal(detail.loveStartTimeText, '2022-05-20')
  assert.equal(detail.publicAtText, '2026-01-01 00:00:00')
  assert.equal(detail.publishedCountsText, '故事 3 · 照片 12 · 纪念日 2')
  assert.equal(detail.itemCount, 4)
  assert.equal(detail.pendingItemCount, 2)
  assert.equal(detail.approvedItemCount, 1)
  assert.equal(detail.rejectedItemCount, 1)
  assert.equal(detail.canProcess, true)
  assert.equal(detail.hasRejectReason, false)
  assert.equal(detail.hasReviewItems, true)
  assert.equal(detail.publishedItemCount, 2)
  assert.equal(detail.hasHistory, true)

  const [story, photo, anniversary, spaceItem] = detail.reviewItems
  assert.equal(story.titleText, '海边的日落')
  assert.equal(story.itemTypeText, '故事')
  assert.equal(story.actionText, '修改')
  assert.equal(story.itemStatusText, '待审核')
  assert.equal(story.metaLine, '故事 · 动作 修改 · 当前版本 V2 / 审核版本 V2')
  assert.equal(story.isPending, true)
  assert.equal(story.canAct, true)
  assert.equal(story.approveKey, 'approve-item:STORY:301')
  assert.equal(story.diffStateText, '有变更')
  assert.equal(story.diffTone, 'amber')
  assert.equal(story.diffSummaryText, '修改了标题、正文')
  assert.deepEqual(story.changedFields.map(f => [f.labelText, f.beforeText, f.afterText]), [['标题', '海边日落', '海边的日落'], ['正文', '那天风很大', '那天风很大，日落很慢']])
  assert.equal(story.beforeImages.length, 1)
  assert.equal(story.afterImages.length, 2)
  assert.ok(story.hasBeforeImages && story.hasAfterImages && story.hasReviewImages)
  // 摘要文案为「标题 · 副标题」，由 WXML 在待审核项的摘要对比区绑定（空值按 hasXxx 隐藏）。
  assert.equal(story.beforeSummaryText, '海边日落 · 2025-08-01')
  assert.equal(story.afterSummaryText, '海边的日落 · 2025-08-02')
  assert.equal(story.hasBeforeSummary, true)
  assert.equal(story.hasAfterSummary, true)
  assert.equal(story.handledLine, '')

  assert.equal(photo.itemTypeText, '照片')
  assert.equal(photo.actionText, '新增')
  assert.equal(photo.hasBeforeImages, false)
  assert.equal(photo.hasAfterImages, true)
  assert.equal(photo.hasChangedFields, false)
  assert.equal(photo.diffEmptyText, '暂无已发布版本可对比。')
  assert.equal(photo.diffTone, 'sky')
  assert.equal(photo.canAct, true)

  assert.equal(anniversary.isPending, false)
  assert.equal(anniversary.canAct, false)
  assert.equal(anniversary.itemStatusText, '已通过')
  assert.equal(anniversary.handledLine, '已通过 · 处理时间 2026-03-01 11:30:00')

  assert.equal(spaceItem.isRejected, true)
  assert.equal(spaceItem.statusTone, 'rose')
  assert.equal(spaceItem.rejectReasonText, '简介包含联系方式')
  assert.equal(spaceItem.handledLine, '处理时间 2026-03-01 11:30:00')
  assert.equal(spaceItem.canAct, false)

  assert.equal(detail.publishedItems[0].titleText, '海边日落')
  assert.equal(detail.publishedItems[0].metaLine, '故事 · 版本 V2 · 2025-08-01')
  assert.equal(detail.publishedItems[1].metaLine, '照片 · 版本 V1')
  assert.equal(detail.history[0].submissionIdText, '#4999')
  assert.equal(detail.history[0].statusText, '已通过')
  assert.equal(detail.history[0].timeLine, '2026-01-01 09:00:00 → 2026-01-01 10:00:00')
  assert.equal(detail.history[0].hasRejectReason, false)
  assert.equal(detail.history[1].rejectReasonText, '照片不清晰')
  assert.equal(detail.history[1].statusTone, 'rose')

  // 非 PENDING：不存在任何审核入口。
  const handled = model.buildSpaceReviewDetail(reviewDetail({ status: 'APPROVED', statusText: '已通过', handledByName: '平台管理员', handledByAmourId: 'A-0001', handledAt: '2026-03-02 09:00:00', rejectReason: '不符合公开规范' }))
  assert.equal(handled.isPending, false)
  assert.equal(handled.canProcess, false)
  assert.ok(handled.reviewItems.every(item => item.canAct === false))
  assert.equal(handled.handledInfoText, '平台管理员 · 2026-03-02 09:00:00')
  assert.equal(handled.handledLineText, '处理人 平台管理员 · 恋语 ID A-0001 · 2026-03-02 09:00:00')
  assert.equal(handled.handledByAmourIdText, 'A-0001')
  assert.equal(handled.hasRejectReason, true)

  // 空详情：所有展示字段退化为 — / 默认项，不抛异常。
  const empty = model.buildSpaceReviewDetail({})
  assert.equal(empty.spaceNameText, '未知空间')
  assert.equal(empty.spaceIdText, '—')
  assert.equal(empty.spaceCodeText, '—')
  assert.equal(empty.descriptionText, '暂无空间简介')
  assert.equal(empty.visibilityText, '私密')
  assert.equal(empty.visibilityTone, 'slate')
  assert.equal(empty.statusText, '—')
  assert.equal(empty.reviewTypeText, '—')
  assert.equal(empty.submitterText, '— · —')
  assert.equal(empty.submittedAtText, '—')
  assert.equal(empty.handledInfoText, '尚未处理')
  assert.equal(empty.handledLineText, '尚未处理')
  assert.equal(empty.membersText, '—')
  assert.equal(empty.publishedCountsText, '故事 0 · 照片 0 · 纪念日 0')
  assert.equal(empty.itemCount, 0)
  assert.equal(empty.hasReviewItems, false)
  assert.equal(empty.hasPublishedItems, false)
  assert.equal(empty.hasHistory, false)
  assert.equal(empty.canProcess, false)
  assert.equal(empty.hasRejectReason, false)
  assert.equal(empty.submissionIdText, '—')
  assert.equal(empty.submissionId, null)

  // 非法图片地址被过滤；空值字段显示（空）。
  const dirty = model.buildReviewItem(reviewItem({ beforeImages: ['javascript:alert(1)', '', 'https://ok/1.jpg', 'weird url'], changedFields: [{ label: '封面', before: null, after: undefined }, { label: '', before: '', after: 0 }] }), 0, true)
  assert.deepEqual(dirty.beforeImages.map(i => i.src), ['https://ok/1.jpg'])
  assert.deepEqual(dirty.changedFields.map(f => [f.beforeText, f.afterText]), [['（空）', '（空）'], ['（空）', '0']])
  assert.equal(dirty.changedFields[1].labelText, '—')
})

test('describeActionError：后端 message 优先，20091 / 20079-20081 给出刷新提示，401 / 403 / 网络错误兜底', () => {
  assert.equal(model.describeActionError({ message: '审核项状态已变更', errorCode: '20091' }, '驳回失败'), '该审核项已被处理，请刷新后重试')
  assert.equal(model.describeActionError({ message: '提交存在新的编辑', errorCode: '20080' }, '驳回失败'), '提交存在新的编辑，请刷新详情后重试')
  assert.equal(model.describeActionError({ message: '基线版本已变化', errorCode: '20079' }, '驳回失败'), '基线版本已变化，请刷新详情后重试')
  assert.equal(model.describeActionError({ message: '服务暂不可用', errorCode: '500' }, '驳回失败'), '服务暂不可用')
  assert.equal(model.describeActionError({ message: '', errorCode: '500' }, '驳回失败'), '驳回失败')
  assert.equal(model.describeActionError({ statusCode: 403, message: '没有权限' }, '驳回失败'), '没有权限执行该操作')
  assert.equal(model.describeActionError({ statusCode: 401, message: 'unauthorized' }, '驳回失败'), '登录已失效，请重新登录')
  assert.equal(model.describeActionError(null, '审核通过失败'), '审核通过失败')
})

/* ================================ onLoad 守卫 ================================ */

test('onLoad 守卫：非管理员被静默拦截回「我的」，不请求列表，所有交互不发请求', async () => {
  seedStorage({ platformAdmin: false })
  routeOk('/user/profile', { ...ADMIN_PROFILE, platformAdmin: false })
  routeOk('/space/status', null)
  const page = createPage()
  await page.onLoad({})
  await settle()

  assert.equal(page.data.pageReady, false)
  assert.equal(held.length, 0)
  assert.equal(adminRequests().length, 0)
  assert.deepEqual(navigations[navigations.length - 1], { type: 'reLaunch', url: '/pages/profile/profile?guide=admin' })
  assert.equal(toasts.length, 0, 'silent 模式不弹 toast')

  page.onInputKeyword({ detail: { value: '晚风' } })
  page.onQuery()
  page.onRefreshList()
  page.onRetryList()
  page.onReset()
  page.onOpenDetail({ currentTarget: { dataset: { id: 5001 } } })
  page.onApproveAll()
  page.onRejectAll()
  await settle()
  assert.equal(page.data.detailVisible, false)
  assert.equal(page.data.rows.length, 0)
  assert.equal(adminRequests().length, 0)
})

test('onLoad 守卫：未登录走登录引导，不请求列表', async () => {
  storage.set('amour_logged_out', true)
  const page = createPage()
  await page.onLoad({})
  await settle()

  assert.equal(page.data.pageReady, false)
  assert.equal(requests.length, 0)
  const last = navigations[navigations.length - 1]
  assert.equal(last.type, 'reLaunch')
  assert.equal(last.url, '/pages/login/login?redirect=%2Fpages%2Fadmin-space-review%2Findex')
})

test('onLoad 守卫：管理员放行 pageReady=true 并加载首屏 current=1,size=20（空筛选只带 current/size）', async () => {
  const page = await mountAdminPage()
  assert.equal(page.data.pageReady, true)
  assert.equal(page.data.loading, true)
  assert.equal(page.data.loaded, false)
  assert.equal(page.data.rows.length, 0)
  assert.equal(page.data.detailVisible, false)
  assert.equal(page.data.detail, null)

  const listHeld = held.filter(record => record.path === LIST_PATH)
  assert.equal(listHeld.length, 1)
  assert.deepEqual(listHeld[0].data, { current: 1, size: 20 })
  assert.equal(listHeld[0].options.method, 'POST')
  assert.equal(navigations.length, 0)
})

/* ================================ 列表：成功 / 空 / 错误 ================================ */

test('列表加载成功：行映射覆盖 Web 列表摘要列，total / 分页状态正确', async () => {
  const page = await mountWithFirstPage([reviewRow()], 45)
  assert.equal(page.data.loading, false)
  assert.equal(page.data.loaded, true)
  assert.equal(page.data.error, '')
  assert.equal(page.data.total, 45)
  assert.equal(page.data.current, 1)
  assert.equal(page.data.size, 20)
  assert.equal(page.data.totalPages, 3)
  assert.equal(page.data.hasPrev, false)
  assert.equal(page.data.hasNext, true)
  assert.equal(page.data.canLoadMore, true)
  assert.equal(page.data.rows.length, 1)

  const row = page.data.rows[0]
  assert.equal(row.submissionId, 5001)
  assert.equal(row.spaceNameText, '晚风与橘子')
  assert.equal(row.spaceIdText, '88')
  assert.equal(row.spaceCodeText, 'SP-0088')
  assert.equal(row.spaceMeta, 'ID 88 · SP-0088')
  assert.equal(row.memberSummaryText, '小晚 · 橘子')
  assert.equal(row.spaceStatusText, '正常')
  assert.equal(row.spaceVisibilityText, '公开')
  assert.equal(row.reviewTypeText, '公开内容修改')
  assert.equal(row.statusText, '待审核')
  assert.equal(row.statusTone, 'amber')
  assert.equal(row.itemCountText, '5 项')
  assert.equal(row.countsLineText, '待审核 2 · 已通过 2 · 已驳回 1')
  assert.equal(row.submittedLineText, '小晚 · 恋语 ID A-1024')
  assert.equal(row.submittedAtText, '2026-03-01 10:00:00')
  assert.equal(row.rejectReasonText, '照片太模糊，请更换')
  assert.equal(row.hasRejectReason, true)
  assert.equal(row.handledAtText, '—')
  assert.equal(row.updateTimeText, '2026-03-01 10:00:00')
  assert.equal(row.spaceVisibilityTone, 'emerald')
})

test('列表空态：total=0、无记录时停止 loading，展示空结果文案与分页隐藏标志', async () => {
  const page = await mountWithFirstPage([], 0)
  assert.equal(page.data.loading, false)
  assert.equal(page.data.loaded, true)
  assert.equal(page.data.rows.length, 0)
  assert.equal(page.data.total, 0)
  assert.equal(page.data.totalPages, 1)
  assert.equal(page.data.hasPrev, false)
  assert.equal(page.data.hasNext, false)
  assert.equal(page.data.canLoadMore, false)
  assert.equal(page.data.error, '')
  assert.equal(page.data.emptyListText, '暂无符合条件的审核提交')
  assert.equal(page.data.emptyListHint, '调整状态、审核类型或空间关键字后再查询。')
})

test('列表失败（业务错误）：清空旧数据、展示后端 message；重试成功后恢复', async () => {
  const page = await mountWithFirstPage([reviewRow()], 1)
  page.onRefreshList()
  const refresh = takeHeld(LIST_PATH)
  bizError(refresh.options, '审核服务暂时不可用', 500)
  await settle()
  assert.equal(page.data.loading, false)
  assert.equal(page.data.loaded, true)
  assert.equal(page.data.rows.length, 0, '失败后清空旧数据')
  assert.equal(page.data.total, 0)
  assert.equal(page.data.error, '审核服务暂时不可用')
  assert.equal(page.data.canLoadMore, false)

  page.onRetryList()
  const retry = takeHeld(LIST_PATH)
  assert.equal(retry.data.current, 1)
  ok(retry.options, { current: 1, size: 20, total: 2, records: [reviewRow(), reviewRow({ submissionId: 5002 })] })
  await settle()
  assert.equal(page.data.error, '')
  assert.equal(page.data.rows.length, 2)
  assert.equal(page.data.total, 2)
})

test('列表网络失败：展示错误回退文案，旧数据清空', async () => {
  const page = await mountWithFirstPage([reviewRow()], 1)
  page.onRefreshList()
  const refresh = takeHeld(LIST_PATH)
  networkFail(refresh.options)
  await settle()
  assert.equal(page.data.loading, false)
  assert.equal(page.data.rows.length, 0)
  assert.equal(page.data.total, 0)
  assert.ok(page.data.error.length > 0)
  assert.notEqual(page.data.error, '')
})

/* ================================ 筛选 / 查询 / 重置 / 日期 ================================ */

test('查询：收集全部筛选字段并按后端契约发送；空白省略、spaceId 转 number、回到第 1 页', async () => {
  const page = await mountWithFirstPage([reviewRow()], 45)
  page.onNextPage()
  const next = takeHeld(LIST_PATH)
  ok(next.options, { current: 2, size: 20, total: 45, records: [reviewRow()] })
  await settle()
  assert.equal(page.data.current, 2)

  page.onChangeStatus({ detail: { value: 1 } })
  assert.equal(page.data.filters.status, 'PENDING')
  assert.equal(page.data.statusIndex, 1)
  page.onChangeReviewType({ detail: { value: 2 } })
  assert.equal(page.data.filters.reviewType, 'CONTENT_UPDATE')
  assert.equal(page.data.reviewTypeIndex, 2)
  page.onInputKeyword({ detail: { value: '  晚风  ' } })
  page.onInputSpaceId({ detail: { value: '88' } })
  page.onInputSubmitter({ detail: { value: ' A-1024 ' } })
  page.onChangeStartDate({ detail: { value: '2026-03-01' } })
  page.onChangeEndDate({ detail: { value: '2026-03-31' } })
  assert.equal(page.data.filters.startTime, '2026-03-01 00:00:00')
  assert.equal(page.data.filters.endTime, '2026-03-31 23:59:59')
  assert.equal(page.data.startDate, '2026-03-01')
  assert.equal(page.data.endDate, '2026-03-31')

  const pending = page.onQuery()
  const query = takeHeld(LIST_PATH)
  assert.equal(query.options.method, 'POST')
  assert.deepEqual(query.data, {
    current: 1,
    size: 20,
    status: 'PENDING',
    reviewType: 'CONTENT_UPDATE',
    keyword: '晚风',
    spaceId: 88,
    submittedByAmourId: 'A-1024',
    startTime: '2026-03-01 00:00:00',
    endTime: '2026-03-31 23:59:59',
  })
  assert.equal(typeof query.data.spaceId, 'number')
  ok(query.options, { current: 1, size: 20, total: 3, records: [reviewRow()] })
  await pending
  assert.equal(page.data.current, 1)
  assert.equal(page.data.total, 3)
  assert.equal(page.data.totalPages, 1)
  assert.equal(page.data.hasNext, false)
})

test('筛选选项：状态含全部 7 项、审核类型含全部 4 项；「全部」不发送 status / reviewType', async () => {
  const page = await mountWithFirstPage([], 0)
  assert.deepEqual(page.data.statusRange, ['全部状态', '待审核', '已通过', '部分通过', '已驳回', '已撤回', '已被新版本替代'])
  assert.deepEqual(page.data.reviewTypeRange, ['全部审核类型', '首次公开', '公开内容修改', '重新公开'])
  for (let index = 1; index < 7; index += 1) {
    page.onChangeStatus({ detail: { value: index } })
    page.onQuery()
    const req = takeHeld(LIST_PATH)
    assert.equal(req.data.status, page.data.filters.status)
    ok(req.options, { current: 1, size: 20, total: 0, records: [] })
    await settle()
  }
  page.onChangeStatus({ detail: { value: 0 } })
  page.onChangeReviewType({ detail: { value: 0 } })
  page.onQuery()
  const all = takeHeld(LIST_PATH)
  assert.deepEqual(all.data, { current: 1, size: 20 })
  ok(all.options, { current: 1, size: 20, total: 0, records: [] })
  await settle()
  // 越界下标被忽略。
  page.onChangeStatus({ detail: { value: 99 } })
  assert.equal(page.data.statusIndex, 0)
  assert.equal(page.data.filters.status, '')
})

test('查询校验：非法 spaceId / 时间倒挂 → toast 提示且不发请求；仅一端日期可用', async () => {
  const page = await mountWithFirstPage([], 0)
  const before = requests.length
  page.onInputSpaceId({ detail: { value: 'abc' } })
  page.onQuery()
  await settle()
  assert.equal(requests.length, before, '校验失败不发请求')
  assert.equal(toasts[toasts.length - 1], '空间 ID 需为正整数')
  assert.equal(page.data.filters.spaceId, 'abc', '保留用户输入')

  page.onInputSpaceId({ detail: { value: '' } })
  page.onChangeStartDate({ detail: { value: '2026-03-10' } })
  page.onChangeEndDate({ detail: { value: '2026-03-09' } })
  page.onQuery()
  await settle()
  assert.equal(requests.length, before)
  assert.equal(toasts[toasts.length - 1], '开始时间不能晚于结束时间')

  page.onClearDates()
  assert.equal(page.data.startDate, '')
  assert.equal(page.data.endDate, '')
  assert.equal(page.data.filters.startTime, '')
  assert.equal(page.data.filters.endTime, '')

  page.onChangeStartDate({ detail: { value: '2026-03-01' } })
  page.onQuery()
  const oneSide = takeHeld(LIST_PATH)
  assert.deepEqual(oneSide.data, { current: 1, size: 20, startTime: '2026-03-01 00:00:00' })
  ok(oneSide.options, { current: 1, size: 20, total: 0, records: [] })
  await settle()

  page.onChangeEndDate({ detail: { value: '2026-03-31' } })
  page.onQuery()
  const both = takeHeld(LIST_PATH)
  assert.deepEqual(both.data, { current: 1, size: 20, startTime: '2026-03-01 00:00:00', endTime: '2026-03-31 23:59:59' })
  ok(both.options, { current: 1, size: 20, total: 0, records: [] })
  await settle()
})

test('重置：清空全部筛选 / 选择器 / 日期并回第 1 页', async () => {
  const page = await mountWithFirstPage([reviewRow()], 45)
  page.onChangeStatus({ detail: { value: 2 } })
  page.onChangeReviewType({ detail: { value: 1 } })
  page.onInputKeyword({ detail: { value: '晚风' } })
  page.onInputSpaceId({ detail: { value: '88' } })
  page.onInputSubmitter({ detail: { value: 'A-1024' } })
  page.onChangeStartDate({ detail: { value: '2026-03-01' } })
  page.onChangeEndDate({ detail: { value: '2026-03-31' } })
  page.onReset()
  const reset = takeHeld(LIST_PATH)
  assert.deepEqual(reset.data, { current: 1, size: 20 })
  assert.deepEqual(page.data.filters, { status: '', reviewType: '', keyword: '', spaceId: '', submittedByAmourId: '', startTime: '', endTime: '' })
  assert.equal(page.data.statusIndex, 0)
  assert.equal(page.data.reviewTypeIndex, 0)
  assert.equal(page.data.startDate, '')
  assert.equal(page.data.endDate, '')
  ok(reset.options, { current: 1, size: 20, total: 1, records: [reviewRow()] })
  await settle()
})

/* ================================ 刷新 / 分页 / 加载更多 ================================ */

test('刷新按钮：保持筛选条件与当前页；加载中再次刷新被忽略；下拉刷新可用并收起动画', async () => {
  const page = await mountWithFirstPage([reviewRow()], 45)
  page.onNextPage()
  const next = takeHeld(LIST_PATH)
  ok(next.options, { current: 2, size: 20, total: 45, records: [reviewRow()] })
  await settle()
  page.onChangeStatus({ detail: { value: 1 } })
  page.onInputKeyword({ detail: { value: '晚风' } })

  const refreshing = page.onRefreshList()
  const refresh = takeHeld(LIST_PATH)
  assert.deepEqual(refresh.data, { current: 2, size: 20, status: 'PENDING', keyword: '晚风' })
  // 加载中再次刷新 / 下一页 / 加载更多都被禁用。
  page.onRefreshList()
  page.onNextPage()
  page.onLoadMore()
  assert.equal(heldCount(LIST_PATH), 0, '加载中禁用重复刷新与翻页')
  ok(refresh.options, { current: 2, size: 20, total: 45, records: [reviewRow({ submissionId: 5003 })] })
  await refreshing
  assert.equal(page.data.current, 2)
  assert.equal(page.data.rows[0].submissionId, 5003)
  assert.equal(page.data.filters.status, 'PENDING')

  // 下拉刷新：同样保持条件与当前页，结束后 refresherTriggered=false。
  const pull = page.onRefresherRefresh()
  assert.equal(page.data.refresherTriggered, true)
  const pullReq = takeHeld(LIST_PATH)
  assert.deepEqual(pullReq.data, { current: 2, size: 20, status: 'PENDING', keyword: '晚风' })
  ok(pullReq.options, { current: 2, size: 20, total: 45, records: [reviewRow({ submissionId: 5004 })] })
  await pull
  assert.equal(page.data.refresherTriggered, false)
  assert.equal(page.data.rows[0].submissionId, 5004)
})

test('分页：上一页 / 下一页保持条件，正确计算 hasPrev / hasNext / totalPages；越界被忽略', async () => {
  const page = await mountWithFirstPage([reviewRow()], 45)
  assert.equal(page.data.totalPages, 3)
  assert.equal(page.data.hasPrev, false)
  assert.equal(page.data.hasNext, true)
  page.onPrevPage()
  assert.equal(heldCount(LIST_PATH), 0, '第 1 页不能再往前')

  page.onChangeStatus({ detail: { value: 3 } })
  const paging = page.onNextPage()
  const second = takeHeld(LIST_PATH)
  assert.deepEqual(second.data, { current: 2, size: 20, status: 'PARTIALLY_APPROVED' })
  ok(second.options, { current: 2, size: 20, total: 45, records: [reviewRow()] })
  await paging
  assert.equal(page.data.current, 2)
  assert.equal(page.data.hasPrev, true)
  assert.equal(page.data.hasNext, true)
  assert.equal(page.data.totalPages, 3)

  page.onNextPage()
  const third = takeHeld(LIST_PATH)
  assert.equal(third.data.current, 3)
  ok(third.options, { current: 3, size: 20, total: 45, records: [reviewRow()] })
  await settle()
  assert.equal(page.data.current, 3)
  assert.equal(page.data.hasPrev, true)
  assert.equal(page.data.hasNext, false)
  assert.equal(page.data.canLoadMore, false)
  page.onNextPage()
  assert.equal(heldCount(LIST_PATH), 0, '最后一页不能再往后')

  page.onPrevPage()
  const back = takeHeld(LIST_PATH)
  assert.deepEqual(back.data, { current: 2, size: 20, status: 'PARTIALLY_APPROVED' })
  ok(back.options, { current: 2, size: 20, total: 45, records: [reviewRow()] })
  await settle()
  assert.equal(page.data.current, 2)
})

test('加载更多：追加下一页并保持条件；最后一页后不再提供；加载中禁用', async () => {
  const page = await mountWithFirstPage([reviewRow({ submissionId: 5001 })], 45)
  const loading = page.onLoadMore()
  const more = takeHeld(LIST_PATH)
  assert.deepEqual(more.data, { current: 2, size: 20 })
  page.onLoadMore()
  assert.equal(heldCount(LIST_PATH), 0, '加载更多期间禁用')
  ok(more.options, { current: 2, size: 20, total: 45, records: [reviewRow({ submissionId: 5002 }), reviewRow({ submissionId: 5003 })] })
  await loading
  assert.equal(page.data.rows.length, 3)
  assert.deepEqual(page.data.rows.map(r => r.submissionId), [5001, 5002, 5003])
  assert.equal(page.data.current, 2)
  assert.equal(page.data.total, 45)

  page.onLoadMore()
  const last = takeHeld(LIST_PATH)
  ok(last.options, { current: 3, size: 20, total: 45, records: [reviewRow({ submissionId: 5004 })] })
  await settle()
  assert.equal(page.data.rows.length, 4)
  assert.equal(page.data.current, 3)
  assert.equal(page.data.hasNext, false)
  assert.equal(page.data.canLoadMore, false)
  page.onLoadMore()
  assert.equal(heldCount(LIST_PATH), 0)
})

test('分页边界：当前页被筛选掉（记录为空但 total>0）→ 自动回退到最后一页重新拉取', async () => {
  const page = await mountWithFirstPage([reviewRow()], 45)
  page.onNextPage()
  const second = takeHeld(LIST_PATH)
  ok(second.options, { current: 2, size: 20, total: 45, records: [reviewRow()] })
  await settle()
  page.onNextPage()
  const third = takeHeld(LIST_PATH)
  assert.equal(third.data.current, 3)
  // 第 3 页记录为空、但 total 变为 21（只剩 2 页）。
  ok(third.options, { current: 3, size: 20, total: 21, records: [] })
  await settle()
  const retry = takeHeld(LIST_PATH)
  assert.equal(retry.data.current, 2)
  ok(retry.options, { current: 2, size: 20, total: 21, records: [reviewRow({ submissionId: 5010 })] })
  await settle()
  assert.equal(page.data.current, 2)
  assert.equal(page.data.total, 21)
  assert.equal(page.data.totalPages, 2)
  assert.equal(page.data.rows.length, 1)
  assert.equal(page.data.rows[0].submissionId, 5010)
  assert.equal(page.data.hasNext, false)
})

test('竞态：列表连续查询，过期响应与过期失败均被丢弃；旧失败不提前结束 loading', async () => {
  const page = await mountWithFirstPage([reviewRow({ submissionId: 5001 })], 1)
  page.onInputKeyword({ detail: { value: 'old' } })
  page.onQuery()
  const oldRequest = takeHeld(LIST_PATH)
  page.onInputKeyword({ detail: { value: 'new' } })
  page.onQuery()
  const newRequest = takeHeld(LIST_PATH)

  ok(newRequest.options, { current: 1, size: 20, total: 1, records: [reviewRow({ submissionId: 6002 })] })
  await settle()
  ok(oldRequest.options, { current: 1, size: 20, total: 1, records: [reviewRow({ submissionId: 5001 })] })
  await settle()
  assert.equal(page.data.loading, false)
  assert.equal(page.data.rows.length, 1)
  assert.equal(page.data.rows[0].submissionId, 6002)

  page.onRefreshList()
  const oldFail = takeHeld(LIST_PATH)
  page.onInputKeyword({ detail: { value: 'newer' } })
  page.onQuery()
  const newest = takeHeld(LIST_PATH)
  ok(newest.options, { current: 1, size: 20, total: 1, records: [reviewRow({ submissionId: 6003 })] })
  await settle()
  bizError(oldFail.options, '旧的错误', 500)
  await settle()
  assert.equal(page.data.error, '')
  assert.equal(page.data.loading, false)
  assert.equal(page.data.rows.length, 1)
  assert.equal(page.data.rows[0].submissionId, 6003)

  page.onRefreshList()
  const pendingOld = takeHeld(LIST_PATH)
  page.onInputKeyword({ detail: { value: 'latest' } })
  page.onQuery()
  const last = takeHeld(LIST_PATH)
  networkFail(pendingOld.options)
  await settle()
  assert.equal(page.data.loading, true, '旧请求的失败不能提前结束加载态')
  assert.equal(page.data.error, '')
  assert.equal(page.data.rows[0].submissionId, 6003, '旧失败不能清空当前数据')
  ok(last.options, { current: 1, size: 20, total: 1, records: [reviewRow({ submissionId: 6004 })] })
  await settle()
  assert.equal(page.data.loading, false)
  assert.equal(page.data.rows[0].submissionId, 6004)
})

/* ================================ 详情 ================================ */

test('详情：点击列表项 → POST detail {submissionId}，展示核心字段 / 审核项 / 差异 / 图片 / 已发布 / 历史', async () => {
  const page = await mountWithFirstPage([reviewRow()], 1)
  page.onOpenDetail({ currentTarget: { dataset: { id: 5001 } } })
  assert.equal(page.data.detailVisible, true)
  assert.equal(page.data.detailLoading, true)
  assert.equal(page.data.detail, null)
  const detailReq = takeHeld(DETAIL_PATH)
  assert.equal(detailReq.options.method, 'POST')
  assert.deepEqual(detailReq.data, { submissionId: 5001 })
  assert.equal(page.data.detailTargetId, 5001)

  ok(detailReq.options, reviewDetail())
  await settle()
  assert.equal(page.data.detailLoading, false)
  assert.equal(page.data.detailError, '')
  const detail = page.data.detail
  assert.equal(detail.statusText, '待审核')
  assert.equal(detail.reviewTypeText, '公开内容修改')
  assert.equal(detail.changeSummaryText, '更新 1 篇故事、新增 1 张照片')
  assert.equal(detail.submittedAtText, '2026-03-01 10:00:00')
  assert.equal(detail.handledInfoText, '尚未处理')
  assert.equal(detail.spaceNameText, '晚风与橘子')
  assert.equal(detail.spaceCodeText, 'SP-0088')
  assert.equal(detail.visibilityText, '公开')
  assert.equal(detail.spaceStatusText, '正常')
  assert.equal(detail.descriptionText, '记录我们的第 1000 天')
  assert.equal(detail.membersText, '小晚 · 橘子')
  assert.equal(detail.publishedCountsText, '故事 3 · 照片 12 · 纪念日 2')
  assert.equal(detail.itemCount, 4)
  assert.equal(detail.pendingItemCount, 2)
  assert.equal(detail.approvedItemCount, 1)
  assert.equal(detail.rejectedItemCount, 1)
  assert.equal(detail.reviewItems.length, 4)
  assert.equal(detail.reviewItems[0].titleText, '海边的日落')
  assert.equal(detail.reviewItems[0].changedFields.length, 2)
  assert.equal(detail.reviewItems[0].changedFields[0].beforeText, '海边日落')
  assert.equal(detail.reviewItems[0].changedFields[0].afterText, '海边的日落')
  assert.equal(detail.reviewItems[0].beforeImages[0].src, 'https://cdn.example.com/before-1.jpg')
  assert.equal(detail.reviewItems[0].afterImages.length, 2)
  assert.equal(detail.reviewItems[1].beforeImages.length, 0)
  assert.equal(detail.reviewItems[1].afterImages[0].src, 'https://cdn.example.com/new-photo.jpg')
  assert.equal(detail.reviewItems[3].rejectReasonText, '简介包含联系方式')
  assert.equal(detail.publishedItemCount, 2)
  assert.equal(detail.publishedItems[0].titleText, '海边日落')
  assert.equal(detail.history.length, 2)
  assert.equal(detail.history[1].rejectReasonText, '照片不清晰')
  assert.equal(detail.canProcess, true)
  assert.equal(detail.reviewItems[0].canAct, true)
  assert.equal(detail.reviewItems[2].canAct, false)
  assert.equal(detail.reviewItems[3].canAct, false)
})

test('详情：图片预览调用 wx.previewImage（分组、当前下标、非法下标回退 0）', async () => {
  const page = await mountWithFirstPage([reviewRow()], 1)
  await openDetailOn(page)
  page.onPreviewImage({ currentTarget: { dataset: { itemIndex: 0, group: 'after', imageIndex: 1 } } })
  assert.equal(previews.length, 1)
  assert.deepEqual(previews[0].urls, ['/uploads/after-1.jpg', 'https://cdn.example.com/after-2.jpg'])
  assert.equal(previews[0].current, 'https://cdn.example.com/after-2.jpg')
  page.onPreviewImage({ currentTarget: { dataset: { itemIndex: 0, group: 'before', imageIndex: 9 } } })
  assert.equal(previews[1].current, 'https://cdn.example.com/before-1.jpg')
  // 无图片的项 / 非法下标：不调用、不抛错。
  page.onPreviewImage({ currentTarget: { dataset: { itemIndex: 1, group: 'before', imageIndex: 0 } } })
  page.onPreviewImage({ currentTarget: { dataset: { itemIndex: 99, group: 'after', imageIndex: 0 } } })
  assert.equal(previews.length, 2)
})

test('详情空值：缺失字段退化为 — / 默认文案，canProcess=false', async () => {
  const page = await mountWithFirstPage([reviewRow()], 1)
  page.onOpenDetail({ currentTarget: { dataset: { id: 5009 } } })
  const req = takeHeld(DETAIL_PATH)
  ok(req.options, { submissionId: 5009, spaceId: 5009, status: 'WITHDRAWN', statusText: '已撤回' })
  await settle()
  const detail = page.data.detail
  assert.equal(detail.statusText, '已撤回')
  assert.equal(detail.spaceNameText, '未知空间')
  assert.equal(detail.spaceIdText, '5009')
  assert.equal(detail.spaceCodeText, '—')
  assert.equal(detail.visibilityText, '私密')
  assert.equal(detail.descriptionText, '暂无空间简介')
  assert.equal(detail.submittedAtText, '—')
  assert.equal(detail.handledInfoText, '尚未处理')
  assert.equal(detail.membersText, '—')
  assert.equal(detail.publishedCountsText, '故事 0 · 照片 0 · 纪念日 0')
  assert.equal(detail.reviewItems.length, 0)
  assert.equal(detail.publishedItems.length, 0)
  assert.equal(detail.history.length, 0)
  assert.equal(detail.canProcess, false)
  assert.equal(detail.isPending, false)
})

test('详情失败：展示后端 message 并可重试；重试成功后恢复', async () => {
  const page = await mountWithFirstPage([reviewRow()], 1)
  page.onOpenDetail({ currentTarget: { dataset: { id: 5001 } } })
  const req = takeHeld(DETAIL_PATH)
  bizError(req.options, '审核提交不存在', 500)
  await settle()
  assert.equal(page.data.detailVisible, true)
  assert.equal(page.data.detailLoading, false)
  assert.equal(page.data.detail, null)
  assert.equal(page.data.detailError, '审核提交不存在')

  const retry = page.onDetailRetry()
  const retryReq = takeHeld(DETAIL_PATH)
  assert.deepEqual(retryReq.data, { submissionId: 5001 })
  ok(retryReq.options, reviewDetail())
  await retry
  assert.equal(page.data.detailError, '')
  assert.equal(page.data.detailLoading, false)
  assert.equal(page.data.detail.statusText, '待审核')
})

test('详情网络失败：回退文案；403 显示无权限；关闭详情后错误清空', async () => {
  const page = await mountWithFirstPage([reviewRow()], 1)
  page.onOpenDetail({ currentTarget: { dataset: { id: 5001 } } })
  const req = takeHeld(DETAIL_PATH)
  networkFail(req.options)
  await settle()
  assert.equal(page.data.detail, null)
  assert.ok(page.data.detailError.length > 0)

  page.onDetailRetry()
  const forbidden = takeHeld(DETAIL_PATH)
  bizError(forbidden.options, '无权限查看该审核详情', 403, '40300')
  await settle()
  assert.equal(page.data.detailError, '没有权限执行该操作')

  page.onCloseDetail()
  assert.equal(page.data.detailVisible, false)
  assert.equal(page.data.detailError, '')
  assert.equal(page.data.detail, null)
  assert.equal(page.data.detailLoading, false)
})

test('详情：无 id / 非法 id 的点击不请求；关闭详情保持列表条件 / 页码 / 数据', async () => {
  const page = await mountWithFirstPage([reviewRow()], 45)
  page.onQuery()
  const q = takeHeld(LIST_PATH)
  ok(q.options, { current: 1, size: 20, total: 45, records: [reviewRow()] })
  await settle()
  page.onNextPage()
  const p2 = takeHeld(LIST_PATH)
  ok(p2.options, { current: 2, size: 20, total: 45, records: [reviewRow({ submissionId: 5005 })] })
  await settle()
  page.onChangeStatus({ detail: { value: 1 } })
  page.onInputKeyword({ detail: { value: '晚风' } })

  page.onOpenDetail({ currentTarget: { dataset: {} } })
  page.onOpenDetail({ currentTarget: { dataset: { id: 'abc' } } })
  page.onOpenDetail({ currentTarget: { dataset: { id: 0 } } })
  page.onOpenDetail({ currentTarget: { dataset: { id: -1 } } })
  page.onOpenDetail({ currentTarget: { dataset: { id: null } } })
  await settle()
  assert.equal(page.data.detailVisible, false)
  assert.equal(heldCount(DETAIL_PATH), 0)

  page.onOpenDetail({ currentTarget: { dataset: { id: 5005 } } })
  const detailReq = takeHeld(DETAIL_PATH)
  assert.deepEqual(detailReq.data, { submissionId: 5005 })
  ok(detailReq.options, reviewDetail({ submissionId: 5005 }))
  await settle()
  page.onCloseDetail()
  assert.equal(page.data.detailVisible, false)
  assert.equal(page.data.rows.length, 1)
  assert.equal(page.data.current, 2)
  assert.equal(page.data.total, 45)
  assert.equal(page.data.filters.status, 'PENDING')
  assert.equal(page.data.filters.keyword, '晚风')
})

test('详情竞态：快速切换不同提交，旧响应 / 旧失败不覆盖新详情；关闭后旧响应到达不重新打开；下拉刷新详情', async () => {
  const page = await mountWithFirstPage([reviewRow()], 1)
  page.onOpenDetail({ currentTarget: { dataset: { id: 5001 } } })
  const first = takeHeld(DETAIL_PATH)
  page.onOpenDetail({ currentTarget: { dataset: { id: 5002 } } })
  const second = takeHeld(DETAIL_PATH)
  ok(second.options, reviewDetail({ submissionId: 5002, space: { ...reviewDetail().space, spaceName: '新的空间' } }))
  await settle()
  assert.equal(page.data.detail.spaceNameText, '新的空间')
  ok(first.options, reviewDetail({ submissionId: 5001, space: { ...reviewDetail().space, spaceName: '旧的空间' } }))
  await settle()
  assert.equal(page.data.detail.spaceNameText, '新的空间', '过期响应不能覆盖')
  assert.equal(page.data.detailLoading, false)

  // 旧失败也不能覆盖当前详情。
  page.onRefreshDetail()
  const stale = takeHeld(DETAIL_PATH)
  page.onOpenDetail({ currentTarget: { dataset: { id: 5003 } } })
  const latest = takeHeld(DETAIL_PATH)
  ok(latest.options, reviewDetail({ submissionId: 5003, space: { ...reviewDetail().space, spaceName: '最新空间' } }))
  await settle()
  bizError(stale.options, '旧详情失败', 500)
  await settle()
  assert.equal(page.data.detail.spaceNameText, '最新空间')
  assert.equal(page.data.detailError, '')
  assert.equal(page.data.detailLoading, false)

  // 关闭后旧响应到达不得重新写入详情。
  page.onOpenDetail({ currentTarget: { dataset: { id: 5004 } } })
  const late = takeHeld(DETAIL_PATH)
  page.onCloseDetail()
  ok(late.options, reviewDetail({ submissionId: 5004 }))
  await settle()
  assert.equal(page.data.detailVisible, false)
  assert.equal(page.data.detail, null)
  assert.equal(page.data.detailLoading, false)

  // 刷新详情：保留旧详情直到新响应到达；期间有 loading 标志。
  await openDetailOn(page, reviewDetail({ submissionId: 5006, changeSummary: '旧摘要' }), 5006)
  const refreshDetail = page.onRefreshDetail()
  const refreshHeld = takeHeld(DETAIL_PATH)
  assert.equal(refreshHeld.data.submissionId, 5006)
  assert.equal(page.data.detailLoading, true)
  assert.equal(page.data.detail.changeSummaryText, '旧摘要', '刷新时保留旧详情')
  ok(refreshHeld.options, reviewDetail({ submissionId: 5006, changeSummary: '新摘要' }))
  await refreshDetail
  assert.equal(page.data.detailLoading, false)
  assert.equal(page.data.detail.changeSummaryText, '新摘要')
  // 刷新失败：保留旧详情、给出刷新错误；再次刷新成功后清空。
  page.onRefreshDetail()
  const failRefresh = takeHeld(DETAIL_PATH)
  bizError(failRefresh.options, '刷新出错', 500)
  await settle()
  assert.equal(page.data.detail.changeSummaryText, '新摘要')
  assert.equal(page.data.detailError, '刷新出错')
})

/* ================================ 审核动作 ================================ */

/** 进入详情并准备提交动作的通用夹具。 */
async function openDetailReady(detailOverrides) {
  const page = await mountWithFirstPage([reviewRow()], 1)
  await openDetailOn(page, reviewDetail(detailOverrides))
  return page
}

test('整提交通过：可选备注（去空白）、POST /admin/space-review/approve {submissionId, reason}（仅两字段）', async () => {
  const page = await openDetailReady()
  page.onInputApproveReason({ detail: { value: '  内容符合规范，通过  ' } })
  toasts.length = 0
  const action = page.onApproveAll()
  assert.equal(page.data.processing, true, '提交期间 processing=true（按钮禁用）')
  assert.equal(page.data.processingKey, 'approve-all')
  const approve = takeHeld(APPROVE_PATH)
  assert.equal(approve.options.method, 'POST')
  assert.deepEqual(approve.data, { submissionId: 5001, reason: '内容符合规范，通过' })
  assert.equal(Object.keys(approve.data).sort().join(','), 'reason,submissionId')

  ok(approve.options, true)
  await settle()
  // 成功后：toast + 页面内提示 + 清空输入 + 并发重新拉取详情与列表（保持当前页）。
  assert.equal(toasts[toasts.length - 1], '已通过全部待审核变更，公开内容已更新')
  assert.equal(page.data.actionNotice, '已通过全部待审核变更，公开内容已更新')
  assert.equal(page.data.actionError, '')
  assert.equal(page.data.approveReason, '')
  const detailRefresh = takeHeld(DETAIL_PATH)
  const listRefresh = takeHeld(LIST_PATH)
  assert.deepEqual(detailRefresh.data, { submissionId: 5001 })
  assert.deepEqual(listRefresh.data, { current: 1, size: 20 })
  assert.equal(page.data.processing, true, '刷新完成前仍保持禁用')
  ok(detailRefresh.options, reviewDetail({ status: 'APPROVED', statusText: '已通过', handledByName: '平台管理员', handledAt: '2026-03-02 09:00:00', pendingItemCount: 0, approvedItemCount: 3 }))
  await settle()
  assert.equal(page.data.processing, true, '列表刷新未完成前不解禁')
  ok(listRefresh.options, { current: 1, size: 20, total: 1, records: [reviewRow({ status: 'APPROVED', statusText: '已通过' })] })
  await action
  assert.equal(page.data.processing, false)
  assert.equal(page.data.processingKey, '')
  assert.equal(page.data.detail.statusText, '已通过')
  assert.equal(page.data.detail.canProcess, false)
  assert.equal(page.data.rows[0].statusText, '已通过')
})

test('整提交通过：不填备注时 reason 为空串（由 t2 API 统一 trim 后随请求发送）', async () => {
  const page = await openDetailReady()
  const action = page.onApproveAll()
  const approve = takeHeld(APPROVE_PATH)
  assert.deepEqual(approve.data, { submissionId: 5001, reason: '' })
  ok(approve.options, true)
  await settle()
  const detailRefresh = takeHeld(DETAIL_PATH)
  const listRefresh = takeHeld(LIST_PATH)
  ok(detailRefresh.options, reviewDetail({ status: 'APPROVED', statusText: '已通过' }))
  ok(listRefresh.options, { current: 1, size: 20, total: 1, records: [reviewRow({ status: 'APPROVED', statusText: '已通过' })] })
  await action
  assert.equal(page.data.processing, false)
  assert.equal(page.data.actionNotice, '已通过全部待审核变更，公开内容已更新')
})

test('整提交驳回：原因必填 — 空白 / 未填 / 超 500 字 → toast 提示、不发请求、保留输入', async () => {
  const page = await openDetailReady()
  const before = requests.length
  let result = await page.onRejectAll()
  assert.equal(result, false)
  assert.equal(requests.length, before, '未填原因不发请求')
  assert.equal(toasts[toasts.length - 1], '请填写驳回原因')
  assert.equal(page.data.processing, false)

  page.onInputRejectReason({ detail: { value: '   \n\t  ' } })
  result = await page.onRejectAll()
  assert.equal(result, false)
  assert.equal(requests.length, before)
  assert.equal(toasts[toasts.length - 1], '请填写驳回原因')

  const tooLong = '字'.repeat(501)
  page.onInputRejectReason({ detail: { value: tooLong } })
  result = await page.onRejectAll()
  assert.equal(result, false)
  assert.equal(requests.length, before)
  assert.equal(toasts[toasts.length - 1], '驳回原因不能超过 500 字')
  assert.equal(page.data.rejectReason, tooLong, '校验失败保留输入')
})

test('整提交驳回：原因去首尾空白、≤500 字可提交；POST /admin/space-review/reject {submissionId, reason}（不带 itemType/itemId）', async () => {
  const page = await openDetailReady()
  const reason = `  请修改封面图\n${'字'.repeat(493)}  `
  page.onInputRejectReason({ detail: { value: reason } })
  toasts.length = 0
  const action = page.onRejectAll()
  assert.equal(page.data.processing, true)
  assert.equal(page.data.processingKey, 'reject-all')
  const reject = takeHeld(REJECT_PATH)
  assert.equal(reject.options.method, 'POST')
  assert.equal(reject.data.submissionId, 5001)
  assert.equal(reject.data.reason, reason.trim())
  assert.equal(reject.data.reason.length, 500)
  assert.equal(Object.keys(reject.data).sort().join(','), 'reason,submissionId', '整提交驳回不传 itemType / itemId')
  ok(reject.options, true)
  await settle()
  assert.equal(toasts[toasts.length - 1], '已驳回全部待审核变更，当前广场仍展示旧版本')
  assert.equal(page.data.actionNotice, '已驳回全部待审核变更，当前广场仍展示旧版本')
  assert.equal(page.data.rejectReason, '')
  const detailRefresh = takeHeld(DETAIL_PATH)
  const listRefresh = takeHeld(LIST_PATH)
  ok(detailRefresh.options, reviewDetail({ status: 'REJECTED', statusText: '已驳回', rejectReason: reason.trim(), handledByName: '平台管理员', handledAt: '2026-03-02 09:00:00', pendingItemCount: 0, rejectedItemCount: 3 }))
  ok(listRefresh.options, { current: 1, size: 20, total: 1, records: [reviewRow({ status: 'REJECTED', statusText: '已驳回', rejectReason: reason.trim() })] })
  await action
  assert.equal(page.data.processing, false)
  assert.equal(page.data.detail.statusText, '已驳回')
  assert.equal(page.data.detail.hasRejectReason, true)
  assert.equal(page.data.detail.rejectReasonText, reason.trim())
  assert.equal(page.data.detail.canProcess, false)
  assert.equal(page.data.rows[0].statusText, '已驳回')
})

test('项级通过：POST /admin/space-review/item/approve {submissionId, itemType, itemId, reason}，可选备注；其它项不受影响', async () => {
  const page = await openDetailReady()
  page.onInputApproveReason({ detail: { value: '  故事通过  ' } })
  toasts.length = 0
  const action = page.onApproveItem({ currentTarget: { dataset: { index: 0 } } })
  assert.equal(page.data.processing, true)
  assert.equal(page.data.processingKey, 'approve-item:STORY:301')
  const approve = takeHeld(ITEM_APPROVE_PATH)
  assert.equal(approve.options.method, 'POST')
  assert.deepEqual(approve.data, { submissionId: 5001, itemType: 'STORY', itemId: 301, reason: '故事通过' })
  assert.equal(Object.keys(approve.data).sort().join(','), 'itemId,itemType,reason,submissionId')
  ok(approve.options, true)
  await settle()
  assert.equal(toasts[toasts.length - 1], '已通过此项审核')
  assert.equal(page.data.actionNotice, '已通过此项审核')
  assert.equal(page.data.approveReason, '')
  assert.equal(page.data.rejectReason, '')
  const detailRefresh = takeHeld(DETAIL_PATH)
  const listRefresh = takeHeld(LIST_PATH)
  ok(detailRefresh.options, reviewDetail())
  ok(listRefresh.options, { current: 1, size: 20, total: 1, records: [reviewRow()] })
  await action
  assert.equal(page.data.processing, false)
  assert.equal(page.data.processingKey, '')
})

test('项级通过：不填备注时 reason 为空串；itemId=0（空间信息 / 主页配置）也要正确传递', async () => {
  const page = await openDetailReady({
    reviewItems: [reviewItem({ itemType: 'SPACE', itemTypeText: '空间信息', itemId: 0, title: '空间简介' })],
  })
  const action = page.onApproveItem({ currentTarget: { dataset: { index: 0 } } })
  const approve = takeHeld(ITEM_APPROVE_PATH)
  assert.deepEqual(approve.data, { submissionId: 5001, itemType: 'SPACE', itemId: 0, reason: '' })
  ok(approve.options, true)
  await settle()
  const detailRefresh = takeHeld(DETAIL_PATH)
  const listRefresh = takeHeld(LIST_PATH)
  ok(detailRefresh.options, reviewDetail())
  ok(listRefresh.options, { current: 1, size: 20, total: 1, records: [reviewRow()] })
  await action
  assert.equal(page.data.processing, false)
})

test('项级驳回：原因必填（空白 / 超 500 字）→ 不发请求；合法原因去空白后提交 {submissionId, itemType, itemId, reason}', async () => {
  const page = await openDetailReady()
  const before = requests.length
  let result = await page.onRejectItem({ currentTarget: { dataset: { index: 1 } } })
  assert.equal(result, false)
  assert.equal(requests.length, before)
  assert.equal(toasts[toasts.length - 1], '请填写驳回原因')

  page.onInputRejectReason({ detail: { value: '   ' } })
  await page.onRejectItem({ currentTarget: { dataset: { index: 1 } } })
  assert.equal(requests.length, before)

  page.onInputRejectReason({ detail: { value: '字'.repeat(501) } })
  await page.onRejectItem({ currentTarget: { dataset: { index: 1 } } })
  assert.equal(requests.length, before)
  assert.equal(toasts[toasts.length - 1], '驳回原因不能超过 500 字')

  const longButValid = '字'.repeat(500)
  page.onInputRejectReason({ detail: { value: `  ${longButValid}  ` } })
  toasts.length = 0
  const action = page.onRejectItem({ currentTarget: { dataset: { index: 1 } } })
  assert.equal(page.data.processing, true)
  assert.equal(page.data.processingKey, 'reject-item:PHOTO:402')
  const reject = takeHeld(ITEM_REJECT_PATH)
  assert.equal(reject.options.method, 'POST')
  assert.deepEqual(reject.data, { submissionId: 5001, itemType: 'PHOTO', itemId: 402, reason: longButValid })
  assert.equal(Object.keys(reject.data).sort().join(','), 'itemId,itemType,reason,submissionId')
  ok(reject.options, true)
  await settle()
  assert.equal(toasts[toasts.length - 1], '已驳回此项')
  assert.equal(page.data.actionNotice, '已驳回此项')
  assert.equal(page.data.rejectReason, '')
  const detailRefresh = takeHeld(DETAIL_PATH)
  const listRefresh = takeHeld(LIST_PATH)
  ok(detailRefresh.options, reviewDetail())
  ok(listRefresh.options, { current: 1, size: 20, total: 1, records: [reviewRow()] })
  await action
  assert.equal(page.data.processing, false)
})

test('提交中禁用与防重复：处理中再次点击任何审核按钮均不再发请求', async () => {
  const page = await openDetailReady()
  page.onInputRejectReason({ detail: { value: '资料不完整' } })
  const action = page.onApproveAll()
  const approve = takeHeld(APPROVE_PATH)
  const before = requests.length
  assert.equal(page.data.processing, true)
  assert.equal(page.data.processingKey, 'approve-all')
  // 所有入口在 processing 期间都被忽略（不抛错、不请求）。
  assert.equal(await page.onApproveAll(), false)
  assert.equal(await page.onRejectAll(), false)
  assert.equal(await page.onApproveItem({ currentTarget: { dataset: { index: 0 } } }), false)
  assert.equal(await page.onRejectItem({ currentTarget: { dataset: { index: 0 } } }), false)
  assert.equal(requests.length, before, '重复点击不产生新请求')

  ok(approve.options, true)
  await settle()
  const detailRefresh = takeHeld(DETAIL_PATH)
  const listRefresh = takeHeld(LIST_PATH)
  // 刷新阶段仍处理中：再次点击也被忽略。
  assert.equal(await page.onApproveItem({ currentTarget: { dataset: { index: 0 } } }), false)
  assert.equal(requests.length, before + 2, '仅新增已发出的详情 + 列表刷新两个请求')
  ok(detailRefresh.options, reviewDetail({ status: 'APPROVED', statusText: '已通过', pendingItemCount: 0 }))
  ok(listRefresh.options, { current: 1, size: 20, total: 1, records: [reviewRow({ status: 'APPROVED', statusText: '已通过' })] })
  await action
  assert.equal(page.data.processing, false)
  assert.equal(page.data.processingKey, '')
  assert.equal(requests.filter(r => r.path === APPROVE_PATH).length, 1)
})

test('审核失败：展示后端 message、保留输入、不清空详情、可重试成功；后端错误码 20091 / 20079 给出刷新提示', async () => {
  const page = await openDetailReady()
  page.onInputRejectReason({ detail: { value: '原因保留' } })
  toasts.length = 0
  const failed = page.onRejectAll()
  const reject = takeHeld(REJECT_PATH)
  bizError(reject.options, '驳回原因涉及敏感信息，请调整后再提交', 500)
  assert.equal(await failed, false)
  assert.equal(page.data.processing, false)
  assert.equal(page.data.processingKey, '')
  assert.equal(page.data.actionError, '驳回原因涉及敏感信息，请调整后再提交')
  assert.equal(toasts[toasts.length - 1], '驳回原因涉及敏感信息，请调整后再提交')
  assert.equal(page.data.rejectReason, '原因保留', '失败后保留输入')
  assert.ok(page.data.detail, '失败不清空详情')
  assert.equal(page.data.detail.statusText, '待审核')
  assert.equal(page.data.actionNotice, '')
  // 失败不触发刷新。
  assert.equal(heldCount(DETAIL_PATH), 0)
  assert.equal(heldCount(LIST_PATH), 0)

  // 重试（同一原因）成功。
  const retried = page.onRejectAll()
  const retry = takeHeld(REJECT_PATH)
  assert.deepEqual(retry.data, { submissionId: 5001, reason: '原因保留' })
  ok(retry.options, true)
  await settle()
  assert.equal(page.data.actionError, '', '重试开始时清空旧错误')
  assert.equal(page.data.actionNotice, '已驳回全部待审核变更，当前广场仍展示旧版本')
  const detailRefresh = takeHeld(DETAIL_PATH)
  const listRefresh = takeHeld(LIST_PATH)
  ok(detailRefresh.options, reviewDetail({ status: 'REJECTED', statusText: '已驳回', rejectReason: '原因保留', pendingItemCount: 0 }))
  ok(listRefresh.options, { current: 1, size: 20, total: 1, records: [reviewRow()] })
  await retried
  assert.equal(page.data.processing, false)

  // 20091：审核项已被处理。
  const page2 = await openDetailReady()
  const stale = page2.onApproveItem({ currentTarget: { dataset: { index: 0 } } })
  const staleReq = takeHeld(ITEM_APPROVE_PATH)
  bizError(staleReq.options, '审核项已处理', 500, '20091')
  assert.equal(await stale, false)
  assert.equal(page2.data.actionError, '该审核项已被处理，请刷新后重试')
  assert.equal(toasts[toasts.length - 1], '该审核项已被处理，请刷新后重试')

  // 20079 / 20080 / 20081：后端 message + 请刷新详情后重试。
  const fresh = page2.onApproveAll()
  const conflict = takeHeld(APPROVE_PATH)
  bizError(conflict.options, '提交后空间内容又有新的编辑', 500, '20081')
  assert.equal(await fresh, false)
  assert.equal(page2.data.actionError, '提交后空间内容又有新的编辑，请刷新详情后重试')
  assert.equal(toasts[toasts.length - 1], '提交后空间内容又有新的编辑，请刷新详情后重试')
  assert.equal(page2.data.processing, false)
  assert.ok(page2.data.detail, '失败后详情仍在')
})

test('审核失败：网络失败回退文案；403 显示无权限；失败后仍可继续发起新的操作', async () => {
  const page = await openDetailReady()
  const failed = page.onApproveAll()
  const approve = takeHeld(APPROVE_PATH)
  networkFail(approve.options)
  assert.equal(await failed, false)
  assert.equal(page.data.processing, false)
  assert.ok(page.data.actionError.length > 0)
  assert.ok(toasts[toasts.length - 1].length > 0)
  assert.ok(page.data.detail)

  const forbidden = page.onApproveItem({ currentTarget: { dataset: { index: 0 } } })
  const forbidReq = takeHeld(ITEM_APPROVE_PATH)
  bizError(forbidReq.options, '无权执行该操作', 403, '40300')
  assert.equal(await forbidden, false)
  assert.equal(page.data.actionError, '没有权限执行该操作')
  assert.equal(page.data.processing, false)
  assert.ok(page.data.detail)
})

test('审核限制：仅 PENDING 提交 / PENDING 审核项可提交；越界下标、缺少 itemType / itemId 不发请求', async () => {
  // 非 PENDING 提交：任何整提交 / 项级动作都不发请求。
  const handled = await openDetailReady({ status: 'APPROVED', statusText: '已通过', handledByName: '平台管理员', handledAt: '2026-03-02 09:00:00', pendingItemCount: 0 })
  const before = requests.length
  assert.equal(await handled.onApproveAll(), false)
  assert.equal(await handled.onRejectAll(), false)
  assert.equal(await handled.onApproveItem({ currentTarget: { dataset: { index: 0 } } }), false)
  assert.equal(await handled.onRejectItem({ currentTarget: { dataset: { index: 0 } } }), false)
  assert.equal(requests.length, before, '非 PENDING 不发请求')

  // PENDING 提交但项已通过 / 已驳回 / 下标越界：不发请求。
  const page = await openDetailReady()
  page.onInputRejectReason({ detail: { value: '原因' } })
  const count = requests.length
  assert.equal(await page.onApproveItem({ currentTarget: { dataset: { index: 2 } } }), false)
  assert.equal(await page.onRejectItem({ currentTarget: { dataset: { index: 3 } } }), false)
  assert.equal(await page.onApproveItem({ currentTarget: { dataset: { index: 99 } } }), false)
  assert.equal(await page.onRejectItem({ currentTarget: { dataset: { index: -1 } } }), false)
  assert.equal(await page.onApproveItem({ currentTarget: { dataset: {} } }), false)
  assert.equal(requests.length, count, '非 PENDING 项不提交')
  assert.equal(heldCount(ITEM_APPROVE_PATH), 0)

  // 缺少 itemType / itemId 的审核项：拦截并提示。
  const broken = await openDetailReady({ reviewItems: [reviewItem({ itemId: null }), reviewItem({ itemType: '' })] })
  const brokenCount = requests.length
  await broken.onApproveItem({ currentTarget: { dataset: { index: 0 } } })
  await broken.onRejectItem({ currentTarget: { dataset: { index: 0 } } })
  await broken.onApproveItem({ currentTarget: { dataset: { index: 1 } } })
  assert.equal(requests.length, brokenCount)
  assert.equal(toasts[toasts.length - 1], '审核项缺少定位信息（itemType / itemId），无法提交')
  assert.equal(broken.data.processing, false)
})

test('审核成功后刷新：列表保持当前筛选与页码（第 2 页）；详情当前页被筛掉时重新拉取并落地最新状态', async () => {
  const page = await mountAdminPage()
  page.onChangeStatus({ detail: { value: 1 } })
  page.onQuery()
  const q = takeHeld(LIST_PATH)
  ok(q.options, { current: 1, size: 20, total: 25, records: [reviewRow(), reviewRow({ submissionId: 5002 })] })
  await settle()
  page.onNextPage()
  const p2 = takeHeld(LIST_PATH)
  ok(p2.options, { current: 2, size: 20, total: 25, records: [reviewRow({ submissionId: 5003 })] })
  await settle()
  page.onInputSpaceId({ detail: { value: '88' } })
  // 筛选是在第 2 页上改的但未点查询：刷新应沿用当前已生效的 payload（查询点下后回第 1 页）。
  page.onQuery()
  const filtered = takeHeld(LIST_PATH)
  assert.deepEqual(filtered.data, { current: 1, size: 20, status: 'PENDING', spaceId: 88 })
  ok(filtered.options, { current: 1, size: 20, total: 25, records: [reviewRow()] })
  await settle()
  page.onNextPage()
  const filtered2 = takeHeld(LIST_PATH)
  assert.deepEqual(filtered2.data, { current: 2, size: 20, status: 'PENDING', spaceId: 88 })
  ok(filtered2.options, { current: 2, size: 20, total: 25, records: [reviewRow({ submissionId: 5003 })] })
  await settle()
  assert.equal(page.data.current, 2)

  await openDetailOn(page, reviewDetail({ submissionId: 5003 }), 5003)
  page.onInputRejectReason({ detail: { value: '内容需调整' } })
  const action = page.onRejectAll()
  const reject = takeHeld(REJECT_PATH)
  assert.deepEqual(reject.data, { submissionId: 5003, reason: '内容需调整' })
  ok(reject.options, true)
  await settle()
  const detailRefresh = takeHeld(DETAIL_PATH)
  const listRefresh = takeHeld(LIST_PATH)
  assert.deepEqual(listRefresh.data, { current: 2, size: 20, status: 'PENDING', spaceId: 88 }, '刷新保持当前筛选与页码')
  ok(detailRefresh.options, reviewDetail({ submissionId: 5003, status: 'REJECTED', statusText: '已驳回', rejectReason: '内容需调整', pendingItemCount: 0 }))
  // 当前页（第 2 页）被筛掉：只剩 21 条（20 条在筛选中）→ 页面自动回退到第 2 页仍为空则回退；
  // 这里 total=20 表示第 2 页已不存在 → 回退到第 1 页重新拉取。
  ok(listRefresh.options, { current: 2, size: 20, total: 20, records: [] })
  await settle()
  const fallback = takeHeld(LIST_PATH)
  assert.deepEqual(fallback.data, { current: 1, size: 20, status: 'PENDING', spaceId: 88 })
  ok(fallback.options, { current: 1, size: 20, total: 20, records: [reviewRow({ submissionId: 5001 })] })
  await action
  assert.equal(page.data.processing, false)
  assert.equal(page.data.current, 1)
  assert.equal(page.data.total, 20)
  assert.equal(page.data.rows[0].submissionId, 5001)
  assert.equal(page.data.detail.statusText, '已驳回')
})

test('审核成功后刷新：详情已关闭时只刷新列表；详情先返回列表后返回也能落地；失败不清空成功反馈', async () => {
  const page = await openDetailReady()
  page.onInputApproveReason({ detail: { value: '通过' } })
  const action = page.onApproveAll()
  const approve = takeHeld(APPROVE_PATH)
  ok(approve.options, true)
  await settle()
  assert.equal(page.data.actionNotice, '已通过全部待审核变更，公开内容已更新')
  // 刷新请求已发出后关闭详情：详情晚到也不能重新打开详情。
  const detailRefresh = takeHeld(DETAIL_PATH)
  const listRefresh = takeHeld(LIST_PATH)
  page.onCloseDetail()
  ok(detailRefresh.options, reviewDetail({ status: 'APPROVED', statusText: '已通过' }))
  ok(listRefresh.options, { current: 1, size: 20, total: 1, records: [reviewRow({ status: 'APPROVED', statusText: '已通过' })] })
  await action
  assert.equal(page.data.detailVisible, false)
  assert.equal(page.data.detail, null)
  assert.equal(page.data.processing, false)
  assert.equal(page.data.rows[0].statusText, '已通过')

  // 列表刷新失败：列表显示错误态；成功反馈仍保留到下次操作。
  const page2 = await openDetailReady()
  const action2 = page2.onApproveAll()
  const approve2 = takeHeld(APPROVE_PATH)
  ok(approve2.options, true)
  await settle()
  assert.equal(page2.data.actionNotice, '已通过全部待审核变更，公开内容已更新')
  const detailRefresh2 = takeHeld(DETAIL_PATH)
  const listRefresh2 = takeHeld(LIST_PATH)
  ok(detailRefresh2.options, reviewDetail({ status: 'APPROVED', statusText: '已通过' }))
  bizError(listRefresh2.options, '列表刷新失败', 500)
  await action2
  assert.equal(page2.data.processing, false)
  assert.equal(page2.data.actionNotice, '已通过全部待审核变更，公开内容已更新', '成功反馈不因刷新失败被抹掉')
  assert.equal(page2.data.error, '列表刷新失败')
  assert.equal(page2.data.rows.length, 0, '与 Web 一致：列表加载失败清空旧数据')
  assert.equal(page2.data.detail.statusText, '已通过', '详情仍反映成功后的最新状态')

  // 详情刷新失败：保留旧详情 + 顶部刷新错误提示；toast 成功反馈已给出。
  const page3 = await openDetailReady()
  const action3 = page3.onApproveItem({ currentTarget: { dataset: { index: 0 } } })
  const approve3 = takeHeld(ITEM_APPROVE_PATH)
  ok(approve3.options, true)
  await settle()
  const detailRefresh3 = takeHeld(DETAIL_PATH)
  const listRefresh3 = takeHeld(LIST_PATH)
  networkFail(detailRefresh3.options)
  ok(listRefresh3.options, { current: 1, size: 20, total: 1, records: [reviewRow()] })
  await action3
  assert.equal(page3.data.processing, false)
  assert.ok(page3.data.detailError.length > 0)
  assert.ok(page3.data.detail, '详情刷新失败保留旧详情')
  assert.equal(page3.data.actionNotice, '已通过此项审核')
})

test('端到端按钮互斥：提交成功后再次进入已处理的提交，不再展示可操作标志', async () => {
  const page = await openDetailReady()
  page.onInputRejectReason({ detail: { value: '  不够清晰  ' } })
  const action = page.onRejectItem({ currentTarget: { dataset: { index: 0 } } })
  const reject = takeHeld(ITEM_REJECT_PATH)
  assert.deepEqual(reject.data, { submissionId: 5001, itemType: 'STORY', itemId: 301, reason: '不够清晰' })
  ok(reject.options, true)
  await settle()
  const detailRefresh = takeHeld(DETAIL_PATH)
  const listRefresh = takeHeld(LIST_PATH)
  const updatedItems = reviewDetail().reviewItems.map((it, idx) => (idx === 0 ? { ...it, itemStatus: 'REJECTED', itemStatusText: '已驳回', rejectReason: '不够清晰', handledAt: '2026-03-02 09:00:00' } : it))
  ok(detailRefresh.options, reviewDetail({ reviewItems: updatedItems, pendingItemCount: 1, rejectedItemCount: 2 }))
  ok(listRefresh.options, { current: 1, size: 20, total: 1, records: [reviewRow()] })
  await action
  assert.equal(page.data.detail.reviewItems[0].itemStatus, 'REJECTED')
  assert.equal(page.data.detail.reviewItems[0].rejectReasonText, '不够清晰')
  assert.equal(page.data.detail.reviewItems[0].canAct, false)
  assert.equal(page.data.detail.reviewItems[1].canAct, true)
  assert.equal(page.data.detail.canProcess, true)
  assert.equal(page.data.detail.pendingItemCount, 1)
})

test('全流程只访问审核相关 Web 同源接口（POST），无 unpublish / 其它管理接口', async () => {
  const page = await openDetailReady()
  page.onInputRejectReason({ detail: { value: '原因' } })
  const action = page.onRejectItem({ currentTarget: { dataset: { index: 0 } } })
  const reject = takeHeld(ITEM_REJECT_PATH)
  ok(reject.options, true)
  await settle()
  const detailRefresh = takeHeld(DETAIL_PATH)
  const listRefresh = takeHeld(LIST_PATH)
  ok(detailRefresh.options, reviewDetail())
  ok(listRefresh.options, { current: 1, size: 20, total: 1, records: [reviewRow()] })
  await action

  const apiPaths = ['/user/profile', '/space/status', LIST_PATH, DETAIL_PATH, ITEM_REJECT_PATH]
  const reviewPaths = requestPaths().filter(p => p.startsWith('/admin/'))
  assert.ok(reviewPaths.length > 0)
  reviewPaths.forEach((path) => {
    assert.ok(apiPaths.includes(path), `出现未预期的管理接口：${path}`)
  })
  assert.ok(!reviewPaths.some(p => /unpublish/.test(p)))
  requests.filter(r => r.path.startsWith('/admin/')).forEach((record) => {
    assert.equal(record.options.method, 'POST')
  })
})

/* ============================ 返回层级（逐级返回） ============================ */

test('iOS 审核详情压入真实页面栈，刷新由原列表处理，返回弹出详情页', async () => {
  const list = await mountWithFirstPage([reviewRow()], 1)
  let navigation
  wx.getDeviceInfo = () => ({ platform: 'ios' })
  wx.navigateTo = options => { navigation = options }
  list.onOpenDetail({ currentTarget: { dataset: { id: 5001 } } })
  assert.equal(navigation.url, '/pages/admin-space-review/index?detailId=5001')
  assert.equal(list.data.detailVisible, false)
  assert.equal(heldCount(DETAIL_PATH), 0)

  const detail = createPage()
  detail.getOpenerEventChannel = () => ({
    emit: name => navigation.events[name](),
  })
  const load = detail.onLoad({ detailId: '5001' })
  await settle()
  ok(takeHeld(DETAIL_PATH).options, reviewDetail())
  await load
  assert.equal(detail.data.nativeDetail, true)
  assert.equal(detail.data.containerVisible, false)
  assert.equal(heldCount(LIST_PATH), 0)
  const refresh = detail.onRefresherRefresh()
  ok(takeHeld(DETAIL_PATH).options, reviewDetail())
  await refresh
  assert.equal(heldCount(LIST_PATH), 1)
  ok(takeHeld(LIST_PATH).options, { total: 1, records: [reviewRow()] })
  detail.onNavBack()
  assert.deepEqual(navigations, [{ type: 'navigateBack', delta: 1, url: '' }])
  assert.equal(list.data.rows.length, 1)
})

test('返回层级结构：导航栏返回交给页面自定义（delta=0 + bind:back），详情态由 page-container 假页接管右滑 / 物理返回与离场过渡', () => {
  const wxml = readFileSync(WXML_FILE, 'utf8')
  assert.match(
    wxml,
    /<navigation-bar[^>]*back="\{\{true\}\}"[^>]*delta="\{\{0\}\}"[^>]*bind:back="onNavBack"/,
    '导航栏返回不能默认弹出一整页，需由 onNavBack 按详情 / 列表层级处理',
  )
  const containers = wxml.match(/<page-container[\s>]/g) || []
  assert.equal(containers.length, 1, '每页最多一个 page-container')
  assert.match(wxml, /<page-container[^>]*show="\{\{containerVisible\}\}"/, '仅详情打开时展示假页容器')
  assert.match(wxml, /<page-container[^>]*overlay="\{\{false\}\}"/, '不显示遮罩、不遮挡详情内容')
  assert.match(wxml, /<page-container[^>]*position="right"/, '详情从右侧滑入 / 滑出')
  assert.match(wxml, /<page-container[^>]*bind:beforeleave="onDetailBeforeLeave"/)
  assert.match(wxml, /<page-container[^>]*bind:afterleave="onDetailAfterLeave"/, '离场动画结束后收尾关闭态')
})

test('返回层级：审核详情打开时导航栏返回 / 右滑返回只关闭详情回到审核列表，列表态再次返回才退出本页', async () => {
  const page = await openDetailReady()
  assert.equal(page.data.detailVisible, true)
  assert.equal(page.data.containerVisible, true, '打开详情时展示右侧假页容器')
  navigations.length = 0

  // 右滑手势 / 安卓返回键被 page-container 接管：只关闭审核详情，留在当前菜单页（审核列表）。
  page.onDetailBeforeLeave()
  assert.equal(page.data.containerVisible, false)
  assert.equal(page.data.detailVisible, false)
  assert.equal(page.data.detail, null)
  assert.equal(page.data.detailTargetId, null)
  assert.equal(page.data.detailClosing, true, '离场期间用离开瞬间快照继续渲染')
  assert.equal(page.data.rows.length, 1, '列表数据与页码保持不变')
  assert.equal(page.data.current, 1)
  assert.equal(navigations.length, 0, '详情态返回不能离开空间审核页')
  // 容器离场动画结束后收尾关闭态。
  page.onDetailAfterLeave()
  assert.equal(page.data.detailClosing, false)
  assert.equal(page.data.detailClosingView, null)
  assert.equal(page.data.detailOffset, 0)

  // 导航栏返回同样先关闭详情。
  await openDetailOn(page, reviewDetail())
  page.onNavBack()
  assert.equal(page.data.detailVisible, false)
  assert.equal(page.data.rows.length, 1)
  assert.equal(navigations.length, 0)

  // 列表态返回才退出到上一级菜单（「我的」），只弹出一层。
  page.onNavBack()
  assert.deepEqual(navigations, [{ type: 'navigateBack', delta: 1, url: '' }])

  // 列表态下误触系统返回钩子不改变任何状态。
  page.onDetailBeforeLeave()
  assert.equal(page.data.detailVisible, false)
  assert.equal(navigations.length, 1)
})

test('返回层级：直达空间审核（页面栈仅本页）时，详情返回仍只关详情，列表态返回兜底回「我的」', async () => {
  const page = await mountWithFirstPage([reviewRow()], 1)
  currentPages = [{ route: PAGE_ROUTE }]
  await openDetailOn(page, reviewDetail())
  navigations.length = 0

  page.onDetailBeforeLeave()
  assert.equal(page.data.detailVisible, false)
  assert.equal(navigations.length, 0)

  page.onNavBack()
  assert.deepEqual(navigations, [{ type: 'reLaunch', url: '/pages/profile/profile' }])
})

/* ============================ 右滑返回跟手手势 ============================ */

test('右滑返回结构：列表层常驻 + 详情覆盖层，详情层以捕获阶段绑定跟手位移与触摸事件', () => {
  const wxml = readFileSync(WXML_FILE, 'utf8')
  assert.match(wxml, /class="page-stage"/)
  assert.match(wxml, /class="page-layer page-layer--list"/)
  assert.match(wxml, /class="page-layer page-layer--detail[^"]*"/)
  assert.match(wxml, /wx:if="\{\{pageReady && \(detailVisible \|\| detailClosing\)\}\}"/)
  assert.match(wxml, /<template name="space-review-detail-view">/)
  assert.match(wxml, /style="transform: translateX\(\{\{detailOffset\}\}px\);"/)
  // 必须用捕获阶段（capture-bind）：详情内容在 scroll-view 内，冒泡阶段的 touchmove 会被滚动容器先消费。
  assert.match(wxml, /capture-bind:touchstart="onDetailTouchStart"/)
  assert.match(wxml, /capture-bind:touchmove="onDetailTouchMove"/)
  assert.match(wxml, /capture-bind:touchend="onDetailTouchEnd"/)
  assert.match(wxml, /capture-bind:touchcancel="onDetailTouchCancel"/)
  assert.doesNotMatch(wxml, /duration="\{\{0\}\}"/)
  assert.doesNotMatch(wxml, /height:0;overflow:hidden/)
})

test('右滑返回手势：审核详情跟随手指位移；未达阈值回弹；达到阈值关闭并保留列表筛选、页码与数据', async () => {
  const page = await mountWithFirstPage([reviewRow()], 45)
  page.onChangeStatus({ detail: { value: 1 } })
  page.onQuery()
  ok(takeHeld(LIST_PATH).options, { current: 1, size: 20, total: 45, records: [reviewRow()] })
  await settle()
  page.onNextPage()
  ok(takeHeld(LIST_PATH).options, { current: 2, size: 20, total: 45, records: [reviewRow({ submissionId: 5005 })] })
  await settle()
  await openDetailOn(page, reviewDetail({ submissionId: 5005 }), 5005)
  navigations.length = 0

  // 跟手位移
  page.onDetailTouchStart({ touches: [{ clientX: 20, clientY: 200 }], timeStamp: 1000 })
  // iOS / page-container 可能在手指松开前触发 beforeleave，活动手势仍由 touchend 判定。
  page.onDetailBeforeLeave()
  assert.equal(page.data.detailVisible, true)
  assert.equal(page.data.containerVisible, true)
  page.onDetailTouchMove({ touches: [{ clientX: 70, clientY: 202 }], timeStamp: 1200 })
  assert.equal(page.data.detailOffset, 50)
  assert.equal(page.data.detailTransition, false)
  page.onDetailBeforeLeave()
  assert.equal(page.data.detailVisible, true)
  assert.equal(page.data.detailOffset, 50)

  // 未达阈值：回弹复位
  page.onDetailTouchEnd({ changedTouches: [{ clientX: 70, clientY: 202 }], timeStamp: 1300 })
  assert.equal(page.data.detailOffset, 0)
  assert.equal(page.data.detailVisible, true)
  assert.equal(page.data.detailClosing, false)

  // 达到距离阈值：关闭审核详情，停留在审核列表并保留筛选 / 页码 / 数据
  page.onDetailTouchStart({ touches: [{ clientX: 20, clientY: 200 }], timeStamp: 2000 })
  page.onDetailTouchMove({ touches: [{ clientX: 170, clientY: 200 }], timeStamp: 2200 })
  assert.equal(page.data.detailOffset, 150)
  page.onDetailBeforeLeave()
  assert.equal(page.data.detailVisible, true, '到达组件离场事件时仍由手指控制，等待 touchend 判定')
  assert.equal(page.data.detailOffset, 150)
  page.onDetailTouchEnd({ changedTouches: [{ clientX: 170, clientY: 200 }], timeStamp: 2300 })
  assert.equal(page.data.detailVisible, false)
  assert.equal(page.data.detail, null)
  assert.equal(page.data.detailTargetId, null)
  assert.equal(page.data.detailClosing, true)
  assert.equal(page.data.containerVisible, true, '跟手滑出阶段由详情层接管位移，假页容器保持展示')
  assert.equal(page.data.detailClosingView.detail.submissionId, 5005)
  assert.equal(page.data.rows.length, 1)
  assert.equal(page.data.rows[0].submissionId, 5005)
  assert.equal(page.data.current, 2)
  assert.equal(page.data.total, 45)
  assert.equal(page.data.filters.status, 'PENDING')
  assert.equal(navigations.length, 0)
})

test('右滑返回跟手态：确认横向右滑后进入 drag 态（解除入场动画），重新打开详情时复位', async () => {
  const page = await mountWithFirstPage([reviewRow()], 1)
  await openDetailOn(page, reviewDetail())

  assert.equal(page.data.detailDragging, false)
  page.onDetailTouchStart({ touches: [{ clientX: 20, clientY: 200 }], timeStamp: 1000 })
  assert.equal(page.data.detailDragging, false)
  page.onDetailTouchMove({ touches: [{ clientX: 24, clientY: 201 }], timeStamp: 1100 })
  assert.equal(page.data.detailDragging, false, '未超过方向锁阈值不打断入场动画')

  page.onDetailTouchMove({ touches: [{ clientX: 60, clientY: 201 }], timeStamp: 1200 })
  assert.equal(page.data.detailDragging, true)
  assert.equal(page.data.detailOffset, 40)
  assert.equal(page.data.detailTransition, false)

  // 松手回弹：drag 态保持置位，避免回弹后重播入场动画。
  page.onDetailTouchEnd({ changedTouches: [{ clientX: 60, clientY: 201 }], timeStamp: 1300 })
  assert.equal(page.data.detailOffset, 0)
  assert.equal(page.data.detailDragging, true)

  page.onCloseDetail()
  await openDetailOn(page, reviewDetail())
  assert.equal(page.data.detailDragging, false)
})
