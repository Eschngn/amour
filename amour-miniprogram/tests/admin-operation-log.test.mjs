import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'

/**
 * 管理员「操作日志」页面（只读）页面级测试。
 *
 * 用最小的小程序运行时桩（wx / Page）加载真实页面定义与真实基础层
 * （guardPageReady / session-state / auth / request / admin-operation-log API），覆盖：
 * - 页面结构：自定义 navigation-bar、无 bottom-nav、wx:for 与 wx:if 不同元素、
 *   WXML 事件处理器均有定义、只读边界（无写 / 删 / 导出入口）；
 * - 纯函数模型：buildOperationLogPagePayload（空白省略、数字转换、clientType 小写、
 *   onlyFailed / requestName 条件、时间格式）、validateOperationLogFilters 校验、
 *   请求失败判定与格式化回退；
 * - onLoad 守卫：非管理员静默拦截回「我的」、未登录走登录引导、不放行不发请求；
 * - 列表：首屏 current=1,size=20、空态文案、错误 + 重试、刷新保持条件与当前页、
 *   查询 / 重置回第 1 页、分页 prev / next / 加载更多、过期响应与过期错误丢弃；
 * - 详情：只读展示 all 摘要 + 请求 / 响应正文原样纯文本、空值 `-`、顶部脱敏说明、
 *   加载中、失败 + 重试、切换后旧响应不覆盖、关闭回列表保持状态。
 *
 * 只允许调用两个 Web 同源查询接口：
 * /admin/operation-log/list、/admin/operation-log/detail。
 */

const storage = new Map()
const requests = []
const held = []
const routes = new Map()
const navigations = []
const toasts = []
let pageOptions = null
/** 模拟真实页面栈：默认停留在「我的」→ 操作日志；可临时替换以覆盖栈底直达场景。 */
let currentPages = [
  { route: 'pages/profile/profile' },
  { route: 'pages/admin-operation-log/index' },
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
  }
  globalThis.getApp = () => ({ globalData: {} })
  globalThis.getCurrentPages = () => currentPages
}

installWx()
globalThis.Page = options => {
  pageOptions = options
}

await import('../miniprogram/pages/admin-operation-log/index.js')
const query = await import('../miniprogram/pages/admin-operation-log/admin-operation-log-query.js')
const auth = await import('../miniprogram/utils/auth.js')
const sessionState = await import('../miniprogram/utils/session-state.js')
const logApi = await import('../miniprogram/api/admin-operation-log.ts')

const PAGE_FILE = new URL('../miniprogram/pages/admin-operation-log/index.js', import.meta.url)
const WXML_FILE = new URL('../miniprogram/pages/admin-operation-log/index.wxml', import.meta.url)
const LESS_FILE = new URL('../miniprogram/pages/admin-operation-log/index.less', import.meta.url)
const JSON_FILE = new URL('../miniprogram/pages/admin-operation-log/index.json', import.meta.url)
const QUERY_FILE = new URL('../miniprogram/pages/admin-operation-log/admin-operation-log-query.js', import.meta.url)
const API_FILE = new URL('../miniprogram/api/admin-operation-log.ts', import.meta.url)

const LIST_PATH = '/admin/operation-log/list'
const DETAIL_PATH = '/admin/operation-log/detail'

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

/** 业务失败响应（带 success 字段，请求层按业务错误抛 ApiError）。 */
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

/** 最近一次已挂起（takeHeld）请求的 options，便于交回响应。 */
function takenOptions(path) {
  const records = held.filter(record => record.path === path && record.taken)
  assert.ok(records.length, `期望存在已挂起请求：${path}`)
  return records[records.length - 1].options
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

/** 管理员会话进入「已加载首屏」状态（列表响应可控）。 */
async function mountWithFirstPage(records, total) {
  const page = await mountAdminPage()
  const first = takeHeld(LIST_PATH)
  ok(first.options, { current: 1, size: 20, total: total === undefined ? records.length : total, records })
  await settle()
  return page
}

function logRow(overrides = {}) {
  return {
    id: 1001,
    traceId: 'trace-abc-001',
    clientType: 'web',
    httpMethod: 'POST',
    requestPath: '/admin/space/list',
    requestName: '查询情侣空间列表',
    httpStatus: 200,
    businessErrorCode: '',
    userId: 7,
    userDisplayName: '平台管理员',
    userAmourId: 'A-7788',
    clientIp: '10.0.0.8',
    durationMs: 128,
    exceptionSummary: '',
    createTime: '2026-02-02 10:00:00',
    ...overrides,
  }
}

function logDetail(overrides = {}) {
  return {
    ...logRow(),
    requestName: '查询情侣空间列表',
    requestBody: '{"page":1,"size":10,"token":"***"}',
    responseBody: '{"success":true,"records":[{"id":1,"note":"<b>raw</b>"}]}',
    ...overrides,
  }
}

/** 填充合法筛选表单（模拟筛选控件 change / input 事件）。 */
function fillFilters(page, overrides = {}) {
  const values = {
    startDate: '2026-02-01',
    endDate: '2026-02-28',
    userId: '7',
    clientType: 'web',
    onlyFailed: true,
    requestName: ' 查询情侣空间 ',
    httpStatus: '200',
    businessErrorCode: '  ',
    traceId: 'trace-abc-001',
    requestPath: '  /admin/space  ',
    ...overrides,
  }
  if (values.startDate) page.onChangeStartDate({ detail: { value: values.startDate } })
  if (values.endDate) page.onChangeEndDate({ detail: { value: values.endDate } })
  page.onInputUserId({ detail: { value: values.userId } })
  if (values.clientType === 'web') page.onChangeClientType({ detail: { value: 1 } })
  if (values.clientType === 'miniprogram') page.onChangeClientType({ detail: { value: 2 } })
  if (values.clientType === '') page.onChangeClientType({ detail: { value: 0 } })
  const wantOnlyFailed = values.onlyFailed === true
  if (page.data.filters.onlyFailed !== wantOnlyFailed) page.onToggleOnlyFailed()
  page.onInputRequestName({ detail: { value: values.requestName } })
  page.onInputHttpStatus({ detail: { value: values.httpStatus } })
  page.onInputBusinessErrorCode({ detail: { value: values.businessErrorCode } })
  page.onInputTraceId({ detail: { value: values.traceId } })
  page.onInputRequestPath({ detail: { value: values.requestPath } })
}

test.beforeEach(() => {
  installWx()
  currentPages = [
    { route: 'pages/profile/profile' },
    { route: 'pages/admin-operation-log/index' },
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
})

/* ============================ 页面结构与只读边界 ============================ */

test('页面结构：自定义 navigation-bar、无 bottom-nav、wx:for 与 wx:if 不同节点、只读文案齐备', () => {
  const js = readFileSync(PAGE_FILE, 'utf8')
  const wxml = readFileSync(WXML_FILE, 'utf8')
  const less = readFileSync(LESS_FILE, 'utf8')
  const json = JSON.parse(readFileSync(JSON_FILE, 'utf8'))

  assert.ok(json.usingComponents && json.usingComponents['navigation-bar'])
  // 现代客户端已不再支持 disableSwipeBack，右滑返回由 page-container 假页接管，不能依赖该旧配置。
  assert.equal('disableSwipeBack' in json, false)
  assert.equal((wxml.match(/<navigation-bar[\s>]/g) || []).length, 1)
  assert.doesNotMatch(wxml, /bottom-nav/)
  assert.doesNotMatch(json.usingComponents && Object.keys(json.usingComponents).join(','), /bottom-nav/)
  assert.ok(wxml.includes('title="操作日志"'))
  assert.ok(wxml.includes('class="page-scroll"'))
  assert.match(less, /@import "\.\.\/\.\.\/styles\/tokens\.less"/)
  assert.match(less, /\.page-scroll/)
  assert.match(less, /\.body-text\s*\{[^}]*white-space:\s*pre-wrap/s)
  assert.match(less, /\.failure-toggle-row/)
  assert.match(less, /\.log-card-head-status/)

  // wx:for 与 wx:if 不在同一节点。
  const loopTags = wxml.match(/<[^>]*wx:for="[^"]*"[^>]*>/g) || []
  assert.ok(loopTags.length >= 1)
  loopTags.forEach((tag) => {
    assert.doesNotMatch(tag, /wx:(?:if|elif|else)\b/, `wx:for 与条件渲染同节点：${tag}`)
  })

  // 全部事件绑定均在页面脚本中有定义。
  const handlers = new Set()
  ;[...js.matchAll(/^\s*(?:async\s+)?([A-Za-z_$][\w$]*)\s*\([^)]*\)\s*\{/gm)].forEach(m => handlers.add(m[1]))
  const bound = [...wxml.matchAll(/\b(?:bind|catch|mut-bind|capture-bind|capture-catch)(?::)?[a-z]+\s*=\s*"([^"]+)"/g)]
    .map(m => m[1].trim())
    .filter(name => name && name.indexOf('{{') === -1)
  assert.ok(bound.length > 0)
  bound.forEach((handler) => {
    assert.ok(handlers.has(handler), `WXML 事件处理函数 ${handler} 不存在`)
  })

  // 文案：空态 / 正文脱敏说明 / 加载与错误回退。
  assert.ok(wxml.includes('emptyListText'))
  assert.ok(js.includes('暂无符合条件的操作日志'))
  for (const text of [
    '以下正文为采集时已脱敏并截断后的存储值，仅原样只读展示。',
    '请求正文',
    '响应正文',
    '请求时间',
    '具体请求名称',
    '业务错误码',
    '耗时',
    '客户端 IP',
    '异常摘要',
    'traceId',
    '请求路径',
    '请求端',
    '请求方法',
    '只看请求失败',
    '请求名称（中文模糊）',
    '请求失败',
    'HTTP 状态码',
    '用户标识',
    '记录 ID',
  ]) {
    const haystack = text === '以下正文为采集时已脱敏并截断后的存储值，仅原样只读展示。'
      ? js
      : `${wxml}\n${js}`
    assert.ok(haystack.includes(text) || wxml.includes(text), `缺少文案 / 字段：${text}`)
  }
  assert.match(js, /guardPageReady\(PAGE_ROUTE, \{ silent: true \}\)/)

  // 已移除请求方法筛选，仅保留详情展示；失败开关与请求名称模糊查询常驻筛选区。
  for (const legacy of [
    'onChangeHttpMethod',
    'onInputHttpMethod',
    'httpMethodRange',
    'httpMethodIndex',
    'HTTP_METHOD_PICKER',
    'HTTP_METHOD_OPTIONS',
  ]) {
    assert.equal(js.includes(legacy), false, `页面脚本不应保留请求方法筛选：${legacy}`)
    assert.equal(wxml.includes(legacy), false, `页面模板不应保留请求方法筛选：${legacy}`)
  }
  assert.doesNotMatch(wxml, /\{\{item\.httpMethodText\}\}/, '列表卡片不再展示请求方法徽标')
  assert.ok(wxml.includes('filters.onlyFailed'))
  assert.ok(wxml.includes('onToggleOnlyFailed'))
  assert.ok(wxml.includes('filters.requestName'))
  assert.ok(wxml.includes('onInputRequestName'))
  assert.ok(wxml.includes('wx:if="{{item.failed}}"'))
  assert.ok(wxml.includes('wx:if="{{detail.failed}}"'))

  // 只读边界：不新增写 / 删 / 导出入口。
  ;['delete', 'remove', 'create', 'update', 'export', 'submit', 'edit', 'save'].forEach((word) => {
    assert.equal(pageOptions[`on${word[0].toUpperCase()}${word.slice(1)}`], undefined, `不应存在写入口 ${word}`)
  })
  const apiSource = readFileSync(API_FILE, 'utf8')
  assert.doesNotMatch(apiSource, /export function (delete|remove|create|update|export)/i)
  assert.equal(typeof logApi.fetchAdminOperationLogPage, 'function')
  assert.equal(typeof logApi.fetchAdminOperationLogDetail, 'function')
})

test('只读边界：全流程只访问 /admin/operation-log/list 与 /admin/operation-log/detail（POST）', async () => {
  const page = await mountWithFirstPage([logRow()])
  page.onQuery()
  ok(takeHeld(LIST_PATH).options, { current: 1, size: 20, total: 1, records: [logRow()] })
  await settle()
  page.onOpenDetail({ currentTarget: { dataset: { id: 1001 } } })
  ok(takeHeld(DETAIL_PATH).options, logDetail())
  await settle()
  page.onCloseDetail()
  page.onRefresh()
  ok(takeHeld(LIST_PATH).options, { current: 1, size: 20, total: 1, records: [logRow()] })
  await settle()

  const paths = [...new Set(adminRequests().map(record => record.path))].sort()
  assert.deepEqual(paths, [DETAIL_PATH, LIST_PATH])
  adminRequests().forEach((record) => {
    assert.equal(record.options.method, 'POST')
    assert.doesNotMatch(record.path, /delete|export|create|update/i)
  })
  assert.deepEqual(adminRequests().find(r => r.path === DETAIL_PATH).data, { id: 1001 })
  // 查询 payload 只包含读取参数。
  const allowed = new Set([
    'current', 'size', 'startTime', 'endTime', 'userId', 'clientType', 'onlyFailed',
    'requestName', 'httpStatus', 'businessErrorCode', 'traceId', 'requestPath',
  ])
  adminRequests().filter(r => r.path === LIST_PATH).forEach((record) => {
    Object.keys(record.data || {}).forEach(key => assert.ok(allowed.has(key), `查询 payload 出现多余字段 ${key}`))
  })
})

/* ============================ 纯函数模型 ============================ */

test('buildOperationLogPagePayload：空筛选只带 current/size（默认 20，上限 100，下限 1）', () => {
  assert.deepEqual(query.buildOperationLogPagePayload({}, {}), { current: 1, size: 20 })
  assert.deepEqual(query.buildOperationLogPagePayload(undefined, undefined), { current: 1, size: 20 })
  assert.deepEqual(query.buildOperationLogPagePayload(query.createEmptyOperationLogFilters(), { current: 3, size: 20 }), {
    current: 3,
    size: 20,
  })
  assert.equal(query.buildOperationLogPagePayload({}, { current: 0 }).current, 1)
  assert.equal(query.buildOperationLogPagePayload({}, { current: -5 }).current, 1)
  assert.equal(query.buildOperationLogPagePayload({}, { current: '2.7' }).current, 2)
  assert.equal(query.buildOperationLogPagePayload({}, { size: 100 }).size, 100)
  assert.equal(query.buildOperationLogPagePayload({}, { size: 1000 }).size, 100)
  assert.equal(query.buildOperationLogPagePayload({}, { size: 0 }).size, 20)
  assert.equal(query.DEFAULT_PAGE_SIZE, 20)
  assert.equal(query.MAX_PAGE_SIZE, 100)
})

test('buildOperationLogPagePayload：空白省略、数字转 number、clientType 小写、onlyFailed / requestName 条件、时间保留格式', () => {
  const filters = {
    startTime: ' 2026-02-01 00:00:00 ',
    endTime: '2026-02-28 23:59:59',
    userId: ' 7 ',
    clientType: ' Web ',
    onlyFailed: true,
    requestName: ' 查询情侣空间 ',
    httpStatus: '407',
    businessErrorCode: ' 50012 ',
    traceId: ' trace-abc-001 ',
    requestPath: ' /admin/space ',
  }
  const payload = query.buildOperationLogPagePayload(filters, { current: 2, size: 20 })
  assert.deepEqual(payload, {
    current: 2,
    size: 20,
    startTime: '2026-02-01 00:00:00',
    endTime: '2026-02-28 23:59:59',
    userId: 7,
    clientType: 'web',
    onlyFailed: true,
    requestName: '查询情侣空间',
    httpStatus: 407,
    businessErrorCode: '50012',
    traceId: 'trace-abc-001',
    requestPath: '/admin/space',
  })
  assert.equal(typeof payload.userId, 'number')
  assert.equal(typeof payload.httpStatus, 'number')

  // 空白 / 非法（未通过校验前不会被调用）值不进 payload；空值省略。
  const blank = query.buildOperationLogPagePayload({
    startTime: '   ',
    endTime: '',
    userId: '   ',
    clientType: 'unknown',
    onlyFailed: false,
    requestName: '   ',
    httpStatus: 'abc',
    businessErrorCode: '\t',
    traceId: '\n',
    requestPath: '   ',
  }, { current: 1, size: 20 })
  assert.deepEqual(blank, { current: 1, size: 20 })
  // onlyFailed 仅布尔 true 才发送；旧 httpMethod 条件不再进入 payload。
  assert.deepEqual(query.buildOperationLogPagePayload({ onlyFailed: 'true', httpMethod: 'post' }, { current: 1, size: 20 }), {
    current: 1,
    size: 20,
  })
  assert.deepEqual(query.buildOperationLogPagePayload({ clientType: 'MiniProgram', onlyFailed: true, requestName: ' 用户登录 ' }, { current: 1, size: 20 }), {
    current: 1,
    size: 20,
    clientType: 'miniprogram',
    onlyFailed: true,
    requestName: '用户登录',
  })
})

test('buildOperationLogPagePayload：仅一端时间 / 时间范围数组同样可用', () => {
  const onlyStart = query.buildOperationLogPagePayload({ startTime: '2026-02-01 00:00:00', endTime: '' }, { current: 1, size: 20 })
  assert.deepEqual(onlyStart, { current: 1, size: 20, startTime: '2026-02-01 00:00:00' })
  const onlyEnd = query.buildOperationLogPagePayload({ startTime: '', endTime: '2026-02-28 23:59:59' }, { current: 1, size: 20 })
  assert.deepEqual(onlyEnd, { current: 1, size: 20, endTime: '2026-02-28 23:59:59' })
  const ranged = query.buildOperationLogPagePayload({ timeRange: ['2026-02-01 00:00:00', '2026-02-28 23:59:59'] }, { current: 1, size: 20 })
  assert.equal(ranged.startTime, '2026-02-01 00:00:00')
  assert.equal(ranged.endTime, '2026-02-28 23:59:59')
})

test('validateOperationLogFilters：合法条件通过（含仅一端时间、空白条件）', () => {
  assert.deepEqual(query.validateOperationLogFilters({}), { ok: true, message: '' })
  assert.deepEqual(query.validateOperationLogFilters(query.createEmptyOperationLogFilters()), { ok: true, message: '' })
  assert.equal(query.validateOperationLogFilters({ startTime: '2026-02-01 00:00:00', endTime: '2026-02-28 23:59:59' }).ok, true)
  assert.equal(query.validateOperationLogFilters({ startTime: '2026-02-01 00:00:00', endTime: '' }).ok, true)
  assert.equal(query.validateOperationLogFilters({ startTime: '', endTime: '2026-02-28 23:59:59' }).ok, true)
  assert.equal(query.validateOperationLogFilters({ userId: '1', httpStatus: '100' }).ok, true)
  assert.equal(query.validateOperationLogFilters({ userId: ' 42 ', httpStatus: '599' }).ok, true)
  // 同一天闭区间合法。
  assert.equal(query.validateOperationLogFilters({ startTime: '2026-02-02 00:00:00', endTime: '2026-02-02 23:59:59' }).ok, true)
})

test('validateOperationLogFilters：非法时间 / 开始晚于结束 / 非法数字均被拦截', () => {
  assert.equal(query.validateOperationLogFilters({ startTime: '2026-02-30 00:00:00' }).ok, false)
  assert.equal(query.validateOperationLogFilters({ startTime: '2026-13-01 00:00:00' }).ok, false)
  assert.equal(query.validateOperationLogFilters({ startTime: '2026-02-01' }).ok, false)
  assert.equal(query.validateOperationLogFilters({ startTime: '2026-02-01 24:00:00' }).ok, false)
  assert.equal(query.validateOperationLogFilters({ endTime: '2026/02/28 23:59:59' }).ok, false)
  assert.equal(query.validateOperationLogFilters({ endTime: 'abc' }).ok, false)

  const reversed = query.validateOperationLogFilters({ startTime: '2026-03-01 00:00:00', endTime: '2026-02-28 23:59:59' })
  assert.equal(reversed.ok, false)
  assert.match(reversed.message, /开始时间不能晚于结束时间/)

  for (const userId of ['0', '-1', '1.5', 'abc', '1e3']) {
    const result = query.validateOperationLogFilters({ userId })
    assert.equal(result.ok, false, `userId=${userId} 应被拦截`)
    assert.match(result.message, /用户 ID/)
  }
  for (const httpStatus of ['99', '600', '20a', '200.5', '-200']) {
    const result = query.validateOperationLogFilters({ httpStatus })
    assert.equal(result.ok, false, `httpStatus=${httpStatus} 应被拦截`)
    assert.match(result.message, /HTTP 状态码/)
  }
})

test('日期 picker：开始取 00:00:00、结束取 23:59:59，可只填一端也可清空', async () => {
  const page = await mountWithFirstPage([])
  page.onChangeStartDate({ detail: { value: '2026-02-01' } })
  assert.equal(page.data.filters.startTime, '2026-02-01 00:00:00')
  assert.equal(page.data.startDate, '2026-02-01')
  assert.equal(page.data.filters.endTime, '')
  page.onChangeEndDate({ detail: { value: '2026-02-28' } })
  assert.equal(page.data.filters.endTime, '2026-02-28 23:59:59')
  page.onQuery()
  const payload = takeHeld(LIST_PATH).data
  assert.equal(payload.startTime, '2026-02-01 00:00:00')
  assert.equal(payload.endTime, '2026-02-28 23:59:59')
  assert.equal(payload.current, 1)
  assert.equal(payload.size, 20)
  ok(takenOptions(LIST_PATH), { current: 1, size: 20, total: 0, records: [] })
  await settle()

  page.onClearDates()
  assert.equal(page.data.startDate, '')
  assert.equal(page.data.endDate, '')
  assert.equal(page.data.filters.startTime, '')
  assert.equal(page.data.filters.endTime, '')
  page.onQuery()
  assert.deepEqual(takeHeld(LIST_PATH).data, { current: 1, size: 20 })
})

test('展示格式化：用户 / 请求端标签 / 方法 / 状态成功样式 / 失败判定 / 耗时 / 空值与正文原样', () => {
  assert.equal(query.clientTypeLabel('web'), 'Web端')
  assert.equal(query.clientTypeLabel('miniprogram'), '微信小程序端')
  assert.equal(query.clientTypeLabel('other'), '未知')
  assert.equal(query.clientTypeLabel(''), '未知')
  assert.equal(query.clientTypeLabel(undefined), '未知')
  assert.equal(query.httpMethodLabel('post'), 'POST')
  assert.equal(query.httpMethodLabel(''), '-')
  assert.equal(query.formatDurationMs(128), '128 ms')
  assert.equal(query.formatDurationMs(0), '0 ms')
  assert.equal(query.formatDurationMs(null), '-')
  assert.equal(query.formatDurationMs(''), '-')
  assert.equal(query.isSuccessHttpStatus(200), true)
  assert.equal(query.isSuccessHttpStatus(301), true)
  assert.equal(query.isSuccessHttpStatus(399), true)
  assert.equal(query.isSuccessHttpStatus(199), false)
  assert.equal(query.isSuccessHttpStatus(400), false)
  assert.equal(query.isSuccessHttpStatus(500), false)

  assert.equal(query.isOperationLogFailed({ httpStatus: 200, businessErrorCode: '', exceptionSummary: '' }), false)
  assert.equal(query.isOperationLogFailed({ httpStatus: 200, businessErrorCode: '  ', exceptionSummary: '  ' }), false)
  assert.equal(query.isOperationLogFailed({ httpStatus: 200, businessErrorCode: ' 50012 ', exceptionSummary: '' }), true)
  assert.equal(query.isOperationLogFailed({ httpStatus: 200, businessErrorCode: '', exceptionSummary: ' 超时 ' }), true)
  assert.equal(query.isOperationLogFailed({ httpStatus: 199, businessErrorCode: '', exceptionSummary: '' }), true)
  assert.equal(query.isOperationLogFailed({ httpStatus: 400, businessErrorCode: '', exceptionSummary: '' }), true)
  assert.equal(query.isOperationLogFailed({ httpStatus: 500, businessErrorCode: '', exceptionSummary: '' }), true)
  assert.equal(query.isOperationLogFailed({ httpStatus: 0, businessErrorCode: '', exceptionSummary: '' }), true)
  assert.equal(query.isOperationLogFailed({}), true)

  assert.equal(query.formatUserPrimary('平台管理员', 7), '平台管理员（用户 ID 7）')
  assert.equal(query.formatUserPrimary('', 7), '用户 #7')
  assert.equal(query.formatUserPrimary('平台管理员', null), '平台管理员')
  assert.equal(query.formatUserPrimary('', null), '-')
  assert.equal(query.formatUserMeta('平台管理员', 7, 'A-7788'), '恋语 ID A-7788')
  assert.equal(query.formatUserMeta('', 7, ''), '用户 ID 7')
  assert.equal(query.formatUserMeta('平台管理员', 7, 'A-7788'), '恋语 ID A-7788')
  assert.equal(query.formatUserMeta('平台管理员', 7, ''), '-')
  assert.equal(query.formatUserMeta('', null, null), '-')

  assert.equal(query.rawTextOrDash(''), '-')
  assert.equal(query.rawTextOrDash(null), '-')
  assert.equal(query.rawTextOrDash(undefined), '-')
  // 非空原样：不 trim、不解析、不改写。
  assert.equal(query.rawTextOrDash('  {"a":1}\n'), '  {"a":1}\n')
  assert.equal(query.rawTextOrDash('<script>alert(1)</script>'), '<script>alert(1)</script>')
  assert.equal(query.formatTextOrDash('  '), '-')
  assert.equal(query.formatTextOrDash(' 200 '), '200')

  const row = query.buildOperationLogRow(logRow({ userDisplayName: '', userAmourId: '', exceptionSummary: '', clientIp: '', businessErrorCode: '', durationMs: 0 }))
  assert.equal(row.userPrimary, '用户 #7')
  assert.equal(row.userMeta, '用户 ID 7')
  assert.equal(row.exceptionSummaryText, '-')
  assert.equal(row.clientIpText, '-')
  assert.equal(row.businessErrorCodeText, '-')
  assert.equal(row.durationText, '0 ms')
  assert.equal(row.failed, false)
  assert.equal(row.httpStatusTone, 'emerald')
  assert.equal(row.requestNameText, '查询情侣空间列表')
  assert.equal(row.createTimeText, '2026-02-02 10:00:00')

  const fallback = query.buildOperationLogRow(logRow({ id: undefined, userDisplayName: '', userId: undefined, requestName: '', httpStatus: 500 }))
  assert.equal(fallback.id, '-')
  assert.equal(fallback.userPrimary, '-')
  assert.equal(fallback.userMeta, '恋语 ID A-7788')
  assert.equal(fallback.failed, true)
  assert.equal(fallback.httpStatusTone, 'rose')
  assert.equal(fallback.requestNameText, '未知接口（POST /admin/space/list）')
  assert.equal(query.operationLogRequestName({ requestPath: '', requestName: '' }), '-')

  // HTTP 200 但业务错误码 / 异常摘要非空，同样按请求失败展示。
  const bizFailedRow = query.buildOperationLogRow(logRow({ businessErrorCode: ' 50012 ', exceptionSummary: '' }))
  assert.equal(bizFailedRow.failed, true)
  assert.equal(bizFailedRow.httpStatusTone, 'rose')
  const exceptionFailedRow = query.buildOperationLogRow(logRow({ businessErrorCode: '', exceptionSummary: ' 超时 ' }))
  assert.equal(exceptionFailedRow.failed, true)
  assert.equal(exceptionFailedRow.httpStatusTone, 'rose')
  const detailFailed = query.buildOperationLogDetail(logDetail({ httpStatus: 200, businessErrorCode: '50012', exceptionSummary: '' }))
  assert.equal(detailFailed.failed, true)
  assert.equal(detailFailed.httpStatusTone, 'rose')
})

/* ============================ onLoad 守卫 ============================ */

test('onLoad 守卫：非管理员被静默拦截回「我的」，不加载日志列表', async () => {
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

  // 未放行前：查询 / 重置 / 刷新 / 加载更多 / 打开详情均不发请求、不改状态。
  page.onInputTraceId({ detail: { value: 'trace-abc-001' } })
  page.onQuery()
  page.onReset()
  page.onRefresh()
  page.onRetryList()
  page.onLoadMore()
  page.onNextPage()
  page.onOpenDetail({ currentTarget: { dataset: { id: 1 } } })
  await settle()
  assert.equal(page.data.detailVisible, false)
  assert.equal(page.data.rows.length, 0)
  assert.equal(adminRequests().length, 0)
})

test('onLoad 守卫：未登录走登录引导，不加载日志列表', async () => {
  storage.set('amour_logged_out', true)
  const page = createPage()
  await page.onLoad({})
  await settle()

  assert.equal(page.data.pageReady, false)
  assert.equal(requests.length, 0)
  const last = navigations[navigations.length - 1]
  assert.equal(last.type, 'reLaunch')
  assert.equal(last.url, '/pages/login/login?redirect=%2Fpages%2Fadmin-operation-log%2Findex')
})

test('onLoad 守卫：管理员放行 pageReady=true 并加载首屏（current=1,size=20，无空筛选字段）', async () => {
  const page = await mountAdminPage()
  assert.equal(page.data.pageReady, true)
  assert.equal(page.data.loading, true)
  assert.equal(page.data.loaded, false)
  assert.equal(page.data.rows.length, 0)
  assert.equal(page.data.detailVisible, false)

  const listHeld = held.filter(record => record.path === LIST_PATH)
  assert.equal(listHeld.length, 1)
  assert.deepEqual(listHeld[0].data, { current: 1, size: 20 })
  assert.equal(listHeld[0].options.method, 'POST')
  assert.ok(navigations.length === 0)
})

/* ============================ 列表加载 / 空 / 错误重试 ============================ */

test('列表加载成功：展示全部摘要字段、total 与分页状态', async () => {
  const page = await mountWithFirstPage([
    logRow(),
    logRow({
      id: 1002,
      traceId: 'trace-abc-002',
      clientType: 'miniprogram',
      httpMethod: 'GET',
      requestPath: '/user/profile',
      requestName: '',
      httpStatus: 503,
      businessErrorCode: '50012',
      userId: 8,
      userDisplayName: '',
      userAmourId: '',
      clientIp: '',
      durationMs: 42,
      exceptionSummary: '下游超时：读取用户资料失败',
      createTime: '2026-02-02 09:59:59',
    }),
  ], 45)

  assert.equal(page.data.loading, false)
  assert.equal(page.data.error, '')
  assert.equal(page.data.loaded, true)
  assert.equal(page.data.total, 45)
  assert.equal(page.data.current, 1)
  assert.equal(page.data.size, 20)
  assert.equal(page.data.totalPages, 3)
  assert.equal(page.data.hasPrev, false)
  assert.equal(page.data.hasNext, true)
  assert.equal(page.data.canLoadMore, true)

  const [first, second] = page.data.rows
  assert.equal(first.createTimeText, '2026-02-02 10:00:00')
  assert.equal(first.userPrimary, '平台管理员（用户 ID 7）')
  assert.equal(first.userMeta, '恋语 ID A-7788')
  assert.equal(first.clientTypeLabel, 'Web端')
  assert.equal(first.httpMethodText, 'POST')
  assert.equal(first.requestPathText, '/admin/space/list')
  assert.equal(first.requestNameText, '查询情侣空间列表')
  assert.equal(first.httpStatusText, '200')
  assert.equal(first.failed, false)
  assert.equal(first.httpStatusTone, 'emerald')
  assert.equal(first.businessErrorCodeText, '-')
  assert.equal(first.durationText, '128 ms')
  assert.equal(first.clientIpText, '10.0.0.8')
  assert.equal(first.exceptionSummaryText, '-')
  assert.equal(first.traceIdText, 'trace-abc-001')

  assert.equal(second.clientTypeLabel, '微信小程序端')
  assert.equal(second.httpMethodText, 'GET')
  assert.equal(second.userPrimary, '用户 #8')
  assert.equal(second.userMeta, '用户 ID 8')
  assert.equal(second.failed, true)
  assert.equal(second.httpStatusTone, 'rose')
  assert.equal(second.businessErrorCodeText, '50012')
  assert.equal(second.durationText, '42 ms')
  assert.equal(second.clientIpText, '-')
  assert.equal(second.exceptionSummaryText, '下游超时：读取用户资料失败')
  assert.equal(second.requestNameText, '未知接口（GET /user/profile）')
})

test('空态：无记录时展示「暂无符合条件的操作日志」并隐藏分页', async () => {
  const page = await mountWithFirstPage([], 0)
  assert.equal(page.data.loading, false)
  assert.equal(page.data.error, '')
  assert.equal(page.data.rows.length, 0)
  assert.equal(page.data.total, 0)
  assert.equal(page.data.hasNext, false)
  assert.equal(page.data.canLoadMore, false)
  assert.equal(page.data.emptyListText, '暂无符合条件的操作日志')
  const wxml = readFileSync(WXML_FILE, 'utf8')
  assert.ok(wxml.includes('{{emptyListText}}'))
  assert.ok(wxml.includes('wx:if="{{rows.length}}"') || wxml.includes('wx:if="{{rows.length}}"'))
})

test('列表失败：清空旧数据并展示错误；重试成功后恢复列表', async () => {
  const page = await mountWithFirstPage([logRow()], 1)
  assert.equal(page.data.rows.length, 1)
  page.onRefresh()
  const retryHeld = takeHeld(LIST_PATH)
  bizError(retryHeld.options, '操作日志查询失败', 500)
  await settle()

  assert.equal(page.data.loading, false)
  assert.equal(page.data.rows.length, 0, '失败必须清空旧列表')
  assert.equal(page.data.total, 0)
  assert.match(page.data.error, /操作日志查询失败/)
  assert.deepEqual(retryHeld.data, { current: 1, size: 20 }, '刷新保持条件与当前页')

  page.onRetryList()
  const again = takeHeld(LIST_PATH)
  ok(again.options, { current: 1, size: 20, total: 1, records: [logRow()] })
  await settle()
  assert.equal(page.data.error, '')
  assert.equal(page.data.loading, false)
  assert.equal(page.data.rows.length, 1)
  assert.equal(page.data.total, 1)
})

test('列表网络失败：展示错误回退文案，旧数据清空', async () => {
  const page = await mountAdminPage()
  networkFail(takeHeld(LIST_PATH).options)
  await settle()
  assert.equal(page.data.loading, false)
  assert.equal(page.data.rows.length, 0)
  assert.equal(page.data.error, '网络异常，请检查网络后重试')
})

/* ============================ 查询 / 校验 / 重置 / 刷新 ============================ */

test('查询：收集全部筛选字段，空白条件省略，数字转 number，回第 1 页', async () => {
  const page = await mountWithFirstPage([logRow()], 45)
  // 先翻到第 2 页，验证查询会回到第 1 页。
  page.onNextPage()
  ok(takeHeld(LIST_PATH).options, { current: 2, size: 20, total: 45, records: [logRow({ id: 2001 })] })
  await settle()
  assert.equal(page.data.current, 2)

  fillFilters(page)
  page.onQuery()
  const payload = takeHeld(LIST_PATH).data
  assert.deepEqual(payload, {
    current: 1,
    size: 20,
    startTime: '2026-02-01 00:00:00',
    endTime: '2026-02-28 23:59:59',
    userId: 7,
    clientType: 'web',
    onlyFailed: true,
    requestName: '查询情侣空间',
    httpStatus: 200,
    traceId: 'trace-abc-001',
    requestPath: '/admin/space',
  })
  assert.equal(payload.businessErrorCode, undefined)
  ok(takenOptions(LIST_PATH), { current: 1, size: 20, total: 0, records: [] })
  await settle()
  assert.equal(page.data.current, 1)
  assert.equal(page.data.rows.length, 0)
})

test('查询校验：非法用户 ID / 状态码 / 时间倒挂 → toast 提示且不发请求', async () => {
  const page = await mountWithFirstPage([logRow()], 1)
  page.onInputUserId({ detail: { value: '0' } })
  page.onQuery()
  assert.equal(heldCount(LIST_PATH), 0)
  assert.match(toasts[toasts.length - 1], /用户 ID/)

  page.onInputUserId({ detail: { value: '7' } })
  page.onInputHttpStatus({ detail: { value: '700' } })
  page.onQuery()
  assert.equal(heldCount(LIST_PATH), 0)
  assert.match(toasts[toasts.length - 1], /HTTP 状态码/)

  page.onInputHttpStatus({ detail: { value: '200' } })
  page.onChangeStartDate({ detail: { value: '2026-03-01' } })
  page.onChangeEndDate({ detail: { value: '2026-02-01' } })
  page.onQuery()
  assert.equal(heldCount(LIST_PATH), 0)
  assert.match(toasts[toasts.length - 1], /开始时间不能晚于结束时间/)

  // 修正后正常请求，且只发合法值。
  page.onChangeStartDate({ detail: { value: '2026-02-01' } })
  page.onChangeEndDate({ detail: { value: '2026-03-01' } })
  page.onQuery()
  const payload = takeHeld(LIST_PATH).data
  assert.equal(payload.startTime, '2026-02-01 00:00:00')
  assert.equal(payload.endTime, '2026-03-01 23:59:59')
  assert.equal(payload.userId, 7)
  assert.equal(payload.httpStatus, 200)
})

test('clientType 选择器 / 失败开关 / 请求名称：默认不发送，开启与输入后发送且不再发送请求方法', async () => {
  const page = await mountWithFirstPage([], 0)
  page.onChangeClientType({ detail: { value: 1 } })
  page.onQuery()
  let payload = takeHeld(LIST_PATH).data
  assert.deepEqual(payload, { current: 1, size: 20, clientType: 'web' })
  ok(takenOptions(LIST_PATH), { current: 1, size: 20, total: 0, records: [] })
  await settle()

  page.onChangeClientType({ detail: { value: 2 } })
  page.onToggleOnlyFailed()
  page.onInputRequestName({ detail: { value: ' 查询情侣空间 ' } })
  page.onQuery()
  payload = takeHeld(LIST_PATH).data
  assert.deepEqual(payload, {
    current: 1,
    size: 20,
    clientType: 'miniprogram',
    onlyFailed: true,
    requestName: '查询情侣空间',
  })
  assert.equal('httpMethod' in payload, false)
  ok(takenOptions(LIST_PATH), { current: 1, size: 20, total: 0, records: [] })
  await settle()

  page.onChangeClientType({ detail: { value: 0 } })
  page.onToggleOnlyFailed()
  page.onInputRequestName({ detail: { value: '   ' } })
  page.onQuery()
  payload = takeHeld(LIST_PATH).data
  assert.deepEqual(payload, { current: 1, size: 20 })
  ok(takenOptions(LIST_PATH), { current: 1, size: 20, total: 0, records: [] })
})

test('重置：清空筛选、选择器与日期，并回到第 1 页', async () => {
  const page = await mountWithFirstPage([logRow()], 45)
  page.onNextPage()
  ok(takeHeld(LIST_PATH).options, { current: 2, size: 20, total: 45, records: [logRow({ id: 2001 })] })
  await settle()
  fillFilters(page)
  page.onQuery()
  ok(takeHeld(LIST_PATH).options, { current: 1, size: 20, total: 45, records: [logRow()] })
  await settle()
  assert.equal(page.data.filters.userId, '7')
  assert.equal(page.data.filters.onlyFailed, true)
  assert.equal(page.data.filters.requestName, ' 查询情侣空间 ')

  page.onReset()
  const payload = takeHeld(LIST_PATH).data
  assert.deepEqual(payload, { current: 1, size: 20 })
  ok(takenOptions(LIST_PATH), { current: 1, size: 20, total: 45, records: [logRow()] })
  await settle()
  assert.deepEqual(page.data.filters, query.createEmptyOperationLogFilters())
  assert.equal(page.data.startDate, '')
  assert.equal(page.data.endDate, '')
  assert.equal(page.data.clientTypeIndex, 0)
  assert.equal(page.data.filters.onlyFailed, false)
  assert.equal(page.data.filters.requestName, '')
  assert.equal('httpMethod' in page.data.filters, false)
  assert.equal(page.data.current, 1)
})

test('刷新：保持筛选条件与当前页；加载中再次刷新被忽略（禁用）', async () => {
  const page = await mountWithFirstPage([logRow()], 45)
  fillFilters(page)
  page.onQuery()
  ok(takeHeld(LIST_PATH).options, { current: 1, size: 20, total: 45, records: [logRow()] })
  await settle()
  page.onNextPage()
  ok(takeHeld(LIST_PATH).options, { current: 2, size: 20, total: 45, records: [logRow({ id: 2001 })] })
  await settle()
  assert.equal(page.data.current, 2)

  page.onRefresh()
  const refreshHeld = takeHeld(LIST_PATH)
  assert.equal(refreshHeld.data.current, 2)
  assert.equal(refreshHeld.data.size, 20)
  assert.equal(refreshHeld.data.clientType, 'web')
  assert.equal(refreshHeld.data.userId, 7)
  assert.equal(refreshHeld.data.onlyFailed, true)
  assert.equal(refreshHeld.data.requestName, '查询情侣空间')
  assert.equal('httpMethod' in refreshHeld.data, false)
  assert.equal(page.data.loading, true)
  assert.equal(heldCount(LIST_PATH), 0)

  // 加载中：刷新 / 上一页 / 下一页 / 加载更多均被禁用，不产生新请求。
  page.onRefresh()
  page.onPrevPage()
  page.onNextPage()
  page.onLoadMore()
  assert.equal(heldCount(LIST_PATH), 0)

  ok(refreshHeld.options, { current: 2, size: 20, total: 45, records: [logRow({ id: 2001 })] })
  await settle()
  assert.equal(page.data.loading, false)
  assert.equal(page.data.current, 2)
  assert.equal(page.data.rows[0].id, 2001)
})

/* ============================ 分页 / 加载更多 ============================ */

test('分页：上一页 / 下一页 保持条件并正确计算边界', async () => {
  const page = await mountWithFirstPage([logRow()], 45)
  assert.equal(page.data.hasPrev, false)
  assert.equal(page.data.hasNext, true)

  page.onPrevPage() // 第 1 页不能再往前
  assert.equal(heldCount(LIST_PATH), 0)

  page.onNextPage()
  let request = takeHeld(LIST_PATH)
  assert.deepEqual(request.data, { current: 2, size: 20 })
  ok(request.options, { current: 2, size: 20, total: 45, records: [logRow({ id: 2001 })] })
  await settle()
  assert.equal(page.data.current, 2)
  assert.equal(page.data.hasPrev, true)
  assert.equal(page.data.hasNext, true)
  assert.equal(page.data.rows[0].id, 2001)

  page.onNextPage()
  request = takeHeld(LIST_PATH)
  assert.equal(request.data.current, 3)
  ok(request.options, { current: 3, size: 20, total: 45, records: [logRow({ id: 3001 })] })
  await settle()
  assert.equal(page.data.current, 3)
  assert.equal(page.data.hasNext, false)
  assert.equal(page.data.canLoadMore, false)

  page.onNextPage() // 第 3 页不能再往后
  assert.equal(heldCount(LIST_PATH), 0)

  page.onPrevPage()
  request = takeHeld(LIST_PATH)
  assert.equal(request.data.current, 2)
  ok(request.options, { current: 2, size: 20, total: 45, records: [logRow({ id: 2001 })] })
  await settle()
})

test('加载更多：追加下一页记录；最后一页后不再展示加载更多', async () => {
  const page = await mountWithFirstPage([logRow({ id: 1001 })], 45)
  assert.equal(page.data.canLoadMore, true)
  page.onLoadMore()
  let request = takeHeld(LIST_PATH)
  assert.equal(request.data.current, 2)
  assert.equal(request.data.size, 20)
  ok(request.options, { current: 2, size: 20, total: 45, records: [logRow({ id: 1002 }), logRow({ id: 1003 })] })
  await settle()
  assert.deepEqual(page.data.rows.map(row => row.id), [1001, 1002, 1003])
  assert.equal(page.data.current, 2)
  assert.equal(page.data.total, 45)
  assert.equal(page.data.hasNext, true)
  assert.equal(page.data.canLoadMore, true)

  // 追加时保持原筛选条件。
  page.onInputTraceId({ detail: { value: 'trace-abc-001' } })
  page.onLoadMore()
  request = takeHeld(LIST_PATH)
  assert.equal(request.data.current, 3)
  assert.equal(request.data.traceId, 'trace-abc-001')
  ok(request.options, { current: 3, size: 20, total: 45, records: [logRow({ id: 1004 })] })
  await settle()
  assert.deepEqual(page.data.rows.map(row => row.id), [1001, 1002, 1003, 1004])
  assert.equal(page.data.current, 3)
  assert.equal(page.data.hasNext, false)
  assert.equal(page.data.canLoadMore, false)

  page.onLoadMore() // 无更多页，不发请求
  assert.equal(heldCount(LIST_PATH), 0)
})

test('竞态：列表连续查询时，过期响应与过期失败均被丢弃', async () => {
  const page = await mountWithFirstPage([logRow({ id: 1001 })], 1)
  page.onInputTraceId({ detail: { value: 'old' } })
  page.onQuery()
  const oldRequest = takeHeld(LIST_PATH)
  page.onInputTraceId({ detail: { value: 'new' } })
  page.onQuery()
  const newRequest = takeHeld(LIST_PATH)

  // 新请求先返回，旧请求后返回：旧响应不得覆盖。
  ok(newRequest.options, { current: 1, size: 20, total: 1, records: [logRow({ id: 2002, traceId: 'new' })] })
  await settle()
  ok(oldRequest.options, { current: 1, size: 20, total: 1, records: [logRow({ id: 1001, traceId: 'old' })] })
  await settle()
  assert.equal(page.data.loading, false)
  assert.equal(page.data.rows.length, 1)
  assert.equal(page.data.rows[0].id, 2002)
  assert.equal(page.data.rows[0].traceIdText, 'new')

  // 旧请求失败也不得清空 / 写入错误。
  page.onRefresh()
  const oldFail = takeHeld(LIST_PATH)
  page.onInputTraceId({ detail: { value: 'newer' } })
  page.onQuery()
  const newest = takeHeld(LIST_PATH)
  ok(newest.options, { current: 1, size: 20, total: 1, records: [logRow({ id: 3003, traceId: 'newer' })] })
  await settle()
  networkFail(oldFail.options)
  await settle()
  assert.equal(page.data.error, '')
  assert.equal(page.data.loading, false)
  assert.equal(page.data.rows[0].id, 3003)
  assert.equal(page.data.rows.length, 1)

  // 旧失败先到、新请求仍未返回：不应提前清空 loading。
  page.onRefresh()
  const pending = takeHeld(LIST_PATH)
  page.onInputTraceId({ detail: { value: 'latest' } })
  page.onQuery()
  const last = takeHeld(LIST_PATH)
  networkFail(pending.options)
  await settle()
  assert.equal(page.data.loading, true, '旧请求的失败不能提前结束加载态')
  assert.equal(page.data.error, '')
  ok(last.options, { current: 1, size: 20, total: 1, records: [logRow({ id: 4004 })] })
  await settle()
  assert.equal(page.data.loading, false)
  assert.equal(page.data.rows[0].id, 4004)
})

/* ============================ 详情 ============================ */

test('详情：只读展示全部摘要字段 + 请求 / 响应正文原样纯文本（不解析不转义）', async () => {
  const page = await mountWithFirstPage([logRow()], 1)
  page.onOpenDetail({ currentTarget: { dataset: { id: 1001 } } })
  assert.equal(page.data.detailVisible, true)
  assert.equal(page.data.detailLoading, true)
  assert.equal(page.data.detailTargetId, 1001)

  const request = takeHeld(DETAIL_PATH)
  assert.deepEqual(request.data, { id: 1001 })
  assert.equal(request.options.method, 'POST')

  const rawBody = '{\n  "page": 1,\n  "token": "***",\n  "note": "<b>raw</b>"\n}'
  ok(request.options, logDetail({ requestBody: rawBody, responseBody: '', traceId: '', exceptionSummary: '  超时  ' }))
  await settle()

  assert.equal(page.data.detailLoading, false)
  assert.equal(page.data.detailError, '')
  const detail = page.data.detail
  assert.equal(detail.idText, '#1001')
  assert.equal(detail.createTimeText, '2026-02-02 10:00:00')
  assert.equal(detail.userPrimary, '平台管理员（用户 ID 7）')
  assert.equal(detail.userMeta, '恋语 ID A-7788')
  assert.equal(detail.clientTypeLabel, 'Web端')
  assert.equal(detail.httpMethodText, 'POST')
  assert.equal(detail.requestNameText, '查询情侣空间列表')
  assert.equal(detail.requestPathText, '/admin/space/list')
  assert.equal(detail.httpStatusText, '200')
  // HTTP 200 但异常摘要非空，按请求失败展示。
  assert.equal(detail.failed, true)
  assert.equal(detail.httpStatusTone, 'rose')
  assert.equal(detail.businessErrorCodeText, '-')
  assert.equal(detail.durationText, '128 ms')
  assert.equal(detail.clientIpText, '10.0.0.8')
  assert.equal(detail.traceIdText, '-')
  assert.equal(detail.exceptionSummaryText, '超时')
  assert.equal(detail.requestBodyText, rawBody, '请求正文必须原样展示（不 trim / 不解析）')
  assert.equal(detail.responseBodyText, '-', '空正文回退 -')

  // WXML 只做文本插值：不使用 rich-text / v-html 等同物。
  const wxml = readFileSync(WXML_FILE, 'utf8')
  assert.doesNotMatch(wxml, /<rich-text|v-html|innerHTML|nodes="\{\{/)
  assert.ok(wxml.includes('{{bodyNotice}}'))
  assert.ok(wxml.includes('{{detail.requestBodyText}}'))
  assert.ok(wxml.includes('{{detail.responseBodyText}}'))

  // 详情打开期间列表状态不动；关闭后回列表。
  assert.equal(page.data.rows.length, 1)
  assert.equal(page.data.total, 1)
  page.onCloseDetail()
  assert.equal(page.data.detailVisible, false)
  assert.equal(page.data.detail, null)
  assert.equal(page.data.detailTargetId, null)
  assert.equal(page.data.rows.length, 1)
  assert.equal(page.data.current, 1)
})

test('详情空值：用户 / 路径 / 状态等缺失退化为 -，纯文本正文空显示 -', async () => {
  const page = await mountWithFirstPage([logRow()], 1)
  page.onOpenDetail({ currentTarget: { dataset: { id: 1001 } } })
  ok(takeHeld(DETAIL_PATH).options, {
    id: 1001,
    requestBody: null,
    responseBody: undefined,
  })
  await settle()
  const detail = page.data.detail
  assert.equal(detail.idText, '#1001')
  assert.equal(detail.userPrimary, '-')
  assert.equal(detail.userMeta, '-')
  assert.equal(detail.clientTypeLabel, '未知')
  assert.equal(detail.httpMethodText, '-')
  assert.equal(detail.requestNameText, '-')
  assert.equal(detail.requestPathText, '-')
  assert.equal(detail.httpStatusText, '-')
  assert.equal(detail.failed, true)
  assert.equal(detail.httpStatusTone, 'rose')
  assert.equal(detail.businessErrorCodeText, '-')
  assert.equal(detail.durationText, '-')
  assert.equal(detail.clientIpText, '-')
  assert.equal(detail.traceIdText, '-')
  assert.equal(detail.exceptionSummaryText, '-')
  assert.equal(detail.requestBodyText, '-')
  assert.equal(detail.responseBodyText, '-')
})

test('详情失败：展示错误并可重试；重试成功后恢复', async () => {
  const page = await mountWithFirstPage([logRow()], 1)
  page.onOpenDetail({ currentTarget: { dataset: { id: 1001 } } })
  bizError(takeHeld(DETAIL_PATH).options, '日志详情不存在', 500)
  await settle()
  assert.equal(page.data.detailVisible, true)
  assert.equal(page.data.detailLoading, false)
  assert.equal(page.data.detail, null)
  assert.match(page.data.detailError, /日志详情不存在/)

  page.onDetailRetry()
  const retry = takeHeld(DETAIL_PATH)
  assert.deepEqual(retry.data, { id: 1001 })
  ok(retry.options, logDetail())
  await settle()
  assert.equal(page.data.detailError, '')
  assert.equal(page.data.detailLoading, false)
  assert.equal(page.data.detail.idText, '#1001')
  assert.equal(page.data.detail.responseBodyText, logDetail().responseBody)
})

test('详情网络失败：错误文案回退，关闭后错误清空', async () => {
  const page = await mountWithFirstPage([logRow()], 1)
  page.onOpenDetail({ currentTarget: { dataset: { id: 1001 } } })
  networkFail(takeHeld(DETAIL_PATH).options)
  await settle()
  assert.equal(page.data.detailError, '网络异常，请检查网络后重试')
  page.onCloseDetail()
  assert.equal(page.data.detailError, '')
  assert.equal(page.data.detailVisible, false)
})

test('详情竞态：快速切换不同日志，旧响应 / 旧失败不覆盖新详情', async () => {
  const page = await mountWithFirstPage([logRow({ id: 1001 }), logRow({ id: 1002 })], 2)

  page.onOpenDetail({ currentTarget: { dataset: { id: 1001 } } })
  const first = takeHeld(DETAIL_PATH)
  page.onCloseDetail()
  page.onOpenDetail({ currentTarget: { dataset: { id: 1002 } } })
  const second = takeHeld(DETAIL_PATH)

  assert.equal(second.data.id, 1002)
  ok(second.options, logDetail({ id: 1002, traceId: 'trace-second', requestBody: 'second-body' }))
  await settle()
  assert.equal(page.data.detail.idText, '#1002')
  assert.equal(page.data.detail.requestBodyText, 'second-body')

  // 旧详情后到：不得覆盖。
  ok(first.options, logDetail({ id: 1001, traceId: 'trace-first', requestBody: 'first-body' }))
  await settle()
  assert.equal(page.data.detail.idText, '#1002')
  assert.equal(page.data.detail.requestBodyText, 'second-body')
  assert.equal(page.data.detailLoading, false)

  // 旧详情失败：不得写入 detailError / 清空新详情。
  page.onRefresh()
  ok(takeHeld(LIST_PATH).options, { current: 1, size: 20, total: 2, records: [logRow({ id: 1001 }), logRow({ id: 1002 })] })
  await settle()
  page.onOpenDetail({ currentTarget: { dataset: { id: 1001 } } })
  const oldDetail = takeHeld(DETAIL_PATH)
  page.onOpenDetail({ currentTarget: { dataset: { id: 1002 } } })
  const newDetail = takeHeld(DETAIL_PATH)
  ok(newDetail.options, logDetail({ id: 1002, requestBody: 'new-body' }))
  await settle()
  networkFail(oldDetail.options)
  await settle()
  assert.equal(page.data.detailError, '')
  assert.equal(page.data.detail.idText, '#1002')
  assert.equal(page.data.detail.requestBodyText, 'new-body')
  assert.equal(page.data.detailLoading, false)
})

test('详情关闭：关闭后旧响应到达不重新打开详情；列表条件 / 页码 / 数据保持', async () => {
  const page = await mountWithFirstPage([logRow()], 45)
  fillFilters(page)
  page.onQuery()
  ok(takeHeld(LIST_PATH).options, { current: 1, size: 20, total: 45, records: [logRow()] })
  await settle()
  page.onNextPage()
  ok(takeHeld(LIST_PATH).options, { current: 2, size: 20, total: 45, records: [logRow({ id: 2001 })] })
  await settle()
  assert.equal(page.data.current, 2)
  assert.equal(page.data.filters.traceId, 'trace-abc-001')

  page.onOpenDetail({ currentTarget: { dataset: { id: 2001 } } })
  const pending = takeHeld(DETAIL_PATH)
  page.onCloseDetail()
  ok(pending.options, logDetail({ id: 2001 }))
  await settle()
  assert.equal(page.data.detailVisible, false)
  assert.equal(page.data.detail, null)
  assert.equal(page.data.detailLoading, false)
  assert.equal(page.data.rows[0].id, 2001)
  assert.equal(page.data.current, 2)
  assert.equal(page.data.total, 45)
  assert.equal(page.data.filters.clientType, 'web')
  assert.equal(page.data.startDate, '2026-02-01')
  assert.equal(page.data.endDate, '2026-02-28')
  // 关闭后旧详情请求不会触发新的列表请求。
  assert.equal(requests.filter(r => r.path === LIST_PATH).length, 3)
})

test('整行点击与「查看详情」按钮共用 onOpenDetail；无 id 的点击不请求', async () => {
  const page = await mountWithFirstPage([logRow()], 1)
  page.onOpenDetail({ currentTarget: { dataset: {} } })
  await settle()
  assert.equal(page.data.detailVisible, false)
  assert.equal(heldCount(DETAIL_PATH), 0)

  page.onOpenDetail({ currentTarget: { dataset: { id: '1001' } } })
  assert.deepEqual(takeHeld(DETAIL_PATH).data, { id: 1001 })
  ok(takenOptions(DETAIL_PATH), logDetail())
  await settle()
  assert.equal(page.data.detail.idText, '#1001')
  // 模板中卡片整行 bindtap 与详情按钮 catchtap 都指向 onOpenDetail。
  const wxml = readFileSync(WXML_FILE, 'utf8')
  assert.match(wxml, /class="log-card"[^>]*bindtap="onOpenDetail"/)
  assert.match(wxml, /catchtap="onOpenDetail"/)
})

/* ============================ 返回层级（逐级返回） ============================ */

test('iOS 日志详情压入真实页面栈，返回后仍使用原列表实例', async () => {
  const list = await mountWithFirstPage([logRow()], 1)
  wx.getDeviceInfo = () => ({ platform: 'ios' })
  list.onOpenDetail({ currentTarget: { dataset: { id: 1001 } } })
  assert.deepEqual(navigations, [{
    type: 'navigateTo', url: '/pages/admin-operation-log/index?detailId=1001',
  }])
  assert.equal(list.data.detailVisible, false)
  assert.equal(heldCount(DETAIL_PATH), 0)

  const detail = createPage()
  const load = detail.onLoad({ detailId: '1001' })
  await settle()
  ok(takeHeld(DETAIL_PATH).options, logDetail())
  await load
  assert.equal(detail.data.nativeDetail, true)
  assert.equal(detail.data.containerVisible, false)
  assert.equal(heldCount(LIST_PATH), 0)
  detail.onCloseDetail()
  assert.deepEqual(navigations.at(-1), { type: 'navigateBack', delta: 1, url: '' })
  assert.equal(list.data.rows[0].id, 1001)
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
  assert.match(wxml, /class="page-layer page-layer--detail [\s\S]*?style="transform: translateX\(\{\{detailOffset\}\}px\);"/)
})

test('返回层级：日志详情打开时导航栏返回 / 右滑返回只关闭详情回到日志列表，列表态再次返回才退出本页', async () => {
  const page = await mountWithFirstPage([logRow({ id: 1001 }), logRow({ id: 1002 })], 2)
  page.onOpenDetail({ currentTarget: { dataset: { id: 1001 } } })
  ok(takeHeld(DETAIL_PATH).options, logDetail({ id: 1001 }))
  await settle()
  assert.equal(page.data.detailDragging, false, '打开详情时启用入场过渡')
  assert.equal(page.data.detailVisible, true)
  navigations.length = 0

  // 右滑返回只关闭详情，不弹栈、不回「我的」。
  page.onCloseDetail()
  assert.equal(page.data.detailVisible, false)
  assert.equal(page.data.detail, null)
  assert.equal(page.data.detailTargetId, null)
  assert.equal(page.data.detailClosing, true, '离场期间用离开瞬间快照继续渲染')
  assert.equal(page.data.detailClosingView.detail.idText, '#1001')
  assert.equal(page.data.containerVisible, false, '点击返回交给 page-container 的右侧滑出过渡')
  assert.equal(page.data.detailTransition, false)
  assert.equal(page.data.detailOffset, 0)
  assert.equal(page.data.rows.length, 2, '列表数据与页码保持不变')
  assert.equal(page.data.total, 2)
  assert.equal(navigations.length, 0, '详情态返回不能离开操作日志页')
  // 离场动画结束后收尾关闭态。
  page._finishDetailClose()
  assert.equal(page.data.containerVisible, false)
  assert.equal(page.data.detailClosing, false)
  assert.equal(page.data.detailClosingView, null)
  assert.equal(page.data.detailOffset, 0)
  assert.equal(page.data.detailTransition, false)

  // 导航栏返回同样先关闭详情。
  page.onOpenDetail({ currentTarget: { dataset: { id: 1002 } } })
  ok(takeHeld(DETAIL_PATH).options, logDetail({ id: 1002 }))
  await settle()
  assert.equal(page.data.detailVisible, true)
  page.onNavBack()
  assert.equal(page.data.detailVisible, false)
  assert.equal(page.data.rows.length, 2)
  assert.equal(navigations.length, 0)

  // 列表态返回才退出到上一级菜单（「我的」），只弹出一层。
  page.onNavBack()
  assert.deepEqual(navigations, [{ type: 'navigateBack', delta: 1, url: '' }])
})

test('返回层级：直达操作日志（页面栈仅本页）时，详情返回仍只关详情，列表态返回兜底回「我的」', async () => {
  const page = await mountWithFirstPage([logRow({ id: 1001 })], 1)
  currentPages = [{ route: 'pages/admin-operation-log/index' }]
  page.onOpenDetail({ currentTarget: { dataset: { id: 1001 } } })
  ok(takeHeld(DETAIL_PATH).options, logDetail({ id: 1001 }))
  await settle()
  navigations.length = 0

  page.onCloseDetail()
  assert.equal(page.data.detailVisible, false)
  assert.equal(navigations.length, 0)

  page.onNavBack()
  assert.deepEqual(navigations, [{ type: 'reLaunch', url: '/pages/profile/profile' }])
})

/* ============================ 右滑返回跟手手势 ============================ */

test('右滑返回结构：详情层以捕获阶段绑定跟手位移与触摸事件', () => {
  const wxml = readFileSync(WXML_FILE, 'utf8')
  assert.match(wxml, /style="transform: translateX\(\{\{detailOffset\}\}px\);"/)
  assert.match(wxml, /detailTransition \|\| !detailDragging \? 'is-swipe-transition' : ''/, '拖动时关闭过渡，松手 / 进入 / 离场时开启过渡')
  // 必须用捕获阶段（capture-bind）：详情内容在 scroll-view 内，冒泡阶段的 touchmove 会被滚动容器先消费，
  // 详情层收不到事件，右滑就没有跟手位移与过渡。
  assert.match(wxml, /capture-bind:touchstart="onDetailTouchStart"/)
  assert.match(wxml, /capture-bind:touchmove="onDetailTouchMove"/)
  assert.match(wxml, /capture-bind:touchend="onDetailTouchEnd"/)
  assert.match(wxml, /capture-bind:touchcancel="onDetailTouchCancel"/)
  assert.doesNotMatch(wxml, /duration="\{\{0\}\}"/)
  assert.doesNotMatch(wxml, /height:0;overflow:hidden/)
})

test('右滑返回手势：详情跟随手指位移；未达阈值回弹；达距离/速度阈值关闭并保留列表筛选、页码与数据', async () => {
  const page = await mountWithFirstPage([logRow({ id: 1001 })], 45)
  fillFilters(page)
  page.onQuery()
  ok(takeHeld(LIST_PATH).options, { current: 1, size: 20, total: 45, records: [logRow({ id: 1001 })] })
  await settle()
  page.onNextPage()
  ok(takeHeld(LIST_PATH).options, { current: 2, size: 20, total: 45, records: [logRow({ id: 2001 })] })
  await settle()
  page.onOpenDetail({ currentTarget: { dataset: { id: 2001 } } })
  ok(takeHeld(DETAIL_PATH).options, logDetail({ id: 2001 }))
  await settle()
  navigations.length = 0

  // 跟手位移：位移与手指位移一致，拖动期间不开启过渡
  page.onDetailTouchStart({ touches: [{ clientX: 20, clientY: 200 }], timeStamp: 1000 })
  page.onDetailBeforeLeave()
  assert.equal(page.data.detailVisible, true, '活动触摸手势不能被 page-container 提前关闭')
  assert.equal(page.data.containerVisible, true)
  page.onDetailTouchMove({ touches: [{ clientX: 70, clientY: 202 }], timeStamp: 1200 })
  assert.equal(page.data.detailOffset, 50)
  assert.equal(page.data.detailTransition, false)
  page.onDetailBeforeLeave()
  assert.equal(page.data.detailVisible, true)
  assert.equal(page.data.detailOffset, 50)

  // 距离 / 速度均未达阈值：回弹回详情原位置
  page.onDetailTouchEnd({ changedTouches: [{ clientX: 70, clientY: 202 }], timeStamp: 1300 })
  assert.equal(page.data.detailOffset, 0)
  assert.equal(page.data.detailVisible, true)
  assert.equal(page.data.detailClosing, false)
  assert.equal(navigations.length, 0)

  // 达到距离阈值：滑出后关闭详情，留在日志列表且不弹出页面
  page.onDetailTouchStart({ touches: [{ clientX: 20, clientY: 200 }], timeStamp: 2000 })
  page.onDetailTouchMove({ touches: [{ clientX: 170, clientY: 200 }], timeStamp: 2200 })
  assert.equal(page.data.detailOffset, 150)
  page.onDetailBeforeLeave()
  assert.equal(page.data.detailVisible, true, '距离阈值仍在松手时判定')
  assert.equal(page.data.detailOffset, 150)
  page.onDetailTouchEnd({ changedTouches: [{ clientX: 170, clientY: 200 }], timeStamp: 2300 })
  assert.equal(page.data.detailVisible, false)
  assert.equal(page.data.detail, null)
  assert.equal(page.data.detailClosing, true)
  assert.equal(page.data.detailOffset, 375, '松手后从手指位置连续滑出到屏宽')
  assert.equal(page.data.detailTransition, true, '松手完成返回时开启过渡')
  assert.equal(page.data.detailClosingView.detail.idText, '#2001')
  assert.equal(page.data.rows.length, 1)
  assert.equal(page.data.rows[0].id, 2001)
  assert.equal(page.data.current, 2)
  assert.equal(page.data.total, 45)
  assert.equal(page.data.filters.traceId, 'trace-abc-001')
  assert.equal(page.data.startDate, '2026-02-01')
  assert.equal(page.data.endDate, '2026-02-28')
  assert.equal(navigations.length, 0)

  // 快速短滑：距离不足但速度达到阈值，同样完成返回
  page.onOpenDetail({ currentTarget: { dataset: { id: 1001 } } })
  ok(takeHeld(DETAIL_PATH).options, logDetail({ id: 1001 }))
  await settle()
  page.onDetailTouchStart({ touches: [{ clientX: 20, clientY: 200 }], timeStamp: 3000 })
  page.onDetailTouchMove({ touches: [{ clientX: 60, clientY: 200 }], timeStamp: 3010 })
  page.onDetailTouchEnd({ changedTouches: [{ clientX: 60, clientY: 200 }], timeStamp: 3020 })
  assert.equal(page.data.detailVisible, false)
  assert.equal(page.data.rows.length, 1)
  assert.equal(navigations.length, 0)

  // touchcancel 中断：回弹复位且不关闭详情
  page.onOpenDetail({ currentTarget: { dataset: { id: 1001 } } })
  ok(takeHeld(DETAIL_PATH).options, logDetail({ id: 1001 }))
  await settle()
  page.onDetailTouchStart({ touches: [{ clientX: 20, clientY: 200 }], timeStamp: 4000 })
  page.onDetailTouchMove({ touches: [{ clientX: 120, clientY: 200 }], timeStamp: 4200 })
  assert.equal(page.data.detailOffset, 100)
  page.onDetailTouchCancel({ changedTouches: [{ clientX: 120, clientY: 200 }], timeStamp: 4300 })
  assert.equal(page.data.detailOffset, 0)
  assert.equal(page.data.detailVisible, true)
  assert.equal(page.data.detailClosing, false)
})

test('右滑返回跟手态：确认横向右滑后进入 drag 态（解除入场动画），重新打开详情时复位', async () => {
  const page = await mountWithFirstPage([logRow({ id: 1001 })], 1)
  page.onOpenDetail({ currentTarget: { dataset: { id: 1001 } } })
  ok(takeHeld(DETAIL_PATH).options, logDetail({ id: 1001 }))
  await settle()

  // 刚打开：入场动画生效，不处于 drag 态。
  assert.equal(page.data.detailDragging, false)

  // 手指按下：立即进入跟手态并清掉过渡。
  page.onDetailTouchStart({ touches: [{ clientX: 20, clientY: 200 }], timeStamp: 1000 })
  assert.equal(page.data.detailDragging, true)
  assert.equal(page.data.detailTransition, false)

  // 位移未超过方向锁阈值：仍不进入 drag 态（避免误触打断入场动画）。
  page.onDetailTouchMove({ touches: [{ clientX: 24, clientY: 201 }], timeStamp: 1100 })
  assert.equal(page.data.detailDragging, true)

  // 确认横向右滑：进入跟手态，位移严格等于手指位移。
  page.onDetailTouchMove({ touches: [{ clientX: 60, clientY: 201 }], timeStamp: 1200 })
  assert.equal(page.data.detailDragging, true)
  assert.equal(page.data.detailOffset, 40)
  assert.equal(page.data.detailTransition, false)

  // 松手回弹：过渡只作用于回弹；toast 结束后退出跟手态，恢复入场过渡。
  page.onDetailTouchEnd({ changedTouches: [{ clientX: 60, clientY: 201 }], timeStamp: 1300 })
  assert.equal(page.data.detailTransition, true)
  assert.equal(page.data.detailOffset, 0)
  assert.equal(page.data.detailDragging, true)
  await new Promise(resolve => setTimeout(resolve, DETAIL_BOUNCE_WAIT))
  assert.equal(page.data.detailTransition, false)
  assert.equal(page.data.detailDragging, false)

  // 重新打开详情必须复位 drag 态，否则下一次入场动画会被永久抑制。
  page.onCloseDetail()
  page.onOpenDetail({ currentTarget: { dataset: { id: 1001 } } })
  ok(takeHeld(DETAIL_PATH).options, logDetail({ id: 1001 }))
  await settle()
  assert.equal(page.data.detailDragging, false)
})

test('右滑返回跟手态：纵向滚动与左滑不算右滑返回，不打断入场动画也不产生位移', async () => {
  const page = await mountWithFirstPage([logRow({ id: 1001 })], 1)
  page.onOpenDetail({ currentTarget: { dataset: { id: 1001 } } })
  ok(takeHeld(DETAIL_PATH).options, logDetail({ id: 1001 }))
  await settle()

  // 纵向滑动：交给 scroll-view 滚动，详情层不产生位移、不进入 drag 态。
  page.onDetailTouchStart({ touches: [{ clientX: 100, clientY: 200 }], timeStamp: 1000 })
  page.onDetailTouchMove({ touches: [{ clientX: 104, clientY: 320 }], timeStamp: 1200 })
  assert.equal(page.data.detailOffset, 0)
  assert.equal(page.data.detailDragging, true)
  page.onDetailTouchEnd({ changedTouches: [{ clientX: 104, clientY: 320 }], timeStamp: 1300 })
  assert.equal(page.data.detailOffset, 0)
  assert.equal(page.data.detailDragging, true)
  assert.equal(page.data.detailVisible, true)

  // 左滑：同样不触发右滑返回。
  page.onDetailTouchStart({ touches: [{ clientX: 200, clientY: 200 }], timeStamp: 2000 })
  page.onDetailTouchMove({ touches: [{ clientX: 120, clientY: 200 }], timeStamp: 2200 })
  assert.equal(page.data.detailOffset, 0)
  assert.equal(page.data.detailDragging, true)
  page.onDetailTouchEnd({ changedTouches: [{ clientX: 120, clientY: 200 }], timeStamp: 2300 })
  assert.equal(page.data.detailVisible, true)
  assert.equal(page.data.detailDragging, true)
})

test('系统右滑返回：日志详情由 page-container 接管，只关闭详情回到日志列表，保留筛选 / 页码 / 数据并恢复滚动位置', async () => {
  const page = await mountWithFirstPage([logRow({ id: 1001 })], 45)
  fillFilters(page)
  page.onQuery()
  ok(takeHeld(LIST_PATH).options, { current: 1, size: 20, total: 45, records: [logRow({ id: 1001 })] })
  await settle()
  page.onNextPage()
  ok(takeHeld(LIST_PATH).options, { current: 2, size: 20, total: 45, records: [logRow({ id: 2001 })] })
  await settle()
  page.onListScroll({ detail: { scrollTop: 540 } })
  page.onOpenDetail({ currentTarget: { dataset: { id: 2001 } } })
  ok(takeHeld(DETAIL_PATH).options, logDetail({ id: 2001 }))
  await settle()
  assert.equal(page.data.containerVisible, true)
  navigations.length = 0

  // 系统右滑 / 安卓返回键 / navigateBack 被 page-container 接管：beforeleave 只关闭日志详情，不弹栈。
  page.onDetailBeforeLeave()
  assert.equal(page.data.containerVisible, false)
  assert.equal(page.data.detailVisible, false)
  assert.equal(page.data.detail, null)
  assert.equal(page.data.detailTargetId, null)
  assert.equal(page.data.detailClosing, true, '离场期间用离开瞬间快照继续渲染')
  assert.equal(page.data.detailClosingView.detail.idText, '#2001')
  assert.equal(page.data.detailOffset, 0)
  assert.equal(page.data.detailTransition, false)
  assert.equal(page.data.rows.length, 1)
  assert.equal(page.data.rows[0].id, 2001)
  assert.equal(page.data.current, 2)
  assert.equal(page.data.total, 45)
  assert.equal(page.data.filters.traceId, 'trace-abc-001')
  assert.equal(page.data.startDate, '2026-02-01')
  assert.equal(page.data.endDate, '2026-02-28')
  assert.equal(page.data.listScrollTop, 540, '返回上一级时恢复进入详情前的列表滚动位置')
  assert.equal(navigations.length, 0, '系统右滑不能退出到「我的」')

  page.onDetailAfterLeave()
  assert.equal(page.data.containerVisible, false)
  assert.equal(page.data.detailClosing, false)
  assert.equal(page.data.detailClosingView, null)
  assert.equal(page.data.detailOffset, 0)
})

test('列表位置恢复：日志详情跟手右滑 / 返回按钮关闭后恢复列表滚动位置，筛选与页码保持不变', async () => {
  const page = await mountWithFirstPage([logRow({ id: 1001 }), logRow({ id: 1002 })], 45)
  fillFilters(page)
  page.onQuery()
  ok(takeHeld(LIST_PATH).options, { current: 1, size: 20, total: 45, records: [logRow({ id: 1001 })] })
  await settle()
  page.onNextPage()
  ok(takeHeld(LIST_PATH).options, { current: 2, size: 20, total: 45, records: [logRow({ id: 2001 })] })
  await settle()
  page.onListScroll({ detail: { scrollTop: 360 } })
  navigations.length = 0

  // 跟手右滑达到阈值关闭：容器保持展示，滑出结束后收起容器，列表回到进入前位置。
  page.onOpenDetail({ currentTarget: { dataset: { id: 2001 } } })
  ok(takeHeld(DETAIL_PATH).options, logDetail({ id: 2001 }))
  await settle()
  page.onDetailTouchStart({ touches: [{ clientX: 20, clientY: 200 }], timeStamp: 1000 })
  page.onDetailTouchMove({ touches: [{ clientX: 170, clientY: 200 }], timeStamp: 1200 })
  page.onDetailTouchEnd({ changedTouches: [{ clientX: 170, clientY: 200 }], timeStamp: 1300 })
  assert.equal(page.data.containerVisible, true)
  assert.equal(page.data.detailVisible, false)
  assert.equal(page.data.detailClosing, true)
  assert.equal(page.data.detailOffset, 375)
  assert.equal(page.data.detailTransition, true)
  assert.equal(page.data.listScrollTop, 360, '开始返回即恢复列表滚动位置')
  assert.equal(page.data.rows.length, 1)
  assert.equal(page.data.rows[0].id, 2001)
  assert.equal(page.data.current, 2)
  assert.equal(page.data.total, 45)
  assert.equal(page.data.filters.traceId, 'trace-abc-001')
  assert.equal(navigations.length, 0)
  page._finishDetailClose()
  assert.equal(page.data.containerVisible, false)
  assert.equal(page.data.detailClosing, false)
  assert.equal(page.data.listScrollTop, 360)

  // 再次进入后滚动到新位置：点击返回按钮关闭后恢复最新停留位置。
  page.onListScroll({ detail: { scrollTop: 780 } })
  page.onOpenDetail({ currentTarget: { dataset: { id: 1001 } } })
  ok(takeHeld(DETAIL_PATH).options, logDetail({ id: 1001 }))
  await settle()
  page.onCloseDetail()
  assert.equal(page.data.containerVisible, false)
  assert.equal(page.data.listScrollTop, 780)
  page._finishDetailClose()
  assert.equal(page.data.rows.length, 1)
  assert.equal(page.data.rows[0].id, 2001)
  assert.equal(page.data.current, 2)
  assert.equal(page.data.filters.traceId, 'trace-abc-001')
  assert.equal(navigations.length, 0)
})
