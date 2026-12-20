import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'

/**
 * 管理员接口封装测试：路径、payload 形态、解包与错误语义。
 *
 * - 所有路径必须是 `/admin/...`（与 Web 端完全一致，不带 `/api` 前缀）；
 * - payload 里 undefined / null 的字段不发出，false / 0 / 空串保留；
 * - 成功返回 Response.data（不解包成整个响应体）；
 * - 失败保留 ApiError（statusCode / message / errorCode）；
 * - 请求层注入 token、处理 401，本层不读 token、不重复做 401 跳转。
 */

const requests = []
let responseHandler = null
const storage = new Map()

globalThis.wx = {
  getAccountInfoSync: () => ({ miniProgram: { envVersion: 'release' } }),
  getStorageSync: key => (storage.has(key) ? storage.get(key) : ''),
  setStorageSync: (key, value) => storage.set(key, value),
  removeStorageSync: key => storage.delete(key),
  request(options) {
    requests.push(options)
    if (responseHandler) responseHandler(options, requests.length)
  },
}

const { ApiError } = await import('../miniprogram/utils/request.js')
const dashboard = await import('../miniprogram/api/admin-dashboard.ts')
const review = await import('../miniprogram/api/admin-space-review.ts')
const space = await import('../miniprogram/api/admin-space.ts')
const log = await import('../miniprogram/api/admin-operation-log.ts')

function okBody(data) {
  return { statusCode: 200, data: { success: true, data } }
}

function expectSuccess(data) {
  responseHandler = options => options.success(okBody(data))
}

/** 去掉 baseUrl（含 `/api` 前缀）后得到业务接口路径：与 Web 端一致应为 `/admin/...`。 */
function pathOf(options) {
  return String(options.url).replace(/^https?:\/\/[^/]+/, '').replace(/^\/api/, '')
}

test.beforeEach(() => {
  requests.length = 0
  responseHandler = null
  storage.clear()
  storage.set('amour_token', 'token-a')
})

// ============================ 路径与 payload ============================

test('dashboard：summary 无参 → POST /admin/dashboard/summary；activity 传日期', async () => {
  expectSuccess({ totalSpaceCount: 3 })
  const summary = await dashboard.fetchAdminDashboardSummary()
  assert.deepEqual(summary, { totalSpaceCount: 3 })
  assert.equal(requests.length, 1)
  assert.equal(pathOf(requests[0]), '/admin/dashboard/summary')
  assert.equal(requests[0].method, 'POST')
  // 请求层拼接 baseUrl（可能自带 /api 前缀）；传给 post 的业务路径本身是 /admin/...。
  assert.equal(pathOf(requests[0]).startsWith('/admin/'), true)

  expectSuccess({ totalPv: 1 })
  await dashboard.fetchAdminDashboardActivity({ startDate: '2026-01-01', endDate: '2026-01-07' })
  assert.equal(pathOf(requests[1]), '/admin/dashboard/activity')
  assert.deepEqual(requests[1].data, { startDate: '2026-01-01', endDate: '2026-01-07' })

  // undefined / null 字段不发出。
  await dashboard.fetchAdminDashboardActivity({ startDate: '2026-01-01', endDate: undefined })
  assert.deepEqual(requests[2].data, { startDate: '2026-01-01' })
  await dashboard.fetchAdminDashboardActivity({ startDate: undefined, endDate: null })
  assert.deepEqual(requests[3].data, {})
})

test('space-review：list / detail / approve / reject / item approve / item reject 路径与 payload', async () => {
  expectSuccess({ current: 1, records: [] })
  await review.fetchAdminSpaceReviewPage({ current: 1, size: 10, keyword: undefined, reviewType: null, status: 0 })
  assert.equal(pathOf(requests[0]), '/admin/space-review/list')
  assert.deepEqual(requests[0].data, { current: 1, size: 10, status: 0 })

  expectSuccess({ submissionId: 5 })
  const detail = await review.fetchAdminSpaceReviewDetail(5)
  assert.deepEqual(detail, { submissionId: 5 })
  assert.equal(pathOf(requests[1]), '/admin/space-review/detail')
  assert.deepEqual(requests[1].data, { submissionId: 5 })

  expectSuccess(null)
  await review.approveAdminSpaceReview(5)
  assert.equal(pathOf(requests[2]), '/admin/space-review/approve')
  assert.deepEqual(requests[2].data, { submissionId: 5, reason: '' })

  await review.approveAdminSpaceReview(5, '  资料齐全  ')
  assert.equal(pathOf(requests[3]), '/admin/space-review/approve')
  assert.deepEqual(requests[3].data, { submissionId: 5, reason: '资料齐全' })

  await review.rejectAdminSpaceReview(5, '缺少封面')
  assert.equal(pathOf(requests[4]), '/admin/space-review/reject')
  assert.deepEqual(requests[4].data, { submissionId: 5, reason: '缺少封面' })

  await review.rejectAdminSpaceReview(5, '缺少封面', { itemType: 'story', itemId: 9 })
  assert.equal(pathOf(requests[5]), '/admin/space-review/reject')
  assert.deepEqual(requests[5].data, { submissionId: 5, reason: '缺少封面', itemType: 'story', itemId: 9 })

  await review.rejectAdminSpaceReview(5, '整笔驳回', null)
  assert.deepEqual(requests[6].data, { submissionId: 5, reason: '整笔驳回' })

  await review.approveAdminSpaceReviewItem(5, { itemType: 'story', itemId: 9 })
  assert.equal(pathOf(requests[7]), '/admin/space-review/item/approve')
  assert.deepEqual(requests[7].data, { submissionId: 5, itemType: 'story', itemId: 9, reason: '' })

  await review.approveAdminSpaceReviewItem(5, { itemType: 'story', itemId: 9 }, '通过')
  assert.deepEqual(requests[8].data, { submissionId: 5, itemType: 'story', itemId: 9, reason: '通过' })

  await review.rejectAdminSpaceReviewItem(5, { itemType: 'photo', itemId: 12 }, '图片不清晰')
  assert.equal(pathOf(requests[9]), '/admin/space-review/item/reject')
  assert.deepEqual(requests[9].data, {
    submissionId: 5,
    itemType: 'photo',
    itemId: 12,
    reason: '图片不清晰',
  })
})

test('space：list / detail / archive list / archive detail 路径与 payload', async () => {
  expectSuccess({ current: 1, size: 10, total: 0, records: [] })
  await space.fetchAdminSpacePage({ current: 1, size: 10, keyword: '', status: 0, visibility: undefined })
  assert.equal(pathOf(requests[0]), '/admin/space/list')
  assert.deepEqual(requests[0].data, { current: 1, size: 10, keyword: '', status: 0 })

  expectSuccess({ spaceId: 7 })
  await space.fetchAdminSpaceDetail(7)
  assert.equal(pathOf(requests[1]), '/admin/space/detail')
  assert.deepEqual(requests[1].data, { spaceId: 7 })

  expectSuccess({ current: 1, size: 20, records: [] })
  await space.fetchAdminSpaceArchivePage({ current: 1, size: 20, restored: false, spaceId: null })
  assert.equal(pathOf(requests[2]), '/admin/space/archive/list')
  assert.deepEqual(requests[2].data, { current: 1, size: 20, restored: false })

  expectSuccess({ archiveId: 3 })
  await space.fetchAdminSpaceArchiveDetail(3)
  assert.equal(pathOf(requests[3]), '/admin/space/archive/detail')
  assert.deepEqual(requests[3].data, { archiveId: 3 })
})

test('operation-log：list / detail 路径与 payload；null / undefined 不发出', async () => {
  expectSuccess({ current: 1, size: 10, total: 0, records: [] })
  await log.fetchAdminOperationLogPage({
    current: 1,
    size: 10,
    module: 'SPACE',
    adminAmourId: undefined,
    keyword: null,
    success: false,
  })
  assert.equal(pathOf(requests[0]), '/admin/operation-log/list')
  assert.deepEqual(requests[0].data, {
    current: 1,
    size: 10,
    module: 'SPACE',
    success: false,
  })

  expectSuccess({ id: 88, module: 'SPACE' })
  const detail = await log.fetchAdminOperationLogDetail({ id: 88 })
  assert.deepEqual(detail, { id: 88, module: 'SPACE' })
  assert.equal(pathOf(requests[1]), '/admin/operation-log/detail')
  assert.deepEqual(requests[1].data, { id: 88 })
})

test('所有管理员接口均为 POST，路径以 /admin/ 开头且没有 /api/admin 前缀', async () => {
  expectSuccess({})
  await dashboard.fetchAdminDashboardSummary()
  await dashboard.fetchAdminDashboardActivity({})
  await review.fetchAdminSpaceReviewPage({})
  await review.fetchAdminSpaceReviewDetail(1)
  await review.approveAdminSpaceReview(1)
  await review.rejectAdminSpaceReview(1, 'x')
  await review.approveAdminSpaceReviewItem(1, { itemType: 'story', itemId: 2 })
  await review.rejectAdminSpaceReviewItem(1, { itemType: 'story', itemId: 2 }, 'x')
  await space.fetchAdminSpacePage({})
  await space.fetchAdminSpaceDetail(1)
  await space.fetchAdminSpaceArchivePage({})
  await space.fetchAdminSpaceArchiveDetail(1)
  await log.fetchAdminOperationLogPage({})
  await log.fetchAdminOperationLogDetail({ id: 1 })

  assert.equal(requests.length, 14)
  requests.forEach((options) => {
    assert.equal(options.method, 'POST')
    const path = pathOf(options)
    assert.ok(path.startsWith('/admin/'), `${path} 应以 /admin/ 开头`)
    assert.equal(path.includes('/api/admin'), false)
  })
  assert.deepEqual(requests.map(pathOf), [
    '/admin/dashboard/summary',
    '/admin/dashboard/activity',
    '/admin/space-review/list',
    '/admin/space-review/detail',
    '/admin/space-review/approve',
    '/admin/space-review/reject',
    '/admin/space-review/item/approve',
    '/admin/space-review/item/reject',
    '/admin/space/list',
    '/admin/space/detail',
    '/admin/space/archive/list',
    '/admin/space/archive/detail',
    '/admin/operation-log/list',
    '/admin/operation-log/detail',
  ])
})

test('API 源码：只从 utils/request 借用 post，不读 token、不自行处理 401/跳转', () => {
  const files = [
    'admin-dashboard.ts',
    'admin-space-review.ts',
    'admin-space.ts',
    'admin-operation-log.ts',
  ]
  files.forEach((file) => {
    const source = readFileSync(new URL(`../miniprogram/api/${file}`, import.meta.url), 'utf8')
    assert.match(source, /import \{ post \} from '\.\.\/utils\/request'/)
    // 去掉块注释与行注释后再检查代码本身。
    const code = source.replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '')
    assert.equal(/getStorageSync|amour_token|Authorization/.test(code), false, `${file} 不应读取 token`)
    assert.equal(/reLaunch|showToast|redirectTo|clearAuth|statusCode === 401/.test(code), false, `${file} 不应自行处理 401/跳转`)
    const stringPaths = [...code.matchAll(/['"`](\/[^'"`]+)['"`]/g)].map(match => match[1])
    stringPaths.forEach((path) => {
      assert.equal(path.startsWith('/api/'), false, `${file} 出现了带 /api 前缀的路径：${path}`)
    })
  })
})

// ============================ 解包与错误语义 ============================

test('成功时返回 Response.data 业务数据本身，不是整个响应体', async () => {
  expectSuccess({ totalUserCount: 42 })
  const result = await dashboard.fetchAdminDashboardSummary()
  assert.deepEqual(result, { totalUserCount: 42 })
  assert.equal(result.success, undefined)
})

test('业务失败保留 ApiError：message / statusCode / errorCode', async () => {
  responseHandler = options => options.success({
    statusCode: 200,
    data: { success: false, message: '审核提交不存在', errorCode: '40400' },
  })
  await assert.rejects(
    () => review.fetchAdminSpaceReviewDetail(999),
    error => {
      assert.ok(error instanceof ApiError)
      assert.equal(error.message, '审核提交不存在')
      assert.equal(error.statusCode, 200)
      assert.equal(error.errorCode, '40400')
      return true
    },
  )
})

test('403 保留 ApiError 语义，不吞掉、不转成 success', async () => {
  responseHandler = options => options.success({
    statusCode: 403,
    data: { success: false, message: '无权限访问', errorCode: '40300' },
  })
  await assert.rejects(
    () => log.fetchAdminOperationLogPage({ current: 1 }),
    error => {
      assert.ok(error instanceof ApiError)
      assert.equal(error.statusCode, 403)
      assert.equal(error.message, '无权限访问')
      return true
    },
  )
})

test('401 由请求层统一处理：抛出 ApiError 并清理登录态，本层不重复跳转', async () => {
  storage.set('amour_platform_admin', true)
  responseHandler = options => options.success({
    statusCode: 401,
    data: { success: false, message: '无访问权限，请先登录！', errorCode: '20002' },
  })
  await assert.rejects(
    () => space.fetchAdminSpaceDetail(1),
    error => {
      assert.ok(error instanceof ApiError)
      assert.equal(error.statusCode, 401)
      assert.equal(error.errorCode, '20002')
      return true
    },
  )
  // 请求层清理登录态（清理后 platformAdmin 缓存也被移除）。
  assert.equal(storage.has('amour_token'), false)
  assert.equal(storage.has('amour_platform_admin'), false)
  assert.equal(requests.length, 1, '本层不应重试或重复发起请求')
})

test('请求带 Authorization（请求层统一注入），本层不重复拼接', async () => {
  expectSuccess({})
  await dashboard.fetchAdminDashboardSummary()
  const header = requests[0].header || {}
  const authHeader = header.Authorization || header.authorization
  assert.equal(authHeader, 'Bearer token-a')
})
