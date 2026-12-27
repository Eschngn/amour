import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'

/**
 * 管理员「空间管理」页面（查询 + 恋爱广场开关写操作）页面级测试。
 *
 * 用最小的小程序运行时桩（wx / Page / getApp）加载真实页面定义与真实的基础层
 * （guardPageReady / session-state / auth / request / admin-space API），覆盖：
 * - 页面结构：自定义 navigation-bar、无 bottom-nav、wx:for 与 wx:if 不同元素、
 *   WXML 事件处理器均有定义、查询接口 + 唯一写接口边界（无人工恢复 / 广场排序写入口）；
 * - 恋爱广场开关：加载成功 / 失败、确认弹窗取消不发写请求、切换成功刷新与失败提示；
 * - 空间列表：筛选 payload（keyword / status 0..6 / visibility 0..1）、分页与加载更多、
 *   空态、错误 + 重试、刷新保持筛选、重置、过期响应丢弃；
 * - onLoad 守卫：非管理员静默拦截回「我的」、未登录走登录引导、不放行不发请求；
 * - 空间列表：筛选 payload（keyword / status 0..6 / visibility 0..1）、分页与加载更多、
 *   空态、错误 + 重试、刷新保持筛选、重置、过期响应丢弃；
 * - 空间详情：同页子视图、加载 / 错误重试 / 分组 tab、概览 / 成员 / 邀请 / 内容索引 /
 *   生命周期与恢复 / 解绑摘要、空值回退 —、切换竞态；
 * - 留档视图：按需加载与视图切换、keyword / restored 筛选、分页、错误重试、竞态；
 * - 留档详情：字段 / 完整性 / 冲突 / 成员 / 生命周期、已恢复与空数据回退、错误重试与竞态。
 *
 * 允许调用四个 Web 同源查询接口：
 * /admin/space/list、/admin/space/detail、/admin/space/archive/list、/admin/space/archive/detail，
 * 以及本页唯一写操作对应的开关查询 / 写入接口：
 * /admin/space/plaza-switch/query、/admin/space/plaza-switch/update。
 */

const storage = new Map()
const requests = []
const held = []
const routes = new Map()
const navigations = []
const toasts = []
const modals = []
let modalConfirm = true
let pageOptions = null
/** 模拟真实页面栈：默认停留在「我的」→ 空间管理；可临时替换以覆盖栈底直达场景。 */
let currentPages = [
  { route: 'pages/profile/profile' },
  { route: 'pages/admin-space/index' },
]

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
    showModal(options) {
      modals.push(options)
      if (options && typeof options.success === 'function') {
        options.success({ confirm: modalConfirm, cancel: !modalConfirm })
      }
    },
    reLaunch(options) {
      navigations.push({ type: 'reLaunch', url: options.url })
      if (options.success) options.success()
    },
    navigateTo(options) {
      navigations.push({ type: 'navigateTo', url: options.url })
      if (options.success) options.success()
      if (options.complete) options.complete()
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
  }
  globalThis.getApp = () => ({ globalData: {} })
  globalThis.getCurrentPages = () => currentPages
}

installWx()
globalThis.Page = options => {
  pageOptions = options
}

await import('../miniprogram/pages/admin-space/index.js')
const auth = await import('../miniprogram/utils/auth.js')
const sessionState = await import('../miniprogram/utils/session-state.js')
const spaceApi = await import('../miniprogram/api/admin-space.ts')
const plazaSwitch = (await import('../miniprogram/utils/plaza-switch.js')).default

const PAGE_FILE = new URL('../miniprogram/pages/admin-space/index.js', import.meta.url)
const WXML_FILE = new URL('../miniprogram/pages/admin-space/index.wxml', import.meta.url)
const JSON_FILE = new URL('../miniprogram/pages/admin-space/index.json', import.meta.url)
const API_FILE = new URL('../miniprogram/api/admin-space.ts', import.meta.url)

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
const DETAIL_BOUNCE_WAIT = 280
async function settle() {
  await flush()
  await flush()
}

/** 成功业务响应：{ statusCode: 200, data: { success: true, data } }。 */
function ok(options, data) {
  options.success({ statusCode: 200, data: { success: true, data } })
}

/** 业务失败响应（非网关 5xx，带 success 字段，请求层按业务错误抛 ApiError）。 */
function bizError(options, message = '服务异常', statusCode = 500) {
  options.success({ statusCode, data: { success: false, message, errorCode: String(statusCode) } })
}

/** 传输层失败：触发 request.js 的 NetworkError。 */
function networkFail(options, errMsg = 'request:fail timeout') {
  options.fail({ errMsg })
}

function takeHeld(path) {
  const record = held.find(item => item.path === path && !item.taken)
  assert.ok(record, `期望存在挂起请求：${path}`)
  record.taken = true
  return record
}

function heldCount(path) {
  return held.filter(record => record.path === path && !record.taken).length
}

function adminRequests() {
  return requests.filter(record => record.path.startsWith('/admin/'))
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

/** 以管理员会话加载页面：守卫真实走 auth → /user/profile → /space/status → guardPageReady。 */
async function mountAdminPage() {
  seedStorage()
  routeOk('/user/profile', ADMIN_PROFILE)
  routeOk('/space/status', null)
  const page = createPage()
  await page.onLoad({})
  return page
}

function pick(source, keys) {
  const result = {}
  keys.forEach((key) => {
    result[key] = source[key]
  })
  return result
}

function kv(fields) {
  const result = {}
  fields.forEach((field) => {
    result[field.label] = field.value
  })
  return result
}

/* ============================ 数据夹具（对齐后端 VO） ============================ */

function member(overrides = {}) {
  return {
    memberRole: 1,
    roleText: '创建者',
    amourId: 'A001',
    displayName: '阿星',
    avatar: 'https://img.example.com/a001.png',
    status: 1,
    statusText: '正常',
    joinedAt: '2026-01-01 10:00:00',
    leftAt: null,
    ...overrides,
  }
}

function contentItem(overrides = {}) {
  return {
    contentType: 'story',
    contentTypeText: '故事',
    contentId: 1,
    title: '初见',
    visibility: 1,
    visibilityText: '公开',
    deleted: false,
    authorAmourId: 'A001',
    authorName: '阿星',
    updateTime: '2025-06-01 10:00:00',
    ...overrides,
  }
}

function spaceRow(overrides = {}) {
  return {
    spaceId: 101,
    spaceCode: 'SP-101',
    spaceName: '星河小筑',
    status: 1,
    statusText: '正常',
    visibility: 1,
    visibilityText: '公开',
    deletedAt: null,
    publicAt: '2026-01-10 10:00:00',
    archivedAt: null,
    createTime: '2026-01-01 10:00:00',
    updateTime: '2026-04-01 09:00:00',
    members: [
      member(),
      member({
        memberRole: 2,
        roleText: '另一半',
        amourId: 'A002',
        displayName: '阿河',
        avatar: '',
        status: 2,
        statusText: '已退出',
        joinedAt: '2026-01-02 10:00:00',
        leftAt: '2026-03-01 10:00:00',
      }),
    ],
    memberCount: 2,
    activeMemberCount: 1,
    storyCount: 3,
    photoCount: 4,
    messageCount: 5,
    anniversaryCount: 2,
    contentCount: 14,
    restorable: false,
    restoreBlockReason: '双方尚未完成恢复确认',
    conflictSpaceCount: 1,
    autoClosableConflictSpaceCount: 1,
    review: {
      pending: true,
      submissionId: 33,
      reviewType: 'PUBLIC',
      reviewTypeText: '公开内容审核',
      pendingItemCount: 2,
      lastReviewStatus: 'REJECTED',
      lastReviewStatusText: '已驳回',
      lastReviewAt: '2026-04-01 09:00:00',
      rejectReason: '含敏感图片',
    },
    ...overrides,
  }
}

function spaceDetail(overrides = {}) {
  return {
    spaceId: 201,
    spaceCode: 'SP-201',
    spaceName: '旧时光',
    description: '我们的故事',
    coverImage: 'https://img.example.com/cover.png',
    status: 5,
    statusText: '双方已解绑',
    visibility: 0,
    visibilityText: '私密',
    loveStartTime: '2025-05-20 20:00:00',
    publicAt: null,
    archivedAt: '2026-02-01 00:00:00',
    deleteAfter: null,
    deletedAt: '2026-02-02 00:00:00',
    createTime: '2025-05-01 08:00:00',
    updateTime: '2026-02-02 09:00:00',
    memberCount: 2,
    activeMemberCount: 0,
    storyCount: 6,
    photoCount: 7,
    messageCount: 8,
    anniversaryCount: 9,
    publicStoryCount: 1,
    publicPhotoCount: 1,
    publicAnniversaryCount: 0,
    contentCount: 30,
    members: [
      member(),
      member({
        memberRole: 2,
        roleText: '另一半',
        amourId: 'A002',
        displayName: '阿河',
        avatar: '',
        status: 2,
        statusText: '已退出',
        joinedAt: '2026-01-02 10:00:00',
        leftAt: '2026-03-01 10:00:00',
      }),
    ],
    invitations: [
      {
        invitationId: 1,
        inviterAmourId: 'A001',
        inviterName: '阿星',
        inviteeAmourId: '',
        inviteeName: '阿河',
        status: 2,
        statusText: '已接受',
        expiresAt: '2026-01-05 10:00:00',
        acceptedAt: '2026-01-02 10:00:00',
        createTime: '2026-01-01 10:00:00',
        tokenMasked: 'tok_****1234',
      },
      {
        invitationId: 2,
        inviterName: '',
        inviteeName: '',
        statusText: '',
        expiresAt: null,
        acceptedAt: null,
        tokenMasked: '',
      },
    ],
    timeline: [
      { eventType: 'CREATE', time: '2025-05-01 08:00:00', title: '空间创建', description: '阿星创建了空间' },
      { eventType: 'UNBIND', time: '2026-02-02 00:00:00', title: '双方解绑', description: '' },
    ],
    stories: [
      contentItem(),
      contentItem({
        contentId: 2,
        title: '',
        visibility: 2,
        visibilityText: '仅自己',
        deleted: true,
        authorName: '',
        updateTime: '',
      }),
    ],
    photos: [
      contentItem({
        contentType: 'photo',
        contentTypeText: '照片',
        contentId: 11,
        title: '海边合影',
        visibility: 0,
        visibilityText: '私密',
        authorName: '阿河',
        updateTime: '2025-07-01 10:00:00',
      }),
    ],
    messages: [],
    anniversaries: [
      contentItem({
        contentType: 'anniversary',
        contentTypeText: '纪念日',
        contentId: 21,
        title: '一周年',
        visibility: 1,
        visibilityText: '公开',
        updateTime: '2026-05-20 20:00:00',
      }),
    ],
    unbind: {
      pending: false,
      requestId: 9,
      status: 2,
      statusText: '已同意',
      requesterAmourId: 'A001',
      requesterName: '阿星',
      requestedAt: '2026-02-01 10:00:00',
      resolvedAt: '2026-02-02 00:00:00',
      latestRequestId: 9,
      latestStatus: 2,
      latestStatusText: '已同意解绑',
      latestResolvedAt: '2026-02-02 00:00:00',
    },
    restore: {
      restorable: false,
      restoreBlockReason: '已解绑超过 30 天',
      confirmedCount: 1,
      requiredCount: 2,
      confirmations: [{ amourId: 'A001', displayName: '阿星', confirmedAt: '2026-02-03 10:00:00' }],
      conflictSpaces: [
        {
          spaceId: 301,
          spaceCode: 'SP-301',
          spaceName: '新生',
          status: 1,
          statusText: '正常',
          activeMemberCount: 2,
          autoClosable: true,
          blockReason: '可安全关闭',
        },
        {
          spaceId: 302,
          spaceCode: 'SP-302',
          spaceName: '',
          status: 1,
          statusText: '正常',
          activeMemberCount: 1,
          autoClosable: false,
          blockReason: '成员已产生内容',
        },
      ],
    },
    review: {
      pending: false,
      submissionId: 55,
      reviewType: 'PUBLIC',
      reviewTypeText: '公开申请',
      pendingItemCount: 0,
      lastReviewStatus: 'APPROVED',
      lastReviewStatusText: '已通过',
      lastReviewAt: '2026-03-01 10:00:00',
      rejectReason: null,
    },
    ...overrides,
  }
}

function archiveRow(overrides = {}) {
  return {
    archiveId: 501,
    spaceId: 101,
    spaceCode: 'SP-101',
    spaceName: '星河小筑',
    archiveRound: 2,
    statusBefore: 0,
    statusBeforeText: '等待绑定',
    visibilityBefore: 0,
    destroyedAt: '2026-06-01 12:00:00',
    restoredAt: null,
    archiveMemberCount: 1,
    archiveStoryCount: 2,
    archivePhotoCount: 3,
    archiveMessageCount: 4,
    archiveAnniversaryCount: 5,
    fileResourceCount: 6,
    destroyedByAmourId: 'A001',
    destroyedByDisplayName: '阿星',
    creatorAmourId: 'A001',
    creatorDisplayName: '阿星',
    spaceDestroyed: true,
    restorable: false,
    restoreBlockReason: '存在未处理的冲突空间',
    conflicts: [
      {
        type: 'OTHER_ACTIVE_SPACE',
        typeText: '成员已加入其他空间',
        conflictSpaceId: 302,
        conflictSpaceCode: 'SP-302',
        conflictSpaceName: '新生',
        conflictSpaceStatus: 1,
        conflictSpaceStatusText: '正常',
        memberAmourId: 'A001',
        message: '创建者已在其他空间绑定',
      },
    ],
    canRestore: false,
    ...overrides,
  }
}

function archiveDetail(overrides = {}) {
  return {
    archiveId: 501,
    spaceId: 101,
    spaceCode: 'SP-101',
    spaceName: '星河小筑',
    description: '旧档案',
    archiveRound: 2,
    statusBefore: 0,
    statusBeforeText: '等待绑定',
    visibilityBefore: 0,
    visibilityBeforeText: '私密',
    snapshotVersion: 7,
    destroyedAt: '2026-06-01 12:00:00',
    restoredAt: null,
    destroyedByAmourId: 'A001',
    destroyedByDisplayName: '阿星',
    creatorAmourId: 'A001',
    creatorDisplayName: '阿星',
    currentSpaceStatus: 6,
    currentSpaceStatusText: '已销毁',
    spaceDestroyed: true,
    restorable: false,
    restoreBlockReason: '存在未处理的冲突空间',
    memberCount: 1,
    storyCount: 2,
    photoCount: 3,
    messageCount: 4,
    anniversaryCount: 5,
    storyChapterCount: 6,
    photoCategoryCount: 7,
    storyImageCount: 8,
    messageReplyCount: 9,
    configCount: 10,
    reviewSubmissionCount: 11,
    publishedItemCount: 12,
    fileResourceCount: 13,
    conflicts: [
      {
        type: 'OTHER_ACTIVE_SPACE',
        typeText: '成员已加入其他空间',
        conflictSpaceId: 302,
        conflictSpaceName: '新生',
        memberAmourId: 'A001',
        message: '创建者已在其他空间绑定',
      },
      { type: 'DATA_STALE', message: '' },
    ],
    members: [
      member(),
      member({
        memberRole: 2,
        roleText: '另一半',
        amourId: 'A002',
        displayName: '阿河',
        avatar: '',
        status: 2,
        statusText: '已退出',
        joinedAt: '2026-01-02 10:00:00',
        leftAt: '2026-03-01 10:00:00',
      }),
    ],
    timeline: [
      { time: '2025-05-01 08:00:00', title: '空间创建', description: '阿星创建了空间' },
      { time: '2026-02-02 00:00:00', title: '双方解绑', description: '' },
    ],
    ...overrides,
  }
}

test.beforeEach(() => {
  installWx()
  currentPages = [
    { route: 'pages/profile/profile' },
    { route: 'pages/admin-space/index' },
  ]
  // 先清理本地凭证（会触发 auth-cleared 订阅），再重置会话状态，避免残留 UNAUTHENTICATED。
  auth.clearAuth()
  sessionState.resetForTests()
  storage.clear()
  requests.length = 0
  held.length = 0
  routes.clear()
  navigations.length = 0
  toasts.length = 0
  modals.length = 0
  modalConfirm = true
})

/* ============================ 页面结构与查询 + 唯一写接口边界 ============================ */

test('页面结构：自定义 navigation-bar、无 bottom-nav、wx:for 与 wx:if 不同元素、事件处理器均有定义', () => {
  const wxml = readFileSync(WXML_FILE, 'utf8')
  const json = JSON.parse(readFileSync(JSON_FILE, 'utf8'))
  const js = readFileSync(PAGE_FILE, 'utf8')

  assert.equal(json.disableScroll, true)
  // 现代客户端已不再支持 disableSwipeBack，右滑返回由 page-container 假页接管，不能依赖该旧配置。
  assert.equal('disableSwipeBack' in json, false)
  assert.deepEqual(json.usingComponents, { 'navigation-bar': '/components/navigation-bar/navigation-bar' })
  assert.equal(Object.keys(json.usingComponents).some(name => /bottom-nav/.test(name)), false)
  assert.doesNotMatch(wxml, /bottom-nav/)
  assert.match(wxml, /<navigation-bar[^>]*title="空间管理"/)
  assert.match(wxml, /<navigation-bar[^>]*back="\{\{true\}\}"/)

  // 视图切换：空间列表 / 已销毁空间（留档）
  assert.match(wxml, /data-view="spaces"/)
  assert.match(wxml, /data-view="archives"/)
  assert.ok(wxml.includes('空间列表'))
  assert.ok(wxml.includes('已销毁空间（留档）'))

  // wx:for 与 wx:if / wx:elif / wx:else 不能在同一元素上
  const tags = wxml.match(/<[a-zA-Z][\w-]*\b[^>]*>/g) || []
  const forTags = tags.filter(tag => /wx:for\s*=/.test(tag))
  assert.ok(forTags.length >= 10, 'WXML 应包含多处列表渲染')
  forTags.forEach((tag) => {
    assert.doesNotMatch(tag, /wx:(?:if|elif|else)\s*=/, `wx:for 与 wx:if 不能同元素：${tag}`)
  })

  // WXML 绑定的事件处理器都必须在页面定义中存在
  const handlers = new Set()
  const handlerPattern = /\b(?:bind|catch)[\w:]+="([^"]+)"/g
  let match = handlerPattern.exec(wxml)
  while (match) {
    handlers.add(match[1])
    match = handlerPattern.exec(wxml)
  }
  assert.ok(handlers.size >= 25, `期望覆盖全部交互处理器，实际 ${handlers.size}`)
  handlers.forEach((name) => {
    assert.equal(typeof pageOptions[name], 'function', `WXML 事件 ${name} 必须有页面方法`)
  })

  // 写操作边界：仅恋爱广场开关一个写入口，不提供人工恢复 / 广场排序等写方法
  assert.equal(typeof pageOptions.onTogglePlazaSwitch, 'function')
  ;['restore', 'restoreSpace', 'restoreArchive', 'onRestore', 'savePlazaPriority', 'resetPlazaOrder', 'openPlazaOrder'].forEach((name) => {
    assert.equal(pageOptions[name], undefined, `不应存在写操作入口 ${name}`)
  })

  // 恋爱广场开关卡片与页头副标题文案
  ;[
    '恋爱广场',
    '已开启',
    '已关闭',
    '关闭广场',
    '开启广场',
    '人工恢复与广场排序需在 Web 管理控制台完成，恋爱广场开关可在本页调整',
  ].forEach((text) => {
    assert.ok(wxml.includes(text), `WXML 缺少开关卡片文案：${text}`)
  })
  assert.equal(typeof pageOptions.onTogglePlazaSwitch, 'function', 'WXML 的 onTogglePlazaSwitch 必须有页面方法')

  // 文案：空态 / 只读提示
  ;[
    '暂无符合条件的情侣空间',
    '调整关键字、状态或公开状态后再查询。',
    '暂无已销毁空间留档',
    '创建者在另一半加入前销毁空间后，留档会出现在这里。',
    '暂无成员关系',
    '暂无邀请记录',
    '暂无内容',
    '暂无生命周期记录',
    '暂无公开审核记录',
    '无解绑申请记录',
    '留档中没有成员记录',
    '人工恢复操作请在 Web 管理控制台完成',
    '恢复操作需在 Web 管理控制台完成',
  ].forEach((text) => {
    assert.ok(wxml.includes(text), `WXML 缺少文案：${text}`)
  })
  assert.ok(wxml.includes('copy.loading'))
  assert.match(js, /guardPageReady\(PAGE_ROUTE, \{ silent: true \}\)/)
})

test('查询接口 + 唯一写接口：API 封装四个查询与开关读写；全流程只访问这些路径', async () => {
  const apiSource = readFileSync(API_FILE, 'utf8')
  const exported = [...apiSource.matchAll(/export function (\w+)/g)].map(m => m[1])
  assert.deepEqual(exported, [
    'fetchAdminSpacePage',
    'fetchAdminSpaceDetail',
    'fetchAdminSpaceArchivePage',
    'fetchAdminSpaceArchiveDetail',
    'fetchAdminPlazaSwitch',
    'updateAdminPlazaSwitch',
  ])
  const paths = [...apiSource.matchAll(/post<(?:[^()']|'[^']*')*?>\('(\/admin\/space[^']+)'/g)].map(m => m[1])
  assert.deepEqual(paths.sort(), [
    '/admin/space/archive/detail',
    '/admin/space/archive/list',
    '/admin/space/detail',
    '/admin/space/list',
    '/admin/space/plaza-switch/query',
    '/admin/space/plaza-switch/update',
  ])
  // 写接口仅此一个：除四个查询与开关查询外，只剩 plaza-switch/update。
  const queryPaths = [
    '/admin/space/archive/detail',
    '/admin/space/archive/list',
    '/admin/space/detail',
    '/admin/space/list',
    '/admin/space/plaza-switch/query',
  ]
  assert.deepEqual(paths.filter(path => !queryPaths.includes(path)), ['/admin/space/plaza-switch/update'])
  assert.deepEqual(exported.filter(name => !name.startsWith('fetch')), ['updateAdminPlazaSwitch'])
  assert.equal(typeof spaceApi.fetchAdminSpaceRestore, 'undefined')
  assert.equal(typeof spaceApi.fetchAdminSpaceArchiveRestore, 'undefined')

  const page = await mountAdminPage()
  ok(takeHeld('/admin/space/plaza-switch/query').options, { enabled: true })
  ok(takeHeld('/admin/space/list').options, { records: [spaceRow()], total: 1 })
  await settle()

  page.onOpenSpaceDetail({ currentTarget: { dataset: { spaceId: 101 } } })
  ok(takeHeld('/admin/space/detail').options, spaceDetail())
  await settle()
  page.onCloseSpaceDetail()

  page.onSwitchView({ currentTarget: { dataset: { view: 'archives' } } })
  ok(takeHeld('/admin/space/archive/list').options, { records: [archiveRow()], total: 1 })
  await settle()

  page.onOpenArchiveDetail({ currentTarget: { dataset: { archiveId: 501 } } })
  ok(takeHeld('/admin/space/archive/detail').options, archiveDetail())
  await settle()

  const admin = adminRequests()
  assert.deepEqual([...new Set(admin.map(record => record.path))].sort(), [
    '/admin/space/archive/detail',
    '/admin/space/archive/list',
    '/admin/space/detail',
    '/admin/space/list',
    '/admin/space/plaza-switch/query',
  ])
  admin.forEach((record) => {
    assert.doesNotMatch(record.path, /restore|plaza-order/i)
    assert.equal(record.options.method, 'POST')
  })
  // 查询 payload 只包含读取参数
  assert.deepEqual(admin.find(r => r.path === '/admin/space/detail').data, { spaceId: 101 })
  assert.deepEqual(admin.find(r => r.path === '/admin/space/archive/detail').data, { archiveId: 501 })
})

/* ============================ onLoad 守卫 ============================ */

test('onLoad 守卫：非管理员被静默拦截回「我的」，不加载空间列表', async () => {
  seedStorage({ platformAdmin: false })
  routeOk('/user/profile', { ...ADMIN_PROFILE, platformAdmin: false })
  routeOk('/space/status', null)
  const page = createPage()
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

  // 未放行前：切视图 / 筛选 / 打开详情 / 刷新均不发请求、不改状态
  page.onSwitchView({ currentTarget: { dataset: { view: 'archives' } } })
  page.applySpaceFilters()
  page.onSpaceRefresh()
  page.onOpenSpaceDetail({ currentTarget: { dataset: { spaceId: 101 } } })
  page.onOpenArchiveDetail({ currentTarget: { dataset: { archiveId: 501 } } })
  await settle()
  assert.equal(page.data.view, 'spaces')
  assert.equal(page.data.detailVisible, false)
  assert.equal(page.data.archiveDetailVisible, false)
  assert.equal(adminRequests().length, 0)
})

test('onLoad 守卫：未登录走登录引导，不加载空间列表', async () => {
  storage.set('amour_logged_out', true)
  const page = createPage()
  await page.onLoad({})
  await settle()

  assert.equal(page.data.pageReady, false)
  assert.equal(requests.length, 0)
  const last = navigations[navigations.length - 1]
  assert.equal(last.type, 'reLaunch')
  assert.equal(last.url, '/pages/login/login?redirect=%2Fpages%2Fadmin-space%2Findex')
})

test('onLoad 守卫：管理员放行 pageReady=true 并加载首屏（current=1,size=10，无空筛选字段）', async () => {
  const page = await mountAdminPage()
  assert.equal(page.data.pageReady, true)
  assert.equal(page.data.view, 'spaces')
  assert.equal(page.data.spaceLoading, true)
  assert.equal(page.data.spaceLoaded, false)
  assert.equal(page.data.spaceRows.length, 0)

  const listHeld = held.filter(record => record.path === '/admin/space/list')
  assert.equal(listHeld.length, 1)
  assert.deepEqual(listHeld[0].data, { current: 1, size: 10 })
  assert.equal(page.data.detailVisible, false)
  assert.equal(page.data.archiveDetailVisible, false)
  assert.ok(navigations.length === 0)
})

/* ============================ 空间列表 ============================ */

test('空间列表：成功装载字段映射（成员摘要、状态/公开徽标、内容分项、恢复资格、公开审核摘要）', async () => {
  const page = await mountAdminPage()
  assert.equal(page.data.spaceLoading, true)
  assert.equal(page.data.spaceError, '')

  ok(takeHeld('/admin/space/list').options, {
    records: [
      spaceRow(),
      spaceRow({
        spaceId: 102,
        spaceCode: 'SP-102',
        spaceName: '第二名',
        status: 5,
        statusText: '双方已解绑',
        visibility: 0,
        visibilityText: '私密',
        restorable: true,
        restoreBlockReason: null,
        conflictSpaceCount: 0,
        review: {
          pending: false,
          lastReviewStatus: 'REJECTED',
          lastReviewStatusText: '已驳回',
          lastReviewAt: '2026-04-01 09:00:00',
          rejectReason: '含敏感图片',
        },
      }),
      spaceRow({
        spaceId: 103,
        spaceName: '第三个空间',
        status: 3,
        statusText: '已归档',
        review: {
          pending: false,
          lastReviewStatus: 'APPROVED',
          lastReviewStatusText: '已通过',
          lastReviewAt: '2026-05-01 10:00:00',
        },
      }),
    ],
    total: 25,
  })
  await settle()

  assert.equal(page.data.spaceLoading, false)
  assert.equal(page.data.spaceError, '')
  assert.equal(page.data.spaceLoaded, true)
  assert.equal(page.data.spaceRows.length, 3)
  assert.equal(page.data.spaceTotal, 25)
  assert.equal(page.data.spaceCurrent, 1)
  assert.equal(page.data.spaceTotalPages, 3)
  assert.equal(page.data.spaceHasPrev, false)
  assert.equal(page.data.spaceHasNext, true)
  assert.equal(page.data.spaceCanLoadMore, true)

  const first = page.data.spaceRows[0]
  assert.equal(first.spaceId, 101)
  assert.equal(first.spaceName, '星河小筑')
  assert.equal(first.spaceCode, 'SP-101')
  assert.equal(first.statusText, '正常')
  assert.equal(first.statusTone, 'emerald')
  assert.equal(first.visibilityText, '公开')
  assert.equal(first.visibilityTone, 'emerald')
  assert.equal(first.hasMembers, true)
  assert.equal(first.members.length, 2)
  assert.deepEqual(pick(first.members[0], ['amourId', 'displayName', 'initial', 'avatar', 'roleText', 'statusText', 'showStatus']), {
    amourId: 'A001',
    displayName: '阿星',
    initial: '阿',
    avatar: 'https://img.example.com/a001.png',
    roleText: '创建者',
    statusText: '正常',
    showStatus: false,
  })
  assert.deepEqual(pick(first.members[1], ['amourId', 'displayName', 'avatar', 'roleText', 'statusText', 'showStatus']), {
    amourId: 'A002',
    displayName: '阿河',
    avatar: '',
    roleText: '另一半',
    statusText: '已退出',
    showStatus: true,
  })
  assert.equal(first.contentCount, 14)
  assert.equal(first.storyCount, 3)
  assert.equal(first.photoCount, 4)
  assert.equal(first.messageCount, 5)
  assert.equal(first.anniversaryCount, 2)
  assert.equal(first.contentBreakdown, '故事 3 · 照片 4 · 留言 5 · 纪念日 2')
  assert.equal(first.memberCount, 2)
  assert.equal(first.activeMemberCount, 1)
  assert.equal(first.restorable, false)
  assert.equal(first.restoreLabel, '暂不可恢复')
  assert.equal(first.restoreTone, 'rose')
  assert.equal(first.restoreBlockReason, '双方尚未完成恢复确认')
  assert.equal(first.conflictSpaceCount, 1)
  assert.equal(first.autoClosableConflictSpaceCount, 1)
  assert.deepEqual(pick(first.review, ['tone', 'kind', 'line', 'sub']), {
    tone: 'amber',
    kind: 'pending',
    line: '待审核 2 项',
    sub: '公开内容审核',
  })

  const second = page.data.spaceRows[1]
  assert.equal(second.statusTone, 'rose')
  assert.equal(second.visibilityText, '私密')
  assert.equal(second.visibilityTone, 'slate')
  assert.equal(second.restorable, true)
  assert.equal(second.restoreLabel, '可恢复')
  assert.equal(second.restoreTone, 'emerald')
  assert.equal(second.restoreBlockReason, '—')
  assert.equal(second.conflictSpaceCount, 0)
  assert.equal(second.review.tone, 'rose')
  assert.equal(second.review.kind, 'last')
  assert.equal(second.review.line, '已驳回')
  assert.equal(second.review.sub, '2026-04-01 09:00:00')
  assert.equal(second.review.rejectReason, '含敏感图片')

  const third = page.data.spaceRows[2]
  assert.equal(third.statusTone, 'slate')
  assert.equal(third.review.tone, 'emerald')
  assert.equal(third.review.kind, 'last')
  assert.equal(third.review.line, '已通过')
  assert.equal(third.review.sub, '2026-05-01 10:00:00')
  assert.equal(third.review.rejectReason, '')
})

test('空间列表：缺省字段降级（未命名空间、私密、—、缺少成员、暂无记录）与状态色调映射', async () => {
  const page = await mountAdminPage()
  ok(takeHeld('/admin/space/list').options, {
    records: [
      {
        spaceId: 102,
        spaceName: '',
        spaceCode: null,
        status: 0,
        statusText: '',
        visibility: 0,
        visibilityText: '',
        members: [],
        contentCount: null,
        restorable: null,
        review: null,
      },
      spaceRow({ spaceId: 201, status: 0, statusText: '等待绑定' }),
      spaceRow({ spaceId: 202, status: 1, statusText: '正常' }),
      spaceRow({ spaceId: 203, status: 2, statusText: '已冻结' }),
      spaceRow({ spaceId: 204, status: 3, statusText: '已归档' }),
      spaceRow({ spaceId: 205, status: 4, statusText: '删除等待期' }),
      spaceRow({ spaceId: 206, status: 5, statusText: '双方已解绑' }),
      spaceRow({ spaceId: 207, status: 6, statusText: '已销毁（留档）' }),
      spaceRow({ spaceId: 208, status: 99, statusText: '未知' }),
    ],
    total: 9,
  })
  await settle()

  const fallback = page.data.spaceRows[0]
  assert.equal(fallback.spaceName, '未命名空间')
  assert.equal(fallback.spaceCode, '—')
  assert.equal(fallback.hasMembers, false)
  assert.equal(fallback.members.length, 0)
  assert.equal(fallback.visibilityText, '私密')
  assert.equal(fallback.visibilityTone, 'slate')
  assert.equal(fallback.statusText, '—')
  assert.equal(fallback.statusTone, 'amber')
  assert.equal(fallback.contentCount, 0)
  assert.equal(fallback.contentBreakdown, '故事 0 · 照片 0 · 留言 0 · 纪念日 0')
  assert.equal(fallback.restorable, false)
  assert.equal(fallback.restoreLabel, '暂不可恢复')
  assert.equal(fallback.restoreBlockReason, '—')
  assert.deepEqual(pick(fallback.review, ['tone', 'kind', 'line', 'sub']), {
    tone: 'none',
    kind: 'none',
    line: '暂无记录',
    sub: '',
  })

  const tones = page.data.spaceRows.slice(1).map(row => row.statusTone)
  assert.deepEqual(tones, ['amber', 'emerald', 'sky', 'slate', 'orange', 'rose', 'stone', 'slate'])
  assert.equal(page.data.spaceRows[1].statusText, '等待绑定')
  assert.equal(page.data.spaceRows[7].statusText, '已销毁（留档）')
  assert.equal(page.data.spaceTotalPages, 1)
  assert.equal(page.data.spaceHasNext, false)
  assert.equal(page.data.spaceCanLoadMore, false)
})

test('空间列表：空态、业务错误与网络错误 + 重试恢复', async () => {
  const page = await mountAdminPage()

  // 空列表
  ok(takeHeld('/admin/space/list').options, { records: [], total: 0 })
  await settle()
  assert.deepEqual(page.data.spaceRows, [])
  assert.equal(page.data.spaceTotal, 0)
  assert.equal(page.data.spaceTotalPages, 1)
  assert.equal(page.data.spaceHasPrev, false)
  assert.equal(page.data.spaceHasNext, false)
  assert.equal(page.data.spaceCanLoadMore, false)
  assert.equal(page.data.spaceLoaded, true)
  assert.equal(page.data.spaceLoading, false)
  assert.equal(page.data.spaceError, '')

  // 业务错误
  page.onSpaceRefresh()
  const failed = takeHeld('/admin/space/list')
  bizError(failed.options, '后台查询异常')
  await settle()
  assert.equal(page.data.spaceError, '后台查询异常')
  assert.equal(page.data.spaceRows.length, 0)
  assert.equal(page.data.spaceLoaded, true)
  assert.equal(page.data.spaceLoading, false)

  // 网络错误
  page.onSpaceRetry()
  const offline = takeHeld('/admin/space/list')
  networkFail(offline.options)
  await settle()
  assert.equal(page.data.spaceError, '网络异常，请检查网络后重试')
  assert.equal(page.data.spaceRows.length, 0)
  assert.equal(page.data.spaceLoading, false)

  // 重试成功
  page.onSpaceRetry()
  const retry = takeHeld('/admin/space/list')
  assert.deepEqual(retry.data, { current: 1, size: 10 })
  ok(retry.options, { records: [spaceRow()], total: 1 })
  await settle()
  assert.equal(page.data.spaceError, '')
  assert.equal(page.data.spaceRows.length, 1)
  assert.equal(page.data.spaceRows[0].spaceId, 101)
  assert.equal(page.data.spaceTotal, 1)
  assert.equal(page.data.spaceLoading, false)
})

test('空间列表：筛选项与 Web 一致，筛选参数（keyword 去空白、status 0..6、visibility 0/1）随查询发出', async () => {
  const page = await mountAdminPage()
  assert.deepEqual(page.data.statusFilters.map(item => item.value), [null, 0, 1, 2, 3, 4, 5, 6])
  assert.deepEqual(page.data.statusFilters.map(item => item.label), [
    '全部状态', '等待绑定', '正常', '已冻结', '已归档', '删除等待期', '双方已解绑', '已销毁（留档）',
  ])
  assert.deepEqual(page.data.visibilityFilters.map(item => item.value), [null, 0, 1])
  assert.deepEqual(page.data.visibilityFilters.map(item => item.label), ['全部公开状态', '私密', '公开'])
  assert.deepEqual(page.data.archiveRestoredFilters.map(item => item.value), [null, false, true])
  assert.deepEqual(page.data.archiveRestoredFilters.map(item => item.label), ['全部留档状态', '未恢复', '已恢复'])
  assert.equal(page.data.statusLabel, '全部状态')
  assert.equal(page.data.visibilityLabel, '全部公开状态')
  assert.equal(page.data.archiveRestoredLabel, '全部留档状态')

  // 首屏 payload
  const first = takeHeld('/admin/space/list')
  assert.deepEqual(first.data, { current: 1, size: 10 })
  ok(first.options, { records: [], total: 0 })
  await settle()

  // 输入关键字不立即发请求（确认 / 查询时生效）
  const countBefore = adminRequests().length
  page.onSpaceKeywordInput({ detail: { value: '  星河  ' } })
  assert.equal(adminRequests().length, countBefore)
  assert.equal(page.data.spaceQuery.keyword, '  星河  ')

  // 状态 index=1 → status=0（等待绑定），0 不能丢
  page.onStatusChange({ detail: { value: 1 } })
  let request = takeHeld('/admin/space/list')
  assert.deepEqual(request.data, { current: 1, size: 10, keyword: '星河', status: 0 })
  assert.equal('status' in request.data, true)
  assert.equal(page.data.statusLabel, '等待绑定')
  assert.equal(page.data.spaceQuery.status, 0)
  ok(request.options, { records: [], total: 0 })
  await settle()

  // 公开状态 index=1 → visibility=0（私密），0 不能丢
  page.onVisibilityChange({ detail: { value: 1 } })
  request = takeHeld('/admin/space/list')
  assert.deepEqual(request.data, { current: 1, size: 10, keyword: '星河', status: 0, visibility: 0 })
  assert.equal('visibility' in request.data, true)
  assert.equal(page.data.visibilityLabel, '私密')
  ok(request.options, { records: [], total: 0 })
  await settle()

  // 状态 index=7 → status=6（已销毁（留档））
  page.onStatusChange({ detail: { value: 7 } })
  request = takeHeld('/admin/space/list')
  assert.deepEqual(request.data, { current: 1, size: 10, keyword: '星河', status: 6, visibility: 0 })
  assert.equal(page.data.statusLabel, '已销毁（留档）')
  ok(request.options, { records: [], total: 0 })
  await settle()

  // 公开状态 index=2 → visibility=1（公开）
  page.onVisibilityChange({ detail: { value: 2 } })
  request = takeHeld('/admin/space/list')
  assert.deepEqual(request.data, { current: 1, size: 10, keyword: '星河', status: 6, visibility: 1 })
  ok(request.options, { records: [], total: 0 })
  await settle()

  // 状态 index=0 → 全部（payload 不带 status）
  page.onStatusChange({ detail: { value: 0 } })
  request = takeHeld('/admin/space/list')
  assert.deepEqual(request.data, { current: 1, size: 10, keyword: '星河', visibility: 1 })
  assert.equal('status' in request.data, false)
  assert.equal(page.data.statusLabel, '全部状态')
  assert.equal(page.data.spaceQuery.status, null)
  ok(request.options, { records: [], total: 0 })
  await settle()

  // 公开状态 index=0 → 全部（payload 不带 visibility）
  page.onVisibilityChange({ detail: { value: 0 } })
  request = takeHeld('/admin/space/list')
  assert.deepEqual(request.data, { current: 1, size: 10, keyword: '星河' })
  assert.equal('visibility' in request.data, false)
  assert.equal(page.data.spaceQuery.visibility, null)
  ok(request.options, { records: [], total: 0 })
  await settle()

  // 关键字确认：空白关键字被去掉，不发送 keyword
  page.onSpaceKeywordInput({ detail: { value: '   ' } })
  page.onSpaceKeywordConfirm()
  request = takeHeld('/admin/space/list')
  assert.deepEqual(request.data, { current: 1, size: 10 })
  assert.equal('keyword' in request.data, false)
  ok(request.options, { records: [], total: 0 })
  await settle()

  // 非法 index 归零为「全部」
  page.onStatusChange({ detail: { value: 99 } })
  request = takeHeld('/admin/space/list')
  assert.deepEqual(request.data, { current: 1, size: 10 })
  assert.equal(page.data.statusLabel, '全部状态')
  ok(request.options, { records: [], total: 0 })
  await settle()

  // 后续状态依次可选：index 1..7 对应 status 0..6
  for (let index = 1; index <= 7; index += 1) {
    page.onStatusChange({ detail: { value: index } })
    const each = takeHeld('/admin/space/list')
    assert.equal(each.data.status, index - 1, `index ${index} 应对应 status ${index - 1}`)
    assert.equal(page.data.spaceQuery.status, index - 1)
    ok(each.options, { records: [], total: 0 })
    await settle()
  }

  // 在第 2 页修改筛选：自动回到第 1 页
  page.onVisibilityChange({ detail: { value: 0 } })
  ok(takeHeld('/admin/space/list').options, { records: [spaceRow()], total: 25 })
  await settle()
  page.onSpaceNext()
  ok(takeHeld('/admin/space/list').options, { records: [spaceRow({ spaceId: 111 })], total: 25 })
  await settle()
  assert.equal(page.data.spaceCurrent, 2)
  page.onSpaceKeywordInput({ detail: { value: '旧梦' } })
  page.onStatusChange({ detail: { value: 2 } })
  request = takeHeld('/admin/space/list')
  assert.deepEqual(request.data, { current: 1, size: 10, keyword: '旧梦', status: 1 })
  assert.equal(page.data.spaceCurrent, 1)
  ok(request.options, { records: [], total: 0 })
  await settle()
})

test('空间列表：重置清空筛选；刷新保持当前筛选与页码', async () => {
  const page = await mountAdminPage()
  ok(takeHeld('/admin/space/list').options, { records: [spaceRow()], total: 25 })
  await settle()

  page.onSpaceKeywordInput({ detail: { value: '旧梦' } })
  page.onSpaceKeywordConfirm()
  ok(takeHeld('/admin/space/list').options, { records: [spaceRow()], total: 25 })
  await settle()

  page.onStatusChange({ detail: { value: 2 } })
  ok(takeHeld('/admin/space/list').options, { records: [spaceRow()], total: 25 })
  await settle()

  page.onVisibilityChange({ detail: { value: 2 } })
  ok(takeHeld('/admin/space/list').options, { records: [spaceRow()], total: 25 })
  await settle()

  page.onSpaceNext()
  ok(takeHeld('/admin/space/list').options, { records: [spaceRow({ spaceId: 111 })], total: 25 })
  await settle()
  assert.equal(page.data.spaceCurrent, 2)
  assert.equal(page.data.spaceHasPrev, true)
  assert.equal(page.data.spaceHasNext, true)

  // 刷新：筛选与页码原样保留
  page.onSpaceRefresh()
  let request = takeHeld('/admin/space/list')
  assert.deepEqual(request.data, { current: 2, size: 10, keyword: '旧梦', status: 1, visibility: 1 })
  assert.equal(page.data.statusLabel, '正常')
  assert.equal(page.data.visibilityLabel, '公开')
  assert.equal(page.data.spaceQuery.keyword, '旧梦')
  ok(request.options, { records: [spaceRow({ spaceId: 111 })], total: 25 })
  await settle()
  assert.equal(page.data.spaceCurrent, 2)
  assert.equal(page.data.spaceRows[0].spaceId, 111)

  // 重置：清空关键字、状态、公开状态与页码
  page.onSpaceReset()
  request = takeHeld('/admin/space/list')
  assert.deepEqual(request.data, { current: 1, size: 10 })
  assert.deepEqual(page.data.spaceQuery, { keyword: '', status: null, visibility: null })
  assert.equal(page.data.statusIndex, 0)
  assert.equal(page.data.visibilityIndex, 0)
  assert.equal(page.data.statusLabel, '全部状态')
  assert.equal(page.data.visibilityLabel, '全部公开状态')
  assert.equal(page.data.spaceCurrent, 1)
  ok(request.options, { records: [spaceRow()], total: 1 })
  await settle()
  assert.equal(page.data.spaceRows.length, 1)
  assert.equal(page.data.spaceRows[0].spaceId, 101)
})

function spaceRowsRange(start, count) {
  return Array.from({ length: count }, (_, index) => {
    const id = start + index
    return spaceRow({ spaceId: id, spaceCode: `SP-${id}`, spaceName: `空间 ${id}` })
  })
}

test('空间列表：分页（下一页 / 加载更多追加 / 上一页）与边界保护', async () => {
  const page = await mountAdminPage()
  ok(takeHeld('/admin/space/list').options, { records: spaceRowsRange(1, 10), total: 25 })
  await settle()
  assert.equal(page.data.spaceTotal, 25)
  assert.equal(page.data.spaceTotalPages, 3)
  assert.equal(page.data.spaceHasPrev, false)
  assert.equal(page.data.spaceHasNext, true)
  assert.equal(page.data.spaceCanLoadMore, true)

  // 下一页 → 第 2 页（整页替换）
  page.onSpaceNext()
  let request = takeHeld('/admin/space/list')
  assert.deepEqual(request.data, { current: 2, size: 10 })
  assert.equal(page.data.spaceCurrent, 2)
  assert.equal(page.data.spaceLoading, true)
  // 加载中：翻页与加载更多全部忽略
  page.onSpaceNext()
  page.onSpacePrev()
  page.onSpaceLoadMore()
  assert.equal(heldCount('/admin/space/list'), 0, '加载中不应重复发请求')
  ok(request.options, { records: spaceRowsRange(11, 10), total: 25 })
  await settle()
  assert.equal(page.data.spaceCurrent, 2)
  assert.equal(page.data.spaceRows.length, 10)
  assert.equal(page.data.spaceRows[0].spaceId, 11)
  assert.equal(page.data.spaceHasPrev, true)
  assert.equal(page.data.spaceHasNext, true)
  assert.equal(page.data.spaceCanLoadMore, true)
  assert.equal(page.data.spaceLoading, false)

  // 加载更多 → 追加第 3 页
  page.onSpaceLoadMore()
  request = takeHeld('/admin/space/list')
  assert.deepEqual(request.data, { current: 3, size: 10 })
  ok(request.options, { records: spaceRowsRange(21, 5), total: 25 })
  await settle()
  assert.equal(page.data.spaceCurrent, 3)
  assert.equal(page.data.spaceRows.length, 15)
  assert.equal(page.data.spaceRows[0].spaceId, 11)
  assert.equal(page.data.spaceRows[14].spaceId, 25)
  assert.equal(page.data.spaceHasPrev, true)
  assert.equal(page.data.spaceHasNext, false)
  assert.equal(page.data.spaceCanLoadMore, false)

  // 末页：加载更多 / 下一页都不再请求
  page.onSpaceLoadMore()
  page.onSpaceNext()
  assert.equal(heldCount('/admin/space/list'), 0)

  // 上一页 → 第 2 页（整页替换，不残留第 3 页）
  page.onSpacePrev()
  request = takeHeld('/admin/space/list')
  assert.deepEqual(request.data, { current: 2, size: 10 })
  ok(request.options, { records: spaceRowsRange(11, 10), total: 25 })
  await settle()
  assert.equal(page.data.spaceCurrent, 2)
  assert.equal(page.data.spaceRows.length, 10)
  assert.equal(page.data.spaceRows[9].spaceId, 20)
  assert.equal(page.data.spaceHasPrev, true)
  assert.equal(page.data.spaceHasNext, true)

  // 第 1 页时上一页不请求
  page.onSpacePrev()
  ok(takeHeld('/admin/space/list').options, { records: spaceRowsRange(1, 10), total: 25 })
  await settle()
  assert.equal(page.data.spaceCurrent, 1)
  assert.equal(page.data.spaceHasPrev, false)
  page.onSpacePrev()
  assert.equal(heldCount('/admin/space/list'), 0)
})

test('空间列表：竞态——旧响应 / 旧错误晚到被丢弃，不覆盖新筛选结果', async () => {
  const page = await mountAdminPage()
  const firstRequest = takeHeld('/admin/space/list')

  // 新筛选先发（req2）
  page.onSpaceKeywordInput({ detail: { value: '新' } })
  page.onSpaceKeywordConfirm()
  const secondRequest = takeHeld('/admin/space/list')

  // 新响应先到
  ok(secondRequest.options, { records: [spaceRow({ spaceId: 2, spaceName: '新结果' })], total: 1 })
  await settle()
  assert.equal(page.data.spaceRows.length, 1)
  assert.equal(page.data.spaceRows[0].spaceId, 2)
  assert.equal(page.data.spaceTotal, 1)
  assert.equal(page.data.spaceLoading, false)

  // 旧响应晚到 → 丢弃
  ok(firstRequest.options, { records: [spaceRow({ spaceId: 1, spaceName: '旧结果' })], total: 99 })
  await settle()
  assert.equal(page.data.spaceRows.length, 1)
  assert.equal(page.data.spaceRows[0].spaceId, 2)
  assert.equal(page.data.spaceRows[0].spaceName, '新结果')
  assert.equal(page.data.spaceTotal, 1)
  assert.equal(page.data.spaceCurrent, 1)
  assert.equal(page.data.spaceLoading, false)

  // 旧请求失败晚到 → 丢弃，不展示错误
  const stale = (() => {
    page.onSpaceRefresh()
    return takeHeld('/admin/space/list')
  })()
  page.onSpaceRefresh()
  const fresh = takeHeld('/admin/space/list')
  bizError(stale.options, '旧请求失败')
  await settle()
  assert.equal(page.data.spaceError, '')
  assert.equal(page.data.spaceLoading, true, '新请求仍在途，保持加载态')
  ok(fresh.options, { records: [spaceRow({ spaceId: 7, spaceName: '刷新结果' })], total: 1 })
  await settle()
  assert.equal(page.data.spaceError, '')
  assert.equal(page.data.spaceRows[0].spaceId, 7)
  assert.equal(page.data.spaceLoading, false)
})

test('空间列表：加载更多失败保留已有行，重试同一目标页', async () => {
  const page = await mountAdminPage()
  ok(takeHeld('/admin/space/list').options, { records: spaceRowsRange(1, 10), total: 25 })
  await settle()

  page.onSpaceLoadMore()
  const failed = takeHeld('/admin/space/list')
  assert.deepEqual(failed.data, { current: 2, size: 10 })
  bizError(failed.options, '追加加载失败')
  await settle()
  assert.equal(page.data.spaceError, '追加加载失败')
  assert.equal(page.data.spaceRows.length, 10, '追加失败不能清空已有行')
  assert.equal(page.data.spaceRows[0].spaceId, 1)
  assert.equal(page.data.spaceLoading, false)
  assert.equal(page.data.spaceCurrent, 1)
  assert.equal(page.data.spaceCanLoadMore, true)

  page.onSpaceLoadMore()
  const retry = takeHeld('/admin/space/list')
  assert.deepEqual(retry.data, { current: 2, size: 10 })
  ok(retry.options, { records: spaceRowsRange(11, 5), total: 25 })
  await settle()
  assert.equal(page.data.spaceError, '')
  assert.equal(page.data.spaceRows.length, 15)
  assert.equal(page.data.spaceRows[14].spaceId, 15)
  assert.equal(page.data.spaceCurrent, 2)
  assert.equal(page.data.spaceLoading, false)
})

/* ============================ 空间详情 ============================ */

test('空间详情：打开加载态 → 成功装载概览 / 计数 / 审核 / 成员 / 邀请 / 内容索引 / 生命周期与恢复 / 解绑', async () => {
  const page = await mountAdminPage()
  ok(takeHeld('/admin/space/list').options, { records: [spaceRow()], total: 1 })
  await settle()

  page.onOpenSpaceDetail({ currentTarget: { dataset: { spaceId: 201 } } })
  const request = takeHeld('/admin/space/detail')
  assert.equal(request.path, '/admin/space/detail')
  assert.deepEqual(request.data, { spaceId: 201 })
  assert.equal(page.data.detailVisible, true)
  assert.equal(page.data.detailLoading, true)
  assert.equal(page.data.detailError, '')
  assert.equal(page.data.detail, null)
  assert.equal(page.data.detailSpaceId, 201)
  assert.equal(page.data.activeTab, 'overview')

  ok(request.options, spaceDetail())
  await settle()
  assert.equal(page.data.detailVisible, true)
  assert.equal(page.data.detailLoading, false)
  assert.equal(page.data.detailError, '')

  const detail = page.data.detail
  assert.equal(detail.spaceId, '201')
  assert.equal(detail.spaceName, '旧时光')
  assert.equal(detail.spaceCode, 'SP-201')
  assert.equal(detail.description, '我们的故事')
  assert.equal(detail.statusText, '双方已解绑')
  assert.equal(detail.statusTone, 'rose')
  assert.equal(detail.visibilityText, '私密')
  assert.equal(detail.visibilityTone, 'slate')

  // 概览：基础与时间字段
  assert.deepEqual(detail.overviewFields.map(field => [field.label, field.value]), [
    ['创建时间', '2025-05-01 08:00:00'],
    ['最后更新', '2026-02-02 09:00:00'],
    ['恋爱开始', '2025-05-20 20:00:00'],
    ['首次公开', '—'],
    ['冻结/归档', '2026-02-01 00:00:00'],
    ['解绑时间', '2026-02-02 00:00:00'],
  ])
  assert.deepEqual(detail.counts, {
    storyCount: 6,
    photoCount: 7,
    messageCount: 8,
    anniversaryCount: 9,
    contentCount: '30',
  })

  // 公开审核摘要
  assert.switch
  assert.equal(detail.review.pending, false)
  assert.equal(detail.review.lastReviewStatus, true)
  assert.equal(detail.review.pendingItemCount, 0)
  assert.equal(detail.review.reviewTypeText, '公开申请')
  assert.equal(detail.review.lastReviewStatusText, '已通过')
  assert.equal(detail.review.lastReviewAt, '2026-03-01 10:00:00')
  assert.equal(detail.review.submittedAt, '2026-03-01 10:00:00')
  assert.equal(detail.review.rejectReason, '—')
  assert.equal(detail.review.hasRejectReason, false)

  // 成员
  assert.equal(detail.hasMembers, true)
  assert.equal(detail.members.length, 2)
  assert.deepEqual(
    detail.members.map(item => pick(item, ['displayName', 'initial', 'avatar', 'roleText', 'amourId', 'statusText', 'joinedAt', 'leftAt', 'hasLeftAt'])),
    [
      {
        displayName: '阿星',
        initial: '阿',
        avatar: 'https://img.example.com/a001.png',
        roleText: '创建者',
        amourId: 'A001',
        statusText: '正常',
        joinedAt: '2026-01-01 10:00:00',
        leftAt: '—',
        hasLeftAt: false,
      },
      {
        displayName: '阿河',
        initial: '阿',
        avatar: '',
        roleText: '另一半',
        amourId: 'A002',
        statusText: '已退出',
        joinedAt: '2026-01-02 10:00:00',
        leftAt: '2026-03-01 10:00:00',
        hasLeftAt: true,
      },
    ],
  )

  // 邀请记录
  assert.equal(detail.hasInvitations, true)
  assert.equal(detail.invitations.length, 2)
  assert.deepEqual(
    detail.invitations.map(item => pick(item, ['inviteeName', 'inviterName', 'statusText', 'expiresAt', 'acceptedAt', 'tokenMasked'])),
    [
      {
        inviteeName: '阿河',
        inviterName: '阿星',
        statusText: '已接受',
        expiresAt: '2026-01-05 10:00:00',
        acceptedAt: '2026-01-02 10:00:00',
        tokenMasked: 'tok_****1234',
      },
      {
        inviteeName: '链接邀请',
        inviterName: '—',
        statusText: '—',
        expiresAt: '—',
        acceptedAt: '—',
        tokenMasked: '—',
      },
    ],
  )

  // 内容索引：故事 / 照片 / 留言 / 纪念日 分组
  assert.deepEqual(
    detail.contentGroups.map(group => [group.key, group.label, group.count, group.hasItems]),
    [
      ['story', '故事', 2, true],
      ['photo', '照片', 1, true],
      ['message', '留言', 0, false],
      ['anniversary', '纪念日', 1, true],
    ],
  )
  assert.deepEqual(
    detail.contentGroups[0].items.map(item => pick(item, ['title', 'visibilityText', 'visibilityTone', 'deleted', 'authorName', 'updateTime'])),
    [
      {
        title: '初见',
        visibilityText: '公开',
        visibilityTone: 'emerald',
        deleted: false,
        authorName: '阿星',
        updateTime: '2025-06-01 10:00:00',
      },
      {
        title: '未命名',
        visibilityText: '仅自己',
        visibilityTone: 'rose',
        deleted: true,
        authorName: '—',
        updateTime: '—',
      },
    ],
  )
  assert.deepEqual(
    detail.contentGroups[1].items.map(item => [item.title, item.visibilityText, item.visibilityTone, item.deleted]),
    [['海边合影', '私密', 'slate', false]],
  )
  assert.deepEqual(detail.contentGroups[2].items, [])
  assert.deepEqual(
    detail.contentGroups[3].items.map(item => [item.title, item.visibilityText, item.visibilityTone]),
    [['一周年', '公开', 'emerald']],
  )

  // 生命周期
  assert.equal(detail.hasTimeline, true)
  assert.deepEqual(
    detail.timeline.map(event => pick(event, ['time', 'title', 'description', 'hasDescription'])),
    [
      { time: '2025-05-01 08:00:00', title: '空间创建', description: '阿星创建了空间', hasDescription: true },
      { time: '2026-02-02 00:00:00', title: '双方解绑', description: '—', hasDescription: false },
    ],
  )

  // 解绑摘要（最近一次申请）
  assert.equal(detail.unbind.kind, 'latest')
  assert.equal(detail.unbind.pending, false)
  assert.equal(detail.unbind.latest, true)
  assert.equal(detail.unbind.latestStatusText, '已同意解绑')
  assert.equal(detail.unbind.latestResolvedAt, '2026-02-02 00:00:00')

  // 恢复资格（只读摘要）
  assert.equal(detail.restore.exists, true)
  assert.equal(detail.restore.restorable, false)
  assert.equal(detail.restore.restoreBlockReason, '已解绑超过 30 天')
  assert.equal(detail.restore.conditionText, '已解绑超过 30 天')
  assert.equal(detail.restore.confirmedCount, 1)
  assert.equal(detail.restore.requiredCount, 2)
  assert.equal(detail.restore.hasConfirmations, true)
  assert.deepEqual(detail.restore.confirmations.map(item => item.line), ['阿星（A001）· 2026-02-03 10:00:00'])
  assert.equal(detail.restore.hasConflictSpaces, true)
  assert.deepEqual(
    detail.restore.conflictSpaces.map(item => [item.line, item.note, item.noteTone]),
    [
      ['ID 301 · 新生 · 正常 · 有效成员 2', '恢复时自动安全关闭', 'emerald'],
      ['ID 302 · 未命名空间 · 正常 · 有效成员 1', '成员已产生内容', 'rose'],
    ],
  )
})

test('空间详情：待审核、待同意解绑、可恢复分支', async () => {
  const page = await mountAdminPage()
  ok(takeHeld('/admin/space/list').options, { records: [], total: 0 })
  await settle()

  page.openSpaceDetail(202)
  ok(takeHeld('/admin/space/detail').options, spaceDetail({
    spaceId: 202,
    updateTime: '2026-05-01 10:00:00',
    review: {
      pending: true,
      pendingItemCount: 4,
      reviewTypeText: '公开审核',
      lastReviewStatus: 'REJECTED',
      lastReviewStatusText: '已驳回',
      lastReviewAt: null,
      rejectReason: '材料不全',
    },
    unbind: {
      pending: true,
      requesterName: '阿河',
      requesterAmourId: 'A002',
      requestedAt: '2026-05-01 08:00:00',
      latestStatus: 2,
      latestStatusText: '已同意解绑',
      latestResolvedAt: '2026-04-01 00:00:00',
    },
    restore: {
      restorable: true,
      confirmedCount: 2,
      requiredCount: 2,
      confirmations: [],
      conflictSpaces: [],
    },
  }))
  await settle()

  const detail = page.data.detail
  assert.equal(detail.review.pending, true)
  assert.equal(detail.review.pendingItemCount, 4)
  assert.equal(detail.review.reviewTypeText, '公开审核')
  assert.equal(detail.review.lastReviewStatus, true)
  assert.equal(detail.review.lastReviewAt, '—')
  assert.equal(detail.review.submittedAt, '2026-05-01 10:00:00')
  assert.equal(detail.review.rejectReason, '材料不全')
  assert.equal(detail.review.hasRejectReason, true)

  assert.equal(detail.unbind.kind, 'pending')
  assert.equal(detail.unbind.pending, true)
  assert.equal(detail.unbind.latest, false)
  assert.equal(detail.unbind.requesterName, '阿河')
  assert.equal(detail.unbind.requesterAmourId, 'A002')
  assert.equal(detail.unbind.requestedAt, '2026-05-01 08:00:00')

  assert.equal(detail.restore.exists, true)
  assert.equal(detail.restore.restorable, true)
  assert.equal(detail.restore.conditionText, '满足')
  assert.equal(detail.restore.restoreBlockReason, '—')
  assert.equal(detail.restore.confirmedCount, 2)
  assert.equal(detail.restore.requiredCount, 2)
  assert.equal(detail.restore.hasConfirmations, false)
  assert.equal(detail.restore.hasConflictSpaces, false)
})

test('空间详情：空数据逐项回退（— / 空态 / 暂无记录 / 不满足）', async () => {
  const page = await mountAdminPage()
  ok(takeHeld('/admin/space/list').options, { records: [spaceRow()], total: 1 })
  await settle()

  page.onOpenSpaceDetail({ currentTarget: { dataset: { spaceId: 203 } } })
  ok(takeHeld('/admin/space/detail').options, {})
  await settle()

  const detail = page.data.detail
  assert.equal(detail.spaceId, '—')
  assert.equal(detail.spaceName, '未命名空间')
  assert.equal(detail.spaceCode, '—')
  assert.equal(detail.description, '暂无空间简介')
  assert.equal(detail.statusText, '—')
  assert.equal(detail.statusTone, 'slate')
  assert.equal(detail.visibilityText, '私密')
  assert.equal(detail.visibilityTone, 'slate')
  assert.deepEqual(kv(detail.overviewFields), {
    创建时间: '—',
    最后更新: '—',
    恋爱开始: '—',
    首次公开: '—',
    '冻结/归档': '—',
    解绑时间: '—',
  })
  assert.deepEqual(detail.counts, {
    storyCount: 0,
    photoCount: 0,
    messageCount: 0,
    anniversaryCount: 0,
    contentCount: '—',
  })
  assert.equal(detail.review.pending, false)
  assert.equal(detail.review.lastReviewStatus, false)
  assert.equal(detail.review.lastReviewStatusText, '—')
  assert.equal(detail.review.submittedAt, '—')
  assert.equal(detail.review.hasRejectReason, false)
  assert.deepEqual(detail.members, [])
  assert.equal(detail.hasMembers, false)
  assert.deepEqual(detail.invitations, [])
  assert.equal(detail.hasInvitations, false)
  assert.deepEqual(
    detail.contentGroups.map(group => [group.key, group.count, group.hasItems, group.items.length]),
    [
      ['story', 0, false, 0],
      ['photo', 0, false, 0],
      ['message', 0, false, 0],
      ['anniversary', 0, false, 0],
    ],
  )
  assert.deepEqual(detail.timeline, [])
  assert.equal(detail.hasTimeline, false)
  assert.equal(detail.unbind.kind, 'none')
  assert.equal(detail.unbind.pending, false)
  assert.equal(detail.unbind.latest, false)
  assert.equal(detail.restore.exists, false)
  assert.equal(detail.restore.restorable, false)
  assert.equal(detail.restore.conditionText, '不满足')
  assert.equal(detail.restore.restoreBlockReason, '—')
  assert.equal(detail.restore.confirmedCount, 0)
  assert.equal(detail.restore.requiredCount, 0)
  assert.equal(detail.restore.hasConfirmations, false)
  assert.equal(detail.restore.hasConflictSpaces, false)

  const wxml = readFileSync(WXML_FILE, 'utf8')
  ;['暂无成员关系', '暂无邀请记录', '暂无内容', '暂无生命周期记录', '暂无公开审核记录', '无解绑申请记录'].forEach((text) => {
    assert.ok(wxml.includes(text), `空态文案缺失：${text}`)
  })
})

test('空间详情：缺少标识不发请求；错误可重试同一 spaceId；关闭后旧响应丢弃', async () => {
  const page = await mountAdminPage()
  ok(takeHeld('/admin/space/list').options, { records: [spaceRow()], total: 1 })
  await settle()

  // 缺少 spaceId / 空事件：不发请求
  page.onOpenSpaceDetail({ currentTarget: { dataset: {} } })
  page.onOpenSpaceDetail({ currentTarget: { dataset: { spaceId: null } } })
  page.onOpenSpaceDetail({ currentTarget: { dataset: { spaceId: '' } } })
  page.onOpenSpaceDetail(null)
  assert.equal(heldCount('/admin/space/detail'), 0)
  assert.equal(page.data.detailVisible, false)

  // 打开 → 业务错误
  page.onOpenSpaceDetail({ currentTarget: { dataset: { spaceId: 204 } } })
  const first = takeHeld('/admin/space/detail')
  assert.deepEqual(first.data, { spaceId: 204 })
  bizError(first.options, '详情服务异常')
  await settle()
  assert.equal(page.data.detailVisible, true)
  assert.equal(page.data.detailLoading, false)
  assert.equal(page.data.detail, null)
  assert.equal(page.data.detailSpaceId, 204)
  assert.equal(page.data.detailError, '详情服务异常')

  // 重试：仍请求同一 spaceId，进入加载态
  page.onSpaceDetailRetry()
  const retry = takeHeld('/admin/space/detail')
  assert.deepEqual(retry.data, { spaceId: 204 })
  assert.equal(page.data.detailLoading, true)
  assert.equal(page.data.detailError, '')
  assert.equal(page.data.detail, null)
  ok(retry.options, spaceDetail({ spaceId: 204, spaceName: '重试成功' }))
  await settle()
  assert.equal(page.data.detailError, '')
  assert.equal(page.data.detailLoading, false)
  assert.equal(page.data.detail.spaceId, '204')
  assert.equal(page.data.detail.spaceName, '重试成功')

  // 关闭：清空详情并让在途请求失效
  page.onCloseSpaceDetail()
  assert.equal(page.data.detailVisible, false)
  assert.equal(page.data.detailLoading, false)
  assert.equal(page.data.detailError, '')
  assert.equal(page.data.detail, null)
  assert.equal(page.data.detailSpaceId, null)

  // 关闭后重试为无操作
  page.onSpaceDetailRetry()
  assert.equal(heldCount('/admin/space/detail'), 0)

  page.openSpaceDetail(205)
  const stale = takeHeld('/admin/space/detail')
  page.onCloseSpaceDetail()
  ok(stale.options, spaceDetail({ spaceId: 205, spaceName: '关闭后才到' }))
  await settle()
  assert.equal(page.data.detailVisible, false)
  assert.equal(page.data.detail, null)
  assert.equal(page.data.detailLoading, false)
  assert.equal(page.data.detailError, '')
})

test('空间详情：快速切换不同空间时旧详情响应 / 错误被丢弃', async () => {
  const page = await mountAdminPage()
  ok(takeHeld('/admin/space/list').options, { records: [], total: 0 })
  await settle()

  page.openSpaceDetail(301)
  const older = takeHeld('/admin/space/detail')
  page.openSpaceDetail(302)
  const newer = takeHeld('/admin/space/detail')
  assert.equal(page.data.detailSpaceId, 302)
  assert.equal(page.data.detailLoading, true)

  ok(newer.options, spaceDetail({ spaceId: 302, spaceName: '较新详情' }))
  await settle()
  assert.equal(page.data.detail.spaceId, '302')
  assert.equal(page.data.detail.spaceName, '较新详情')

  ok(older.options, spaceDetail({ spaceId: 301, spaceName: '较旧详情' }))
  await settle()
  assert.equal(page.data.detailSpaceId, 302)
  assert.equal(page.data.detail.spaceId, '302')
  assert.equal(page.data.detail.spaceName, '较新详情')
  assert.equal(page.data.detailLoading, false)

  // 旧请求失败晚到：不污染当前详情
  page.openSpaceDetail(303)
  const staleFail = takeHeld('/admin/space/detail')
  page.openSpaceDetail(304)
  const latest = takeHeld('/admin/space/detail')
  bizError(staleFail.options, '旧详情失败')
  await settle()
  assert.equal(page.data.detailError, '')
  assert.equal(page.data.detailLoading, true)
  ok(latest.options, spaceDetail({ spaceId: 304, spaceName: '最新详情' }))
  await settle()
  assert.equal(page.data.detailError, '')
  assert.equal(page.data.detail.spaceName, '最新详情')
  assert.equal(page.data.detailSpaceId, 304)
})

test('空间详情：分组 tab 切换（合法 key 生效、非法忽略），重新打开回到概览', async () => {
  const page = await mountAdminPage()
  ok(takeHeld('/admin/space/list').options, { records: [spaceRow()], total: 1 })
  await settle()

  assert.deepEqual(page.data.detailTabs, [
    { key: 'overview', label: '概览' },
    { key: 'members', label: '成员与邀请' },
    { key: 'content', label: '内容索引' },
    { key: 'lifecycle', label: '生命周期与恢复' },
  ])
  page.openSpaceDetail(401)
  ok(takeHeld('/admin/space/detail').options, spaceDetail({ spaceId: 401 }))
  await settle()
  assert.equal(page.data.activeTab, 'overview')

  page.onSwitchDetailTab({ currentTarget: { dataset: { tab: 'members' } } })
  assert.equal(page.data.activeTab, 'members')
  page.onSwitchDetailTab({ currentTarget: { dataset: { tab: 'content' } } })
  assert.equal(page.data.activeTab, 'content')
  page.onSwitchDetailTab({ currentTarget: { dataset: { tab: 'lifecycle' } } })
  assert.equal(page.data.activeTab, 'lifecycle')
  page.onSwitchDetailTab({ currentTarget: { dataset: { tab: 'restore' } } })
  assert.equal(page.data.activeTab, 'lifecycle')
  page.onSwitchDetailTab({ currentTarget: { dataset: {} } })
  assert.equal(page.data.activeTab, 'lifecycle')

  page.openSpaceDetail(402)
  assert.equal(page.data.activeTab, 'overview')
  ok(takeHeld('/admin/space/detail').options, spaceDetail({ spaceId: 402 }))
  await settle()
  assert.equal(page.data.detail.spaceId, '402')
})

/* ============================ 留档视图：切换与列表 ============================ */

test('留档视图：切换后按需加载；来回切换不重复请求；切走时关闭进行中的空间详情；非法视图忽略', async () => {
  const page = await mountAdminPage()
  ok(takeHeld('/admin/space/list').options, { records: [spaceRow()], total: 1 })
  await settle()
  assert.equal(page.data.view, 'spaces')

  // 非法视图名不产生任何影响
  page.onSwitchView({ currentTarget: { dataset: { view: 'plaza' } } })
  page.onSwitchView({ currentTarget: { dataset: {} } })
  assert.equal(page.data.view, 'spaces')
  assert.equal(heldCount('/admin/space/archive/list'), 0)

  // 先打开空间详情（加载完成）
  page.onOpenSpaceDetail({ currentTarget: { dataset: { spaceId: 101 } } })
  ok(takeHeld('/admin/space/detail').options, spaceDetail({ spaceId: 101 }))
  await settle()
  assert.equal(page.data.detailVisible, true)

  // 切到留档：关闭详情子视图 + 首次加载留档列表
  page.onSwitchView({ currentTarget: { dataset: { view: 'archives' } } })
  assert.equal(page.data.view, 'archives')
  assert.equal(page.data.detailVisible, false)
  assert.equal(page.data.detail, null)
  assert.equal(page.data.detailSpaceId, null)
  assert.equal(page.data.archiveDetailVisible, false)
  assert.equal(page.data.archiveLoading, true)
  let request = takeHeld('/admin/space/archive/list')
  assert.deepEqual(request.data, { current: 1, size: 10 })
  ok(request.options, { records: [archiveRow()], total: 23 })
  await settle()
  assert.equal(page.data.archiveLoaded, true)
  assert.equal(page.data.archiveRows.length, 1)
  assert.equal(page.data.archiveTotal, 23)
  assert.equal(page.data.archiveTotalPages, 3)
  assert.equal(page.data.archiveHasPrev, false)
  assert.equal(page.data.archiveHasNext, true)
  assert.equal(page.data.archiveCanLoadMore, true)

  // 重复点击当前视图：不请求
  page.onSwitchView({ currentTarget: { dataset: { view: 'archives' } } })
  assert.equal(heldCount('/admin/space/archive/list'), 0)

  // 切回空间列表：已加载过，不重复请求，列表状态仍在
  page.onSwitchView({ currentTarget: { dataset: { view: 'spaces' } } })
  assert.equal(page.data.view, 'spaces')
  assert.equal(page.data.spaceRows.length, 1)
  assert.equal(heldCount('/admin/space/list'), 0)
  assert.equal(heldCount('/admin/space/archive/list'), 0)
  await settle()

  // 再切回留档：同样不重复请求
  page.onSwitchView({ currentTarget: { dataset: { view: 'archives' } } })
  assert.equal(page.data.view, 'archives')
  assert.equal(page.data.archiveRows.length, 1)
  assert.equal(heldCount('/admin/space/archive/list'), 0)
  assert.equal(heldCount('/admin/space/list'), 0)
})

test('留档列表：成功装载字段映射（状态三分支、冲突、留档数量、公开信息）', async () => {
  const page = await mountAdminPage()
  ok(takeHeld('/admin/space/list').options, { records: [], total: 0 })
  await settle()
  page.onSwitchView({ currentTarget: { dataset: { view: 'archives' } } })

  ok(takeHeld('/admin/space/archive/list').options, {
    records: [
      archiveRow(),
      archiveRow({
        archiveId: 502,
        spaceId: 202,
        spaceCode: 'SP-202',
        spaceName: '可恢复空间',
        archiveRound: null,
        restoredAt: null,
        restorable: true,
        restoreBlockReason: null,
        spaceDestroyed: false,
        conflicts: [],
      }),
      archiveRow({
        archiveId: 503,
        spaceId: 303,
        spaceName: '已恢复空间',
        restoredAt: '2026-06-10 10:00:00',
        restorable: false,
        restoreBlockReason: '历史原因',
        spaceDestroyed: false,
        archiveMemberCount: 2,
      }),
    ],
    total: 23,
  })
  await settle()

  assert.equal(page.data.archiveLoading, false)
  assert.equal(page.data.archiveError, '')
  assert.equal(page.data.archiveLoaded, true)
  assert.equal(page.data.archiveRows.length, 3)
  assert.equal(page.data.archiveTotal, 23)
  assert.equal(page.data.archiveCurrent, 1)
  assert.equal(page.data.archiveTotalPages, 3)

  const first = page.data.archiveRows[0]
  assert.equal(first.archiveId, 501)
  assert.equal(first.spaceId, '101')
  assert.equal(first.spaceCode, 'SP-101')
  assert.equal(first.spaceName, '星河小筑')
  assert.equal(first.archiveRound, 2)
  assert.equal(first.creatorDisplayName, '阿星')
  assert.equal(first.creatorAmourId, 'A001')
  assert.equal(first.destroyedByDisplayName, '阿星')
  assert.equal(first.destroyedByAmourId, 'A001')
  assert.equal(first.destroyedAt, '2026-06-01 12:00:00')
  assert.equal(first.hasRestoredAt, false)
  assert.equal(first.restoredLine, '')
  assert.equal(first.statusLabel, '存在冲突')
  assert.equal(first.statusTone, 'rose')
  assert.equal(first.blockReason, '存在未处理的冲突空间')
  assert.equal(first.hasBlockReason, true)
  assert.equal(first.restorable, false)
  assert.equal(first.statusBeforeText, '等待绑定')
  assert.equal(first.visibilityBeforeText, '—')
  assert.equal(first.archiveMemberCount, 1)
  assert.equal(first.archiveStoryCount, 2)
  assert.equal(first.archivePhotoCount, 3)
  assert.equal(first.archiveMessageCount, 4)
  assert.equal(first.archiveAnniversaryCount, 5)
  assert.equal(first.totalContent, 14)
  assert.equal(first.contentBreakdown, '故事 2 · 照片 3 · 留言 4 · 纪念日 5')
  assert.equal(first.fileResourceCount, 6)
  assert.equal(first.spaceDestroyed, true)
  assert.equal(first.spaceDestroyedText, '是（仍为已销毁状态）')
  assert.equal(first.hasConflicts, true)
  assert.equal(first.conflictsCount, 1)
  assert.deepEqual(first.conflicts.map(item => item.line), ['成员已加入其他空间：创建者已在其他空间绑定'])

  const second = page.data.archiveRows[1]
  assert.equal(second.archiveRound, 1, 'archiveRound 为空回退 1')
  assert.equal(second.statusLabel, '可恢复')
  assert.equal(second.statusTone, 'amber')
  assert.equal(second.restorable, true)
  assert.equal(second.blockReason, '')
  assert.equal(second.hasBlockReason, false)
  assert.equal(second.spaceDestroyed, false)
  assert.equal(second.spaceDestroyedText, '否（已被恢复或改写）')
  assert.equal(second.hasConflicts, false)
  assert.equal(second.conflictsCount, 0)

  const third = page.data.archiveRows[2]
  assert.equal(third.statusLabel, '已恢复')
  assert.equal(third.statusTone, 'emerald')
  assert.equal(third.hasRestoredAt, true)
  assert.equal(third.restoredLine, '恢复于 2026-06-10 10:00:00')
  assert.equal(third.blockReason, '')
  assert.equal(third.hasBlockReason, false)
  assert.equal(third.archiveMemberCount, 2)
})

test('留档列表：缺省字段降级、空态、错误 + 重试、加载更多失败保留已有行', async () => {
  const page = await mountAdminPage()
  ok(takeHeld('/admin/space/list').options, { records: [], total: 0 })
  await settle()
  page.onSwitchView({ currentTarget: { dataset: { view: 'archives' } } })

  // 缺省字段 + 空列表
  ok(takeHeld('/admin/space/archive/list').options, {
    records: [
      { archiveId: 601, spaceName: '', spaceCode: null, archiveRound: null, restorable: null, conflicts: null },
    ],
    total: 1,
  })
  await settle()
  assert.equal(page.data.archiveRows.length, 1)
  const fallback = page.data.archiveRows[0]
  assert.equal(fallback.archiveId, 601)
  assert.equal(fallback.spaceId, '—')
  assert.equal(fallback.spaceName, '未命名空间')
  assert.equal(fallback.spaceCode, '—')
  assert.equal(fallback.archiveRound, 1)
  assert.equal(fallback.creatorDisplayName, '恋人')
  assert.equal(fallback.creatorAmourId, '—')
  assert.equal(fallback.destroyedByDisplayName, '恋人')
  assert.equal(fallback.destroyedByAmourId, '—')
  assert.equal(fallback.destroyedAt, '—')
  assert.equal(fallback.statusLabel, '存在冲突')
  assert.equal(fallback.statusTone, 'rose')
  assert.equal(fallback.restorable, false)
  assert.equal(fallback.visibilityBeforeText, '—')
  assert.equal(fallback.totalContent, 0)
  assert.equal(fallback.archiveMemberCount, 0)
  assert.equal(fallback.fileResourceCount, 0)
  assert.equal(fallback.spaceDestroyed, false)
  assert.equal(fallback.hasConflicts, false)
  assert.equal(fallback.conflictsCount, 0)

  // 空态
  page.onArchiveRefresh()
  ok(takeHeld('/admin/space/archive/list').options, { records: [], total: 0 })
  await settle()
  assert.deepEqual(page.data.archiveRows, [])
  assert.equal(page.data.archiveTotal, 0)
  assert.equal(page.data.archiveLoaded, true)
  assert.equal(page.data.archiveLoading, false)
  assert.equal(page.data.archiveError, '')

  // 业务错误
  page.onArchiveRefresh()
  bizError(takeHeld('/admin/space/archive/list').options, '留档查询异常')
  await settle()
  assert.equal(page.data.archiveError, '留档查询异常')
  assert.equal(page.data.archiveRows.length, 0)
  assert.equal(page.data.archiveLoaded, true)
  assert.equal(page.data.archiveLoading, false)

  // 网络错误
  page.onArchiveRetry()
  networkFail(takeHeld('/admin/space/archive/list').options)
  await settle()
  assert.equal(page.data.archiveError, '网络异常，请检查网络后重试')
  assert.equal(page.data.archiveLoading, false)

  // 重试成功
  page.onArchiveRetry()
  let request = takeHeld('/admin/space/archive/list')
  assert.deepEqual(request.data, { current: 1, size: 10 })
  ok(request.options, {
    records: Array.from({ length: 10 }, (_, index) => archiveRow({ archiveId: 700 + index, spaceName: `留档 ${index + 1}` })),
    total: 25,
  })
  await settle()
  assert.equal(page.data.archiveError, '')
  assert.equal(page.data.archiveRows.length, 10)
  assert.equal(page.data.archiveTotal, 25)
  assert.equal(page.data.archiveTotalPages, 3)
  assert.equal(page.data.archiveCanLoadMore, true)

  // 加载更多失败：保留已有行，可重试同一目标页
  page.onArchiveLoadMore()
  request = takeHeld('/admin/space/archive/list')
  assert.deepEqual(request.data, { current: 2, size: 10 })
  bizError(request.options, '留档追加失败')
  await settle()
  assert.equal(page.data.archiveError, '留档追加失败')
  assert.equal(page.data.archiveRows.length, 10)
  assert.equal(page.data.archiveRows[0].archiveId, 700)
  assert.equal(page.data.archiveLoading, false)
  assert.equal(page.data.archiveCurrent, 1)
  assert.equal(page.data.archiveCanLoadMore, true)

  page.onArchiveLoadMore()
  request = takeHeld('/admin/space/archive/list')
  assert.deepEqual(request.data, { current: 2, size: 10 })
  ok(request.options, {
    records: Array.from({ length: 5 }, (_, index) => archiveRow({ archiveId: 710 + index, spaceName: `续页 ${index + 1}` })),
    total: 25,
  })
  await settle()
  assert.equal(page.data.archiveError, '')
  assert.equal(page.data.archiveRows.length, 15)
  assert.equal(page.data.archiveRows[14].archiveId, 714)
  assert.equal(page.data.archiveCurrent, 2)
  assert.equal(page.data.archiveLoading, false)
})

test('留档列表：keyword / restored 筛选（false / true）、重置、刷新保持筛选', async () => {
  const page = await mountAdminPage()
  ok(takeHeld('/admin/space/list').options, { records: [], total: 0 })
  await settle()
  page.onSwitchView({ currentTarget: { dataset: { view: 'archives' } } })
  ok(takeHeld('/admin/space/archive/list').options, { records: [], total: 0 })
  await settle()
  assert.deepEqual(page.data.archiveQuery, { keyword: '', restored: null })

  // 输入关键字不立即发请求
  const before = adminRequests().length
  page.onArchiveKeywordInput({ detail: { value: ' 旧梦 ' } })
  assert.equal(adminRequests().length, before)
  assert.equal(page.data.archiveQuery.keyword, ' 旧梦 ')

  // 未恢复 → restored:false 必须发出（false 不能被 compactPayload 丢掉）
  page.onArchiveRestoredChange({ detail: { value: 1 } })
  let request = takeHeld('/admin/space/archive/list')
  assert.deepEqual(request.data, { current: 1, size: 10, keyword: '旧梦', restored: false })
  assert.equal(request.data.restored, false)
  assert.equal(page.data.archiveRestoredIndex, 1)
  assert.equal(page.data.archiveRestoredLabel, '未恢复')
  assert.equal(page.data.archiveQuery.restored, false)
  ok(request.options, { records: [], total: 0 })
  await settle()

  // 已恢复 → restored:true
  page.onArchiveRestoredChange({ detail: { value: 2 } })
  request = takeHeld('/admin/space/archive/list')
  assert.deepEqual(request.data, { current: 1, size: 10, keyword: '旧梦', restored: true })
  assert.equal(request.data.restored, true)
  assert.equal(page.data.archiveRestoredLabel, '已恢复')
  assert.equal(page.data.archiveQuery.restored, true)
  ok(request.options, { records: [], total: 0 })
  await settle()

  // 修改关键字后确认查询
  page.onArchiveKeywordInput({ detail: { value: '  星河  ' } })
  page.onArchiveKeywordConfirm()
  request = takeHeld('/admin/space/archive/list')
  assert.deepEqual(request.data, { current: 1, size: 10, keyword: '星河', restored: true })
  ok(request.options, { records: [archiveRow()], total: 25 })
  await settle()

  // 翻到第 2 页再刷新：筛选与页码均保留
  page.onArchiveNext()
  request = takeHeld('/admin/space/archive/list')
  assert.deepEqual(request.data, { current: 2, size: 10, keyword: '星河', restored: true })
  ok(request.options, { records: [archiveRow({ archiveId: 801 })], total: 25 })
  await settle()
  assert.equal(page.data.archiveCurrent, 2)

  page.onArchiveRefresh()
  request = takeHeld('/admin/space/archive/list')
  assert.deepEqual(request.data, { current: 2, size: 10, keyword: '星河', restored: true })
  ok(request.options, { records: [archiveRow({ archiveId: 801 })], total: 25 })
  await settle()
  assert.equal(page.data.archiveCurrent, 2)
  assert.equal(page.data.archiveRows[0].archiveId, 801)

  // 重置：清空关键字、恢复状态、页码
  page.onArchiveReset()
  request = takeHeld('/admin/space/archive/list')
  assert.deepEqual(request.data, { current: 1, size: 10 })
  assert.equal('keyword' in request.data, false)
  assert.equal('restored' in request.data, false)
  assert.deepEqual(page.data.archiveQuery, { keyword: '', restored: null })
  assert.equal(page.data.archiveRestoredIndex, 0)
  assert.equal(page.data.archiveRestoredLabel, '全部留档状态')
  assert.equal(page.data.archiveCurrent, 1)
  ok(request.options, { records: [], total: 0 })
  await settle()

  // 在第 2 页修改恢复筛选：回到第 1 页
  page.onArchiveRefresh()
  ok(takeHeld('/admin/space/archive/list').options, { records: [archiveRow()], total: 25 })
  await settle()
  page.onArchiveNext()
  ok(takeHeld('/admin/space/archive/list').options, { records: [archiveRow({ archiveId: 802 })], total: 25 })
  await settle()
  assert.equal(page.data.archiveCurrent, 2)
  page.onArchiveRestoredChange({ detail: { value: 1 } })
  request = takeHeld('/admin/space/archive/list')
  assert.deepEqual(request.data, { current: 1, size: 10, restored: false })
  assert.equal(page.data.archiveCurrent, 1)
  ok(request.options, { records: [], total: 0 })
  await settle()

  // 非法 index 归零为全部
  page.onArchiveRestoredChange({ detail: { value: 99 } })
  request = takeHeld('/admin/space/archive/list')
  assert.deepEqual(request.data, { current: 1, size: 10 })
  assert.equal(page.data.archiveRestoredLabel, '全部留档状态')
  assert.equal(page.data.archiveQuery.restored, null)
  ok(request.options, { records: [], total: 0 })
  await settle()
})

test('留档列表：分页（下一页 / 加载更多 / 上一页）、加载中保护与过期响应丢弃', async () => {
  const page = await mountAdminPage()
  ok(takeHeld('/admin/space/list').options, { records: [], total: 0 })
  await settle()
  page.onSwitchView({ currentTarget: { dataset: { view: 'archives' } } })
  ok(takeHeld('/admin/space/archive/list').options, {
    records: Array.from({ length: 10 }, (_, index) => archiveRow({ archiveId: 1 + index, spaceName: `留档 ${index + 1}` })),
    total: 23,
  })
  await settle()
  assert.equal(page.data.archiveTotalPages, 3)
  assert.equal(page.data.archiveHasPrev, false)
  assert.equal(page.data.archiveHasNext, true)
  assert.equal(page.data.archiveCanLoadMore, true)

  // 下一页 → 第 2 页
  page.onArchiveNext()
  let request = takeHeld('/admin/space/archive/list')
  assert.deepEqual(request.data, { current: 2, size: 10 })
  assert.equal(page.data.archiveCurrent, 2)
  assert.equal(page.data.archiveLoading, true)
  page.onArchiveNext()
  page.onArchivePrev()
  page.onArchiveLoadMore()
  assert.equal(heldCount('/admin/space/archive/list'), 0, '加载中不应重复发请求')
  ok(request.options, {
    records: Array.from({ length: 10 }, (_, index) => archiveRow({ archiveId: 11 + index, spaceName: `留档 ${index + 11}` })),
    total: 23,
  })
  await settle()
  assert.equal(page.data.archiveCurrent, 2)
  assert.equal(page.data.archiveRows.length, 10)
  assert.equal(page.data.archiveRows[0].archiveId, 11)
  assert.equal(page.data.archiveHasPrev, true)
  assert.equal(page.data.archiveHasNext, true)
  assert.equal(page.data.archiveCanLoadMore, true)
  assert.equal(page.data.archiveLoading, false)

  // 加载更多 → 追加第 3 页
  page.onArchiveLoadMore()
  request = takeHeld('/admin/space/archive/list')
  assert.deepEqual(request.data, { current: 3, size: 10 })
  ok(request.options, {
    records: Array.from({ length: 3 }, (_, index) => archiveRow({ archiveId: 21 + index, spaceName: `留档 ${index + 21}` })),
    total: 23,
  })
  await settle()
  assert.equal(page.data.archiveCurrent, 3)
  assert.equal(page.data.archiveRows.length, 13)
  assert.equal(page.data.archiveRows[0].archiveId, 11)
  assert.equal(page.data.archiveRows[12].archiveId, 23)
  assert.equal(page.data.archiveHasPrev, true)
  assert.equal(page.data.archiveHasNext, false)
  assert.equal(page.data.archiveCanLoadMore, false)

  // 末页：不再请求
  page.onArchiveLoadMore()
  page.onArchiveNext()
  assert.equal(heldCount('/admin/space/archive/list'), 0)

  // 上一页 → 第 2 页整页替换
  page.onArchivePrev()
  ok(takeHeld('/admin/space/archive/list').options, {
    records: Array.from({ length: 10 }, (_, index) => archiveRow({ archiveId: 11 + index })),
    total: 23,
  })
  await settle()
  assert.equal(page.data.archiveCurrent, 2)
  assert.equal(page.data.archiveRows.length, 10)
  assert.equal(page.data.archiveHasPrev, true)
  assert.equal(page.data.archiveHasNext, true)

  // 竞态：旧筛选响应晚到被丢弃
  page.onArchiveKeywordInput({ detail: { value: '新' } })
  page.onArchiveKeywordConfirm()
  const older = takeHeld('/admin/space/archive/list')
  page.onArchiveRefresh()
  const newer = takeHeld('/admin/space/archive/list')
  ok(newer.options, { records: [archiveRow({ archiveId: 901, spaceName: '新留档' })], total: 1 })
  await settle()
  assert.equal(page.data.archiveRows.length, 1)
  assert.equal(page.data.archiveRows[0].spaceName, '新留档')
  assert.equal(page.data.archiveTotal, 1)

  ok(older.options, { records: [archiveRow({ archiveId: 900, spaceName: '旧留档' })], total: 50 })
  await settle()
  assert.equal(page.data.archiveRows.length, 1)
  assert.equal(page.data.archiveRows[0].archiveId, 901)
  assert.equal(page.data.archiveRows[0].spaceName, '新留档')
  assert.equal(page.data.archiveTotal, 1)
  assert.equal(page.data.archiveLoading, false)
  assert.equal(page.data.archiveError, '')
})

/* ============================ 留档详情 ============================ */

test('留档详情：加载 → 成功装载字段、完整性、冲突、成员与生命周期', async () => {
  const page = await mountAdminPage()
  ok(takeHeld('/admin/space/list').options, { records: [], total: 0 })
  await settle()
  page.onSwitchView({ currentTarget: { dataset: { view: 'archives' } } })
  ok(takeHeld('/admin/space/archive/list').options, { records: [archiveRow()], total: 1 })
  await settle()

  page.onOpenArchiveDetail({ currentTarget: { dataset: { archiveId: 501 } } })
  const request = takeHeld('/admin/space/archive/detail')
  assert.equal(request.path, '/admin/space/archive/detail')
  assert.deepEqual(request.data, { archiveId: 501 })
  assert.equal(page.data.archiveDetailVisible, true)
  assert.equal(page.data.archiveDetailLoading, true)
  assert.equal(page.data.archiveDetailError, '')
  assert.equal(page.data.archiveDetail, null)
  assert.equal(page.data.archiveDetailId, 501)

  ok(request.options, archiveDetail())
  await settle()
  assert.equal(page.data.archiveDetailVisible, true)
  assert.equal(page.data.archiveDetailLoading, false)
  assert.equal(page.data.archiveDetailError, '')

  const detail = page.data.archiveDetail
  assert.equal(detail.archiveId, '501')
  assert.equal(detail.spaceId, '101')
  assert.equal(detail.spaceCode, 'SP-101')
  assert.equal(detail.spaceName, '星河小筑')
  assert.equal(detail.description, '旧档案')
  assert.equal(detail.archiveRound, 2)
  assert.equal(detail.statusLabel, '存在冲突')
  assert.equal(detail.statusTone, 'rose')
  assert.equal(detail.restoredAt, '尚未恢复')
  assert.equal(detail.hasRestoredAt, false)
  assert.equal(detail.blockBanner, '当前无法恢复：存在未处理的冲突空间')
  assert.equal(detail.hasBlockBanner, true)
  assert.equal(detail.restorableText, '不可恢复')
  assert.equal(detail.restoreBlockReason, '存在未处理的冲突空间')
  assert.deepEqual(detail.counts, { storyCount: 2, photoCount: 3, messageCount: 4, anniversaryCount: 5 })
  assert.deepEqual(detail.basicFields.map(field => [field.label, field.value]), [
    ['销毁时间', '2026-06-01 12:00:00'],
    ['恢复时间', '尚未恢复'],
    ['创建者', '阿星（A001）'],
    ['销毁操作者', '阿星（A001）'],
    ['销毁前状态', '等待绑定'],
    ['销毁前公开状态', '私密'],
    ['当前空间状态', '已销毁'],
    ['空间仍为已销毁', '是'],
    ['可恢复', '否'],
    ['恢复阻止原因', '存在未处理的冲突空间'],
    ['图片资源引用', '13 个'],
    ['快照版本', 'v7'],
  ])
  assert.deepEqual(detail.integrityItems.map(item => [item.label, item.value]), [
    ['成员', 1],
    ['故事章节', 6],
    ['故事图片', 8],
    ['相册分类', 7],
    ['留言回复', 9],
    ['空间配置', 10],
    ['审核提交', 11],
    ['已发布版本', 12],
  ])
  assert.equal(detail.hasConflicts, true)
  assert.deepEqual(detail.conflicts.map(item => [item.line, item.hasSpace, item.conflictSpaceLine]), [
    ['成员已加入其他空间：创建者已在其他空间绑定', true, 'ID 302 · 新生'],
    ['DATA_STALE：—', false, ''],
  ])

  assert.equal(detail.hasMembers, true)
  assert.equal(detail.members.length, 2)
  assert.deepEqual(
    detail.members.map(item => pick(item, ['displayName', 'initial', 'avatar', 'roleText', 'amourId', 'statusText', 'joinedAt', 'leftAt', 'hasLeftAt'])),
    [
      {
        displayName: '阿星',
        initial: '阿',
        avatar: 'https://img.example.com/a001.png',
        roleText: '创建者',
        amourId: 'A001',
        statusText: '正常',
        joinedAt: '2026-01-01 10:00:00',
        leftAt: '—',
        hasLeftAt: false,
      },
      {
        displayName: '阿河',
        initial: '阿',
        avatar: '',
        roleText: '另一半',
        amourId: 'A002',
        statusText: '已退出',
        joinedAt: '2026-01-02 10:00:00',
        leftAt: '2026-03-01 10:00:00',
        hasLeftAt: true,
      },
    ],
  )
  assert.equal(detail.hasTimeline, true)
  assert.deepEqual(
    detail.timeline.map(event => [event.time, event.title, event.description, event.hasDescription]),
    [
      ['2025-05-01 08:00:00', '空间创建', '阿星创建了空间', true],
      ['2026-02-02 00:00:00', '双方解绑', '—', false],
    ],
  )
})

test('留档详情：已恢复分支与空数据回退（— / 空态 / 尚未恢复）', async () => {
  const page = await mountAdminPage()
  ok(takeHeld('/admin/space/list').options, { records: [], total: 0 })
  await settle()
  page.onSwitchView({ currentTarget: { dataset: { view: 'archives' } } })
  ok(takeHeld('/admin/space/archive/list').options, { records: [archiveRow()], total: 1 })
  await settle()

  // 已恢复分支
  page.onOpenArchiveDetail({ currentTarget: { dataset: { archiveId: 502 } } })
  ok(takeHeld('/admin/space/archive/detail').options, archiveDetail({
    archiveId: 502,
    restorable: true,
    restoreBlockReason: null,
    restoredAt: '2026-07-01 08:00:00',
    spaceDestroyed: false,
    currentSpaceStatusText: '等待绑定',
    conflicts: [],
  }))
  await settle()
  let detail = page.data.archiveDetail
  assert.equal(detail.archiveId, '502')
  assert.equal(detail.statusLabel, '已恢复')
  assert.equal(detail.statusTone, 'emerald')
  assert.equal(detail.restoredAt, '2026-07-01 08:00:00')
  assert.equal(detail.hasRestoredAt, true)
  assert.equal(detail.blockBanner, '')
  assert.equal(detail.hasBlockBanner, false)
  assert.equal(detail.restorableText, '可恢复')
  assert.deepEqual(kv(detail.basicFields), {
    销毁时间: '2026-06-01 12:00:00',
    恢复时间: '2026-07-01 08:00:00',
    创建者: '阿星（A001）',
    销毁操作者: '阿星（A001）',
    销毁前状态: '等待绑定',
    销毁前公开状态: '私密',
    当前空间状态: '等待绑定',
    空间仍为已销毁: '否',
    可恢复: '是',
    恢复阻止原因: '—',
    图片资源引用: '13 个',
    快照版本: 'v7',
  })
  assert.equal(detail.hasConflicts, false)
  assert.deepEqual(detail.conflicts, [])

  // 空数据回退
  page.onCloseArchiveDetail()
  page.onOpenArchiveDetail({ currentTarget: { dataset: { archiveId: 999 } } })
  ok(takeHeld('/admin/space/archive/detail').options, {})
  await settle()
  detail = page.data.archiveDetail
  assert.equal(detail.archiveId, '—')
  assert.equal(detail.spaceId, '—')
  assert.equal(detail.spaceCode, '—')
  assert.equal(detail.spaceName, '未命名空间')
  assert.equal(detail.description, '暂无空间简介')
  assert.equal(detail.archiveRound, 1)
  assert.equal(detail.statusLabel, '存在冲突')
  assert.equal(detail.statusTone, 'rose')
  assert.equal(detail.restoredAt, '尚未恢复')
  assert.equal(detail.hasRestoredAt, false)
  assert.equal(detail.blockBanner, '')
  assert.equal(detail.hasBlockBanner, false)
  assert.equal(detail.restorableText, '不可恢复')
  assert.equal(detail.restoreBlockReason, '—')
  assert.deepEqual(detail.counts, { storyCount: 0, photoCount: 0, messageCount: 0, anniversaryCount: 0 })
  assert.deepEqual(kv(detail.basicFields), {
    销毁时间: '—',
    恢复时间: '尚未恢复',
    创建者: '恋人（—）',
    销毁操作者: '恋人（—）',
    销毁前状态: '—',
    销毁前公开状态: '—',
    当前空间状态: '—',
    空间仍为已销毁: '否',
    可恢复: '否',
    恢复阻止原因: '—',
    图片资源引用: '0 个',
    快照版本: 'v—',
  })
  assert.deepEqual(detail.integrityItems.map(item => [item.label, item.value]), [
    ['成员', 0],
    ['故事章节', 0],
    ['故事图片', 0],
    ['相册分类', 0],
    ['留言回复', 0],
    ['空间配置', 0],
    ['审核提交', 0],
    ['已发布版本', 0],
  ])
  assert.deepEqual(detail.conflicts, [])
  assert.equal(detail.hasConflicts, false)
  assert.deepEqual(detail.members, [])
  assert.equal(detail.hasMembers, false)
  assert.deepEqual(detail.timeline, [])
  assert.equal(detail.hasTimeline, false)

  const wxml = readFileSync(WXML_FILE, 'utf8')
  ;['留档中没有成员记录', '暂无生命周期记录'].forEach((text) => {
    assert.ok(wxml.includes(text), `留档空态文案缺失：${text}`)
  })
})

test('留档详情：缺少标识不发请求；错误可重试同一 archiveId；关闭 / 切换竞态丢弃旧响应', async () => {
  const page = await mountAdminPage()
  ok(takeHeld('/admin/space/list').options, { records: [], total: 0 })
  await settle()
  page.onSwitchView({ currentTarget: { dataset: { view: 'archives' } } })
  ok(takeHeld('/admin/space/archive/list').options, { records: [archiveRow()], total: 1 })
  await settle()

  // 缺少 archiveId：不发请求
  page.onOpenArchiveDetail({ currentTarget: { dataset: {} } })
  page.onOpenArchiveDetail({ currentTarget: { dataset: { archiveId: null } } })
  page.onOpenArchiveDetail({ currentTarget: { dataset: { archiveId: '' } } })
  page.onOpenArchiveDetail(null)
  assert.equal(heldCount('/admin/space/archive/detail'), 0)
  assert.equal(page.data.archiveDetailVisible, false)

  // 业务错误
  page.onOpenArchiveDetail({ currentTarget: { dataset: { archiveId: 601 } } })
  const first = takeHeld('/admin/space/archive/detail')
  assert.deepEqual(first.data, { archiveId: 601 })
  bizError(first.options, '留档详情服务异常')
  await settle()
  assert.equal(page.data.archiveDetailVisible, true)
  assert.equal(page.data.archiveDetailLoading, false)
  assert.equal(page.data.archiveDetail, null)
  assert.equal(page.data.archiveDetailId, 601)
  assert.equal(page.data.archiveDetailError, '留档详情服务异常')

  // 重试同一 archiveId
  page.onArchiveDetailRetry()
  const retry = takeHeld('/admin/space/archive/detail')
  assert.deepEqual(retry.data, { archiveId: 601 })
  assert.equal(page.data.archiveDetailLoading, true)
  assert.equal(page.data.archiveDetailError, '')
  assert.equal(page.data.archiveDetail, null)
  ok(retry.options, archiveDetail({ archiveId: 601, spaceName: '留档重试成功' }))
  await settle()
  assert.equal(page.data.archiveDetailError, '')
  assert.equal(page.data.archiveDetailLoading, false)
  assert.equal(page.data.archiveDetail.archiveId, '601')
  assert.equal(page.data.archiveDetail.spaceName, '留档重试成功')

  // 关闭：清空并让在途请求失效
  page.onCloseArchiveDetail()
  assert.equal(page.data.archiveDetailVisible, false)
  assert.equal(page.data.archiveDetailLoading, false)
  assert.equal(page.data.archiveDetailError, '')
  assert.equal(page.data.archiveDetail, null)
  assert.equal(page.data.archiveDetailId, null)
  page.onArchiveDetailRetry()
  assert.equal(heldCount('/admin/space/archive/detail'), 0)

  page.openArchiveDetail(602)
  const stale = takeHeld('/admin/space/archive/detail')
  page.onCloseArchiveDetail()
  ok(stale.options, archiveDetail({ archiveId: 602, spaceName: '关闭后才到' }))
  await settle()
  assert.equal(page.data.archiveDetailVisible, false)
  assert.equal(page.data.archiveDetail, null)
  assert.equal(page.data.archiveDetailLoading, false)

  // 切换竞态：旧详情响应晚到被丢弃
  page.openArchiveDetail(701)
  const older = takeHeld('/admin/space/archive/detail')
  page.openArchiveDetail(702)
  const newer = takeHeld('/admin/space/archive/detail')
  assert.equal(page.data.archiveDetailId, 702)
  ok(newer.options, archiveDetail({ archiveId: 702, spaceName: '较新留档' }))
  await settle()
  assert.equal(page.data.archiveDetail.spaceId, '101')
  assert.equal(page.data.archiveDetail.spaceName, '较新留档')
  assert.equal(page.data.archiveDetail.archiveId, '702')

  ok(older.options, archiveDetail({ archiveId: 701, spaceName: '较旧留档' }))
  await settle()
  assert.equal(page.data.archiveDetailId, 702)
  assert.equal(page.data.archiveDetail.archiveId, '702')
  assert.equal(page.data.archiveDetail.spaceName, '较新留档')
  assert.equal(page.data.archiveDetailLoading, false)

  // 旧请求失败晚到：不污染当前留档详情
  page.openArchiveDetail(703)
  const staleFail = takeHeld('/admin/space/archive/detail')
  page.openArchiveDetail(704)
  const latest = takeHeld('/admin/space/archive/detail')
  networkFail(staleFail.options)
  await settle()
  assert.equal(page.data.archiveDetailError, '')
  assert.equal(page.data.archiveDetailLoading, true)
  ok(latest.options, archiveDetail({ archiveId: 704, spaceName: '最新留档' }))
  await settle()
  assert.equal(page.data.archiveDetailError, '')
  assert.equal(page.data.archiveDetailLoading, false)
  assert.equal(page.data.archiveDetail.spaceName, '最新留档')
})

test('视图切换会关闭留档详情并使其在途请求失效', async () => {
  const page = await mountAdminPage()
  ok(takeHeld('/admin/space/list').options, { records: [], total: 0 })
  await settle()
  page.onSwitchView({ currentTarget: { dataset: { view: 'archives' } } })
  ok(takeHeld('/admin/space/archive/list').options, { records: [archiveRow()], total: 1 })
  await settle()

  page.onOpenArchiveDetail({ currentTarget: { dataset: { archiveId: 801 } } })
  const pending = takeHeld('/admin/space/archive/detail')
  assert.equal(page.data.archiveDetailVisible, true)

  page.onSwitchView({ currentTarget: { dataset: { view: 'spaces' } } })
  assert.equal(page.data.view, 'spaces')
  assert.equal(page.data.archiveDetailVisible, false)
  assert.equal(page.data.archiveDetailLoading, false)
  assert.equal(page.data.archiveDetailError, '')
  assert.equal(page.data.archiveDetail, null)
  assert.equal(page.data.archiveDetailId, null)

  ok(pending.options, archiveDetail({ archiveId: 801, spaceName: '切走后到达' }))
  await settle()
  assert.equal(page.data.archiveDetailVisible, false)
  assert.equal(page.data.archiveDetail, null)
  assert.equal(page.data.archiveDetailLoading, false)
})

/* ============================ 返回层级（逐级返回） ============================ */

test('iOS 空间和留档详情各自压入真实页面栈，返回到原列表', async () => {
  const list = await mountAdminPage()
  ok(takeHeld('/admin/space/plaza-switch/query').options, { enabled: true })
  ok(takeHeld('/admin/space/list').options, { total: 1, records: [spaceRow()] })
  await settle()
  wx.getDeviceInfo = () => ({ platform: 'ios' })
  list.onOpenSpaceDetail({ currentTarget: { dataset: { spaceId: 101 } } })
  let detail = createPage()
  let load = detail.onLoad({ detailId: '101' })
  await settle()
  ok(takeHeld('/admin/space/detail').options, spaceDetail())
  await load
  assert.equal(detail.data.nativeDetail, true)
  assert.equal(detail.data.containerVisible, false)
  assert.equal(detail.data.detailVisible, true)
  detail.onCloseSpaceDetail()
  assert.equal(list.data.detailVisible, false)

  list.onSwitchView({ currentTarget: { dataset: { view: 'archives' } } })
  ok(takeHeld('/admin/space/archive/list').options, { total: 1, records: [archiveRow()] })
  await settle()
  list.onOpenArchiveDetail({ currentTarget: { dataset: { archiveId: 501 } } })
  detail = createPage()
  load = detail.onLoad({ detailId: '501', view: 'archives' })
  await settle()
  ok(takeHeld('/admin/space/archive/detail').options, archiveDetail())
  await load
  assert.equal(detail.data.nativeDetail, true)
  assert.equal(detail.data.containerVisible, false)
  assert.equal(detail.data.archiveDetailVisible, true)
  detail.onCloseArchiveDetail()
  assert.equal(list.data.archiveDetailVisible, false)
  assert.equal(list.data.view, 'archives')
  assert.deepEqual(navigations, [
    { type: 'navigateTo', url: '/pages/admin-space/index?detailId=101' },
    { type: 'navigateBack', delta: 1, url: '' },
    { type: 'navigateTo', url: '/pages/admin-space/index?detailId=501&view=archives' },
    { type: 'navigateBack', delta: 1, url: '' },
  ])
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
  assert.match(wxml, /<page-container[^>]*custom-style="\{\{containerStyle\}\}"/, '容器定位在导航栏以下')
  assert.match(wxml, /<page-container[^>]*bind:beforeleave="onDetailBeforeLeave"/)
  assert.match(wxml, /<page-container[^>]*bind:afterleave="onDetailAfterLeave"/, '离场动画结束后收尾关闭态')
  assert.match(wxml, /scroll-top="\{\{listScrollTop\}\}"/, '列表滚动位置由 scroll-top 对齐恢复')
  assert.match(wxml, /bindscroll="onListScroll"/, '记录列表滚动位置')
  assert.match(wxml, /style="transform: translateX\(\{\{detailOffset\}\}px\);"/)
  assert.match(wxml, /style="transform: translateX\(\{\{archiveDetailOffset\}\}px\);"/)
})

test('返回层级：空间详情打开时导航栏返回 / 右滑返回只关闭详情回到空间列表，列表态再次返回才退出本页', async () => {
  const page = await mountAdminPage()
  ok(takeHeld('/admin/space/list').options, { records: [spaceRow()], total: 1 })
  await settle()
  page.onOpenSpaceDetail({ currentTarget: { dataset: { spaceId: 101 } } })
  ok(takeHeld('/admin/space/detail').options, spaceDetail())
  await settle()
  assert.equal(page.data.detailDragging, false, '打开详情时启用入场过渡')
  assert.equal(page.data.detailVisible, true)
  navigations.length = 0

  // 右滑返回只关闭空间详情，留在当前菜单页（空间列表）。
  page.onCloseSpaceDetail()
  assert.equal(page.data.detailVisible, false)
  assert.equal(page.data.detail, null)
  assert.equal(page.data.detailSpaceId, null)
  assert.equal(page.data.detailClosing, true, '离场期间用离开瞬间快照继续渲染')
  assert.equal(page.data.containerVisible, false, '点击返回交给 page-container 的右侧滑出过渡')
  assert.equal(page.data.detailTransition, false)
  assert.equal(page.data.detailOffset, 0)
  assert.equal(page.data.view, 'spaces')
  assert.equal(page.data.spaceRows.length, 1, '列表数据与筛选保持不变')
  assert.equal(page.data.spaceCurrent, 1)
  assert.equal(navigations.length, 0, '详情态返回不能离开空间管理页')
  // 离场动画结束后收尾关闭态。
  page._finishSpaceDetailClose()
  assert.equal(page.data.containerVisible, false)
  assert.equal(page.data.detailClosing, false)
  assert.equal(page.data.detailClosingView, null)
  assert.equal(page.data.detailOffset, 0)

  // 导航栏返回同样先关闭详情。
  page.onOpenSpaceDetail({ currentTarget: { dataset: { spaceId: 101 } } })
  ok(takeHeld('/admin/space/detail').options, spaceDetail())
  await settle()
  page.onNavBack()
  assert.equal(page.data.detailVisible, false)
  assert.equal(page.data.spaceRows.length, 1)
  assert.equal(navigations.length, 0)

  // 列表态返回才退出到上一级菜单（「我的」），只弹出一层。
  page.onNavBack()
  assert.deepEqual(navigations, [{ type: 'navigateBack', delta: 1, url: '' }])
})

test('返回层级：留档详情打开时返回只关闭留档详情并留在「已销毁空间（留档）」菜单，再次返回才退出本页', async () => {
  const page = await mountAdminPage()
  ok(takeHeld('/admin/space/list').options, { records: [], total: 0 })
  await settle()
  page.onSwitchView({ currentTarget: { dataset: { view: 'archives' } } })
  ok(takeHeld('/admin/space/archive/list').options, { records: [archiveRow()], total: 1 })
  await settle()
  page.onOpenArchiveDetail({ currentTarget: { dataset: { archiveId: 501 } } })
  ok(takeHeld('/admin/space/archive/detail').options, archiveDetail())
  await settle()
  assert.equal(page.data.archiveDetailVisible, true)
  navigations.length = 0

  page.onCloseArchiveDetail()
  assert.equal(page.data.archiveDetailVisible, false)
  assert.equal(page.data.archiveDetail, null)
  assert.equal(page.data.archiveDetailId, null)
  assert.equal(page.data.view, 'archives', '返回后仍停留在留档菜单视图')
  assert.equal(page.data.archiveRows.length, 1, '留档列表数据与页码保持不变')
  assert.equal(page.data.containerVisible, false)
  assert.equal(page.data.archiveDetailClosing, true)
  assert.equal(page.data.archiveDetailTransition, false)
  assert.equal(page.data.archiveDetailOffset, 0)
  assert.equal(navigations.length, 0)
  page._finishArchiveDetailClose()
  assert.equal(page.data.archiveDetailClosing, false)
  assert.equal(page.data.containerVisible, false)

  page.onOpenArchiveDetail({ currentTarget: { dataset: { archiveId: 501 } } })
  ok(takeHeld('/admin/space/archive/detail').options, archiveDetail())
  await settle()
  page.onNavBack()
  assert.equal(page.data.archiveDetailVisible, false)
  assert.equal(page.data.view, 'archives')
  assert.equal(navigations.length, 0)

  page.onNavBack()
  assert.deepEqual(navigations, [{ type: 'navigateBack', delta: 1, url: '' }])
})

test('返回层级：直达空间管理（页面栈仅本页）时，详情返回仍只关详情，列表态返回兜底回「我的」', async () => {
  const page = await mountAdminPage()
  ok(takeHeld('/admin/space/list').options, { records: [spaceRow()], total: 1 })
  await settle()
  currentPages = [{ route: 'pages/admin-space/index' }]
  page.onOpenSpaceDetail({ currentTarget: { dataset: { spaceId: 101 } } })
  ok(takeHeld('/admin/space/detail').options, spaceDetail())
  await settle()
  navigations.length = 0

  page.onCloseSpaceDetail()
  assert.equal(page.data.detailVisible, false)
  assert.equal(navigations.length, 0)

  page.onNavBack()
  assert.deepEqual(navigations, [{ type: 'reLaunch', url: '/pages/profile/profile' }])
})

/* ============================ 右滑返回跟手手势 ============================ */

test('右滑返回结构：空间 / 留档详情层均以捕获阶段绑定跟手位移与触摸事件', () => {
  const wxml = readFileSync(WXML_FILE, 'utf8')
  assert.match(wxml, /style="transform: translateX\(\{\{detailOffset\}\}px\);"/)
  assert.match(wxml, /style="transform: translateX\(\{\{archiveDetailOffset\}\}px\);"/)
  assert.match(wxml, /detailTransition \|\| !detailDragging \? 'is-swipe-transition' : ''/)
  assert.match(wxml, /archiveDetailTransition \|\| !archiveDetailDragging \? 'is-swipe-transition' : ''/)
  ;[
    'onSpaceDetailTouchStart', 'onSpaceDetailTouchMove', 'onSpaceDetailTouchEnd', 'onSpaceDetailTouchCancel',
    'onArchiveDetailTouchStart', 'onArchiveDetailTouchMove', 'onArchiveDetailTouchEnd', 'onArchiveDetailTouchCancel',
  ].forEach((name) => {
    // 必须用捕获阶段（capture-bind）：详情内容在 scroll-view 内，冒泡阶段的 touchmove 会被滚动容器先消费。
    assert.match(wxml, new RegExp(`capture-bind:touch(?:start|move|end|cancel)="${name}"`), `缺少手势绑定 ${name}`)
  })
  assert.doesNotMatch(wxml, /duration="\{\{0\}\}"/)
  assert.doesNotMatch(wxml, /height:0;overflow:hidden/)
})

test('右滑返回手势：空间详情跟手位移 / 回弹 / 完成返回保留菜单与列表状态；留档详情同样逐级关闭', async () => {
  const page = await mountAdminPage()
  ok(takeHeld('/admin/space/list').options, { records: [spaceRow()], total: 25 })
  await settle()
  page.onSpaceNext()
  ok(takeHeld('/admin/space/list').options, { records: [spaceRow({ spaceId: 111 })], total: 25 })
  await settle()
  page.onSpaceKeywordInput({ detail: { value: '星河' } })
  page.onSpaceKeywordConfirm()
  ok(takeHeld('/admin/space/list').options, { records: [spaceRow({ spaceId: 101 })], total: 25 })
  await settle()
  page.onOpenSpaceDetail({ currentTarget: { dataset: { spaceId: 101 } } })
  ok(takeHeld('/admin/space/detail').options, spaceDetail())
  await settle()
  navigations.length = 0

  // 跟手位移
  page.onSpaceDetailTouchStart({ touches: [{ clientX: 20, clientY: 200 }], timeStamp: 1000 })
  page.onDetailBeforeLeave()
  assert.equal(page.data.detailVisible, true, 'page-container 不能在活动触摸期间关闭详情')
  assert.equal(page.data.containerVisible, true)
  page.onSpaceDetailTouchMove({ touches: [{ clientX: 70, clientY: 201 }], timeStamp: 1200 })
  assert.equal(page.data.detailOffset, 50)
  assert.equal(page.data.detailTransition, false)
  page.onDetailBeforeLeave()
  assert.equal(page.data.detailVisible, true)
  assert.equal(page.data.detailOffset, 50)

  // 未达阈值：回弹复位
  page.onSpaceDetailTouchEnd({ changedTouches: [{ clientX: 70, clientY: 201 }], timeStamp: 1300 })
  assert.equal(page.data.detailOffset, 0)
  assert.equal(page.data.detailVisible, true)
  assert.equal(page.data.detailClosing, false)

  // 达到距离阈值：关闭空间详情，仍停留在空间列表且筛选 / 页码 / 数据不变
  page.onSpaceDetailTouchStart({ touches: [{ clientX: 20, clientY: 200 }], timeStamp: 2000 })
  page.onSpaceDetailTouchMove({ touches: [{ clientX: 170, clientY: 200 }], timeStamp: 2200 })
  assert.equal(page.data.detailOffset, 150)
  page.onDetailBeforeLeave()
  assert.equal(page.data.detailVisible, true, '阈值在 touchend 时判定，不能被组件提前完成')
  assert.equal(page.data.detailOffset, 150)
  page.onSpaceDetailTouchEnd({ changedTouches: [{ clientX: 170, clientY: 200 }], timeStamp: 2300 })
  assert.equal(page.data.detailVisible, false)
  assert.equal(page.data.detail, null)
  assert.equal(page.data.detailClosing, true)
  assert.equal(page.data.containerVisible, true, '跟手滑出阶段由详情层接管位移，假页容器保持展示')
  assert.equal(page.data.detailOffset, 375, '松手后从手指位置连续滑出到屏宽')
  assert.equal(page.data.detailTransition, true, '松手完成返回时开启过渡')
  assert.equal(page.data.view, 'spaces')
  assert.equal(page.data.spaceCurrent, 1)
  assert.equal(page.data.spaceQuery.keyword, '星河')
  assert.equal(page.data.spaceRows[0].spaceId, 101)
  assert.equal(navigations.length, 0)

  // 留档详情：同样支持跟手位移与阈值关闭，返回后仍停留在「已销毁空间（留档）」视图
  page.onSwitchView({ currentTarget: { dataset: { view: 'archives' } } })
  ok(takeHeld('/admin/space/archive/list').options, { records: [archiveRow()], total: 1 })
  await settle()
  page.onOpenArchiveDetail({ currentTarget: { dataset: { archiveId: 501 } } })
  ok(takeHeld('/admin/space/archive/detail').options, archiveDetail())
  await settle()
  navigations.length = 0
  page.onArchiveDetailTouchStart({ touches: [{ clientX: 20, clientY: 200 }], timeStamp: 3000 })
  page.onArchiveDetailTouchMove({ touches: [{ clientX: 170, clientY: 200 }], timeStamp: 3200 })
  assert.equal(page.data.archiveDetailOffset, 150)
  page.onDetailBeforeLeave()
  assert.equal(page.data.archiveDetailVisible, true, '留档详情触摸未松开时不提前关闭')
  assert.equal(page.data.archiveDetailOffset, 150)
  page.onArchiveDetailTouchEnd({ changedTouches: [{ clientX: 170, clientY: 200 }], timeStamp: 3300 })
  assert.equal(page.data.archiveDetailVisible, false)
  assert.equal(page.data.archiveDetail, null)
  assert.equal(page.data.archiveDetailClosing, true)
  assert.equal(page.data.archiveDetailOffset, 375, '留档详情同样从手指位置连续滑出')
  assert.equal(page.data.archiveDetailTransition, true)
  assert.equal(page.data.view, 'archives')
  assert.equal(page.data.archiveRows.length, 1)
  assert.equal(page.data.archiveRows[0].archiveId, 501)
  assert.equal(navigations.length, 0)
})

test('右滑返回跟手态：空间 / 留档详情确认横向右滑后进入 drag 态（解除入场动画），重新打开时复位', async () => {
  const page = await mountAdminPage()
  ok(takeHeld('/admin/space/list').options, { records: [spaceRow()], total: 1 })
  await settle()
  page.onOpenSpaceDetail({ currentTarget: { dataset: { spaceId: 101 } } })
  ok(takeHeld('/admin/space/detail').options, spaceDetail())
  await settle()

  assert.equal(page.data.detailDragging, false)
  page.onSpaceDetailTouchStart({ touches: [{ clientX: 20, clientY: 200 }], timeStamp: 1000 })
  assert.equal(page.data.detailDragging, true)
  page.onSpaceDetailTouchMove({ touches: [{ clientX: 24, clientY: 201 }], timeStamp: 1100 })
  assert.equal(page.data.detailDragging, true, '按下即进入跟手态，拖动期间不挂入场过渡')

  page.onSpaceDetailTouchMove({ touches: [{ clientX: 60, clientY: 201 }], timeStamp: 1200 })
  assert.equal(page.data.detailDragging, true)
  assert.equal(page.data.detailOffset, 40)
  assert.equal(page.data.detailTransition, false)

  // 松手回弹：过渡只作用于回弹，结束后退出跟手态恢复入场过渡。
  page.onSpaceDetailTouchEnd({ changedTouches: [{ clientX: 60, clientY: 201 }], timeStamp: 1300 })
  assert.equal(page.data.detailOffset, 0)
  assert.equal(page.data.detailDragging, true)
  await new Promise(resolve => setTimeout(resolve, DETAIL_BOUNCE_WAIT))
  assert.equal(page.data.detailTransition, false)
  assert.equal(page.data.detailDragging, false, '回弹过渡结束后复位为入场过渡态')

  // 重新打开详情必须复位。
  page.onCloseSpaceDetail()
  page.onOpenSpaceDetail({ currentTarget: { dataset: { spaceId: 101 } } })
  ok(takeHeld('/admin/space/detail').options, spaceDetail())
  await settle()
  assert.equal(page.data.detailDragging, false)

  // 留档详情走同一套手势：同样进入 drag 态并在重新打开时复位。
  page.onCloseSpaceDetail()
  page.onSwitchView({ currentTarget: { dataset: { view: 'archives' } } })
  ok(takeHeld('/admin/space/archive/list').options, { records: [archiveRow()], total: 1 })
  await settle()
  page.onOpenArchiveDetail({ currentTarget: { dataset: { archiveId: 501 } } })
  ok(takeHeld('/admin/space/archive/detail').options, archiveDetail())
  await settle()
  assert.equal(page.data.archiveDetailDragging, false)
  page.onArchiveDetailTouchStart({ touches: [{ clientX: 20, clientY: 200 }], timeStamp: 4000 })
  page.onArchiveDetailTouchMove({ touches: [{ clientX: 80, clientY: 200 }], timeStamp: 4200 })
  assert.equal(page.data.archiveDetailDragging, true)
  assert.equal(page.data.archiveDetailOffset, 60)
  page.onArchiveDetailTouchEnd({ changedTouches: [{ clientX: 80, clientY: 200 }], timeStamp: 4300 })
  assert.equal(page.data.archiveDetailOffset, 0)
  assert.equal(page.data.archiveDetailDragging, true)
  await new Promise(resolve => setTimeout(resolve, DETAIL_BOUNCE_WAIT))
  assert.equal(page.data.archiveDetailTransition, false)
  assert.equal(page.data.archiveDetailDragging, false)
})

test('系统右滑返回：空间 / 留档详情由 page-container 接管，只关闭详情回到上一级列表并恢复进入前滚动位置', async () => {
  const page = await mountAdminPage()
  ok(takeHeld('/admin/space/list').options, {
    records: [spaceRow({ spaceId: 101 }), spaceRow({ spaceId: 102 })],
    total: 2,
  })
  await settle()
  page.onListScroll({ detail: { scrollTop: 468 } })
  page.onOpenSpaceDetail({ currentTarget: { dataset: { spaceId: 101 } } })
  ok(takeHeld('/admin/space/detail').options, spaceDetail())
  await settle()
  assert.equal(page.data.containerVisible, true)
  assert.equal(page.data.detailVisible, true)
  navigations.length = 0

  // 系统右滑 / 安卓返回键 / navigateBack 被 page-container 接管：beforeleave 只关闭详情，不弹栈。
  page.onDetailBeforeLeave()
  assert.equal(page.data.containerVisible, false)
  assert.equal(page.data.detailVisible, false)
  assert.equal(page.data.detail, null)
  assert.equal(page.data.detailSpaceId, null)
  assert.equal(page.data.detailClosing, true, '离场期间用离开瞬间快照继续渲染')
  assert.equal(page.data.detailOffset, 0)
  assert.equal(page.data.detailTransition, false)
  assert.equal(page.data.view, 'spaces')
  assert.equal(page.data.spaceRows.length, 2)
  assert.equal(page.data.listScrollTop, 468, '返回上一级时恢复进入详情前的列表滚动位置')
  assert.equal(navigations.length, 0, '系统右滑不能退出到「我的」')

  page.onDetailAfterLeave()
  assert.equal(page.data.containerVisible, false)
  assert.equal(page.data.detailClosing, false)
  assert.equal(page.data.detailClosingView, null)
  assert.equal(page.data.detailOffset, 0)

  // 留档详情走同一容器：只关留档详情，停留留档菜单并恢复滚动位置。
  page.onSwitchView({ currentTarget: { dataset: { view: 'archives' } } })
  ok(takeHeld('/admin/space/archive/list').options, { records: [archiveRow()], total: 1 })
  await settle()
  page.onListScroll({ detail: { scrollTop: 240 } })
  page.onOpenArchiveDetail({ currentTarget: { dataset: { archiveId: 501 } } })
  ok(takeHeld('/admin/space/archive/detail').options, archiveDetail())
  await settle()
  assert.equal(page.data.containerVisible, true)
  navigations.length = 0

  page.onDetailBeforeLeave()
  assert.equal(page.data.containerVisible, false)
  assert.equal(page.data.archiveDetailVisible, false)
  assert.equal(page.data.archiveDetail, null)
  assert.equal(page.data.archiveDetailClosing, true)
  assert.equal(page.data.archiveDetailOffset, 0)
  assert.equal(page.data.view, 'archives')
  assert.equal(page.data.archiveRows.length, 1)
  assert.equal(page.data.listScrollTop, 240)
  assert.equal(navigations.length, 0)

  page.onDetailAfterLeave()
  assert.equal(page.data.archiveDetailClosing, false)
  assert.equal(page.data.containerVisible, false)
})

test('列表位置恢复：空间详情跟手右滑 / 返回按钮关闭后，列表滚动位置与筛选、页码、数据保持不变', async () => {
  const page = await mountAdminPage()
  ok(takeHeld('/admin/space/list').options, { records: [spaceRow({ spaceId: 101 })], total: 25 })
  await settle()
  page.onSpaceNext()
  ok(takeHeld('/admin/space/list').options, { records: [spaceRow({ spaceId: 111 })], total: 25 })
  await settle()
  page.onSpaceKeywordInput({ detail: { value: '星河' } })
  page.onSpaceKeywordConfirm()
  ok(takeHeld('/admin/space/list').options, { records: [spaceRow({ spaceId: 101 })], total: 25 })
  await settle()
  page.onListScroll({ detail: { scrollTop: 512 } })
  navigations.length = 0

  // 跟手右滑达到阈值关闭：容器保持展示，滑出结束后收起容器，列表回到进入前位置。
  page.onOpenSpaceDetail({ currentTarget: { dataset: { spaceId: 101 } } })
  ok(takeHeld('/admin/space/detail').options, spaceDetail())
  await settle()
  page.onSpaceDetailTouchStart({ touches: [{ clientX: 20, clientY: 200 }], timeStamp: 1000 })
  page.onSpaceDetailTouchMove({ touches: [{ clientX: 170, clientY: 200 }], timeStamp: 1200 })
  page.onSpaceDetailTouchEnd({ changedTouches: [{ clientX: 170, clientY: 200 }], timeStamp: 1300 })
  assert.equal(page.data.containerVisible, true)
  assert.equal(page.data.detailOffset, 375)
  assert.equal(page.data.listScrollTop, 512, '开始返回即恢复列表滚动位置')
  assert.equal(page.data.spaceCurrent, 1)
  assert.equal(page.data.spaceQuery.keyword, '星河')
  assert.equal(page.data.spaceRows[0].spaceId, 101)
  assert.equal(navigations.length, 0)
  page._finishSpaceDetailClose()
  assert.equal(page.data.containerVisible, false)
  assert.equal(page.data.detailClosing, false)
  assert.equal(page.data.listScrollTop, 512)

  // 再次进入后滚动到新位置：点击返回按钮关闭后恢复最新停留位置。
  page.onListScroll({ detail: { scrollTop: 688 } })
  page.onOpenSpaceDetail({ currentTarget: { dataset: { spaceId: 101 } } })
  ok(takeHeld('/admin/space/detail').options, spaceDetail())
  await settle()
  page.onCloseSpaceDetail()
  assert.equal(page.data.containerVisible, false)
  assert.equal(page.data.listScrollTop, 688)
  page._finishSpaceDetailClose()
  assert.equal(page.data.spaceRows.length, 1)
  assert.equal(page.data.spaceRows[0].spaceId, 101)
  assert.equal(page.data.spaceQuery.keyword, '星河')
  assert.equal(page.data.spaceCurrent, 1)
  assert.equal(navigations.length, 0)
})

/* ============================ 恋爱广场开关 ============================ */

test('恋爱广场开关：加载成功展示当前状态，加载失败展示错误且不影响空间列表', async () => {
  const page = await mountAdminPage()
  ok(takeHeld('/admin/space/plaza-switch/query').options, { enabled: false })
  ok(takeHeld('/admin/space/list').options, { records: [spaceRow()], total: 1 })
  await settle()
  assert.equal(page.data.plazaSwitchEnabled, false)
  assert.equal(page.data.plazaSwitchLoaded, true)
  assert.equal(page.data.plazaSwitchLoading, false)
  assert.equal(page.data.plazaSwitchError, '')

  // 加载失败：保留错误文案，不阻塞空间列表。
  page.loadPlazaSwitch()
  bizError(takeHeld('/admin/space/plaza-switch/query').options, '开关查询异常')
  await settle()
  assert.equal(page.data.plazaSwitchError, '开关查询异常')
  assert.equal(page.data.plazaSwitchLoading, false)
  assert.equal(page.data.spaceRows.length, 1)

  // 再次加载成功清除错误。
  page.loadPlazaSwitch()
  ok(takeHeld('/admin/space/plaza-switch/query').options, { enabled: true })
  await settle()
  assert.equal(page.data.plazaSwitchEnabled, true)
  assert.equal(page.data.plazaSwitchError, '')
})

test('恋爱广场开关：确认后调用写接口，成功后提示并刷新状态', async () => {
  const page = await mountAdminPage()
  ok(takeHeld('/admin/space/plaza-switch/query').options, { enabled: true })
  ok(takeHeld('/admin/space/list').options, { records: [], total: 0 })
  await settle()

  // 关闭广场：确认弹窗说明两端落点与入口变化，确认后带 enabled=false 调用写接口。
  modalConfirm = true
  page.onTogglePlazaSwitch()
  const closeModal = modals[modals.length - 1]
  assert.ok(closeModal)
  assert.match(closeModal.title, /关闭广场/)
  assert.match(closeModal.content, /Web 端进入会跳转登录页、小程序端进入会落在「我的」/)
  const closeRequest = takeHeld('/admin/space/plaza-switch/update')
  assert.deepEqual(closeRequest.data, { enabled: false })
  ok(closeRequest.options, { enabled: false })
  await settle()
  assert.equal(page.data.plazaSwitchSaving, false)
  assert.equal(page.data.plazaSwitchEnabled, false)
  assert.equal(page.data.plazaSwitchLoaded, true)
  assert.ok(toasts.includes('恋爱广场已关闭'))
  // 写成功后刷新开关状态。
  ok(takeHeld('/admin/space/plaza-switch/query').options, { enabled: false })
  await settle()
  assert.equal(page.data.plazaSwitchEnabled, false)

  // 开启广场：确认文案说明入口恢复，成功后刷新回开启。
  modalConfirm = true
  page.onTogglePlazaSwitch()
  const openModal = modals[modals.length - 1]
  assert.match(openModal.title, /开启广场/)
  assert.match(openModal.content, /Web 端与小程序端会恢复恋爱广场入口与公开访问/)
  const openRequest = takeHeld('/admin/space/plaza-switch/update')
  assert.deepEqual(openRequest.data, { enabled: true })
  ok(openRequest.options, { enabled: true })
  await settle()
  assert.equal(page.data.plazaSwitchEnabled, true)
  assert.ok(toasts.includes('恋爱广场已开启'))
  ok(takeHeld('/admin/space/plaza-switch/query').options, { enabled: true })
  await settle()
  assert.equal(page.data.plazaSwitchEnabled, true)
})

test('恋爱广场开关：取消确认不发写请求；保存失败保留原状态并展示 describeAdminError 文案', async () => {
  const page = await mountAdminPage()
  ok(takeHeld('/admin/space/plaza-switch/query').options, { enabled: true })
  ok(takeHeld('/admin/space/list').options, { records: [], total: 0 })
  await settle()

  // 取消确认：不发写请求，状态不变。
  modalConfirm = false
  page.onTogglePlazaSwitch()
  await settle()
  assert.equal(modals.length, 1)
  assert.equal(adminRequests().filter(r => r.path === '/admin/space/plaza-switch/update').length, 0)
  assert.equal(heldCount('/admin/space/plaza-switch/update'), 0)
  assert.equal(page.data.plazaSwitchEnabled, true)

  // 确认后写接口失败：保留原状态，展示错误文案，不触发刷新请求。
  modalConfirm = true
  page.onTogglePlazaSwitch()
  const failed = takeHeld('/admin/space/plaza-switch/update')
  assert.deepEqual(failed.data, { enabled: false })
  bizError(failed.options, '调整恋爱广场开关失败')
  await settle()
  assert.equal(page.data.plazaSwitchSaving, false)
  assert.equal(page.data.plazaSwitchEnabled, true)
  assert.equal(page.data.plazaSwitchError, '调整恋爱广场开关失败')
  assert.ok(toasts.includes('调整恋爱广场开关失败'))
  assert.equal(adminRequests().filter(r => r.path === '/admin/space/plaza-switch/query').length, 1)
})

test('恋爱广场开关：写成功后作废小程序本地缓存，下一次读取重新查询', async () => {
  const page = await mountAdminPage()
  ok(takeHeld('/admin/space/plaza-switch/query').options, { enabled: true })
  ok(takeHeld('/admin/space/list').options, { records: [], total: 0 })
  await settle()

  // 模拟此前已从 /gallery/switch 读到过值，缓存处于新鲜状态。
  plazaSwitch.setPlazaSwitchEnabledForTests(true)
  assert.equal(plazaSwitch.isPlazaSwitchLoaded(), true)

  modalConfirm = true
  page.onTogglePlazaSwitch()
  ok(takeHeld('/admin/space/plaza-switch/update').options, { enabled: false })
  await settle()

  assert.equal(plazaSwitch.isPlazaSwitchLoaded(), false, '两端共用同一开关：写成功后必须作废本地缓存')
  // 缓存失效不代表新增查询：页面仍只按原逻辑重新读取一次开关。
  ok(takeHeld('/admin/space/plaza-switch/query').options, { enabled: false })
  await settle()
  assert.equal(page.data.plazaSwitchEnabled, false)

  let calls = 0
  try {
    const enabled = await plazaSwitch.ensurePlazaSwitch({
      fetcher: async () => {
        calls += 1
        return { enabled: false }
      },
    })
    assert.equal(calls, 1, '缓存已作废，应重新查询')
    assert.equal(enabled, false)
  } finally {
    plazaSwitch.setPlazaSwitchEnabledForTests(true)
  }
})
