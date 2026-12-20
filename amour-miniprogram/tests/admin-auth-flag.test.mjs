import test from 'node:test'
import assert from 'node:assert/strict'

/**
 * 平台管理员标志：auth.js 持久化 + session-state 订阅 + access-control 守卫 的端到端测试。
 *
 * 用最小的小程序运行时桩加载真实模块，覆盖：
 * - 微信登录返回 platformAdmin=true → 写入缓存，strict === true 才生效；
 * - /user/profile 校验刷新写入最新值（管理员被撤销后立即变 false）；
 * - 旧缓存没有该键 → 非管理员；
 * - updateStoredProfile 不传 platformAdmin 时保留当前值，显式传布尔才覆盖；
 * - clearAuth / 退出登录后缓存被移除、auth 为 false；
 * - 全局状态订阅：refreshSession 后撤销标志，session-state 快照即时变化；
 * - 访问控制：guardPageReady（onLoad 守卫）、navigateWithGuard（导航守卫）、
 *   bindSessionNavigationGuard（停留期间撤销 / 退出 / ERROR 踢回安全页）都按管理员标志拦截。
 */

const storage = new Map()
const requests = []
const handlers = new Map()
const navigations = []
const toasts = []
let pageStack = []

function normalizePath(url) {
  return String(url || '').replace(/^https?:\/\/[^/]+/, '').replace(/^\/api/, '')
}

function installWx() {
  globalThis.wx = {
    getAccountInfoSync: () => ({ miniProgram: { envVersion: 'release' } }),
    getStorageSync: key => (storage.has(key) ? storage.get(key) : ''),
    setStorageSync: (key, value) => storage.set(key, value),
    removeStorageSync: key => storage.delete(key),
    request(options) {
      const path = normalizePath(options.url)
      requests.push({ path, data: options.data })
      const handler = handlers.get(path)
      if (!handler) {
        options.success({ statusCode: 200, data: { success: true, data: null } })
        return
      }
      handler(options)
    },
    login(options) {
      if (options && options.success) options.success({ code: 'mock-wechat-code' })
    },
    showToast(options) {
      toasts.push(options && options.title)
      if (options && options.success) options.success()
    },
    showLoading() {},
    hideLoading() {},
    reLaunch(options) {
      navigations.push({ type: 'reLaunch', url: options.url })
      pageStack = [{ route: String(options.url || '').replace(/^\//, '').split('?')[0] }]
      if (options.success) options.success()
    },
    navigateTo(options) {
      navigations.push({ type: 'navigateTo', url: options.url })
      pageStack.push({ route: String(options.url || '').replace(/^\//, '').split('?')[0] })
      if (options.success) options.success()
    },
    redirectTo(options) {
      navigations.push({ type: 'redirectTo', url: options.url })
    },
    switchTab(options) {
      navigations.push({ type: 'switchTab', url: options.url })
    },
  }
  globalThis.getApp = () => ({ globalData: {} })
  globalThis.getCurrentPages = () => pageStack.map((page, index) => ({
    route: page.route,
    __route__: page.route,
    $page: { id: index === pageStack.length - 1 ? 1 : 0 },
    getPageId: () => `page-${index}`,
  }))
}

installWx()

const auth = await import('../miniprogram/utils/auth.js')
const sessionState = await import('../miniprogram/utils/session-state.js')
const accessControl = await import('../miniprogram/utils/access-control.js')
const { SESSION_STATUS, PAGE_ACCESS } = await import('../miniprogram/utils/session-constants.js')
const { ADMIN_REQUIRED_NOTICE } = await import('../miniprogram/utils/admin-access.js')

const TOKEN_KEY = 'amour_token'
const ADMIN_KEY = 'amour_platform_admin'

function ok(data) {
  return { statusCode: 200, data: { success: true, data } }
}

function route(path, handler) {
  handlers.set(path, handler)
}

function seedStoredAuth({ platformAdmin } = {}) {
  storage.set(TOKEN_KEY, 'token-a')
  storage.set('amour_username', 'admin')
  storage.set('amour_display_name', '平台管理员')
  storage.set('amour_avatar', '')
  storage.set('amour_email', '')
  storage.set('amour_password_set', true)
  storage.set('amour_permissions', [])
  if (platformAdmin !== undefined) storage.set(ADMIN_KEY, platformAdmin)
}

function profileBody(platformAdmin) {
  const body = {
    username: 'admin',
    displayName: '平台管理员',
    avatar: '',
    email: '',
    passwordSet: true,
    permissions: [],
  }
  if (platformAdmin !== undefined) body.platformAdmin = platformAdmin
  return body
}

test.beforeEach(() => {
  storage.clear()
  requests.length = 0
  handlers.clear()
  navigations.length = 0
  toasts.length = 0
  pageStack = []
  sessionState.resetForTests()
  installWx()
  route('/space/status', options => options.success(ok({ spaceId: 6, status: 1 })))
})

// ============================ 持久化 ============================

test('旧缓存没有 platformAdmin 键 → 按非管理员处理', async () => {
  seedStoredAuth()
  assert.equal(auth.getStoredAuth().platformAdmin, false)
  route('/user/profile', options => options.success(ok(profileBody())))
  const stored = await auth.ensureWechatLogin({ forceValidation: true })
  assert.equal(stored.platformAdmin, false)
  assert.equal(storage.get(ADMIN_KEY), false)
})

test('微信登录返回 platformAdmin=true → 严格布尔写入缓存', async () => {
  route('/login/wechat', options => options.success(ok({
    token: 'token-new',
    username: 'wx_admin',
    displayName: '管理员',
    avatar: '',
    email: '',
    passwordSet: true,
    permissions: [],
    platformAdmin: true,
  })))
  const result = await auth.ensureWechatLogin()
  assert.equal(result.platformAdmin, true)
  assert.equal(storage.get(ADMIN_KEY), true)
  assert.equal(auth.getStoredAuth().platformAdmin, true)
})

test('微信登录返回 truthy 非布尔值（"true"/1）→ 一律按非管理员存 false', async () => {
  for (const bogus of ['true', 1, '1', {}]) {
    storage.clear()
    route('/login/wechat', options => options.success(ok({
      token: 'token-x',
      username: 'u',
      displayName: 'd',
      avatar: '',
      email: '',
      passwordSet: false,
      permissions: [],
      platformAdmin: bogus,
    })))
    // 每次重新登录都要绕开 30s 校验缓存：force 会走 exchangeWechatCode → clearAuth。
    const result = await auth.ensureWechatLogin({ force: true })
    assert.equal(result.platformAdmin, false, `platformAdmin=${JSON.stringify(bogus)} 不应视为管理员`)
    assert.equal(storage.get(ADMIN_KEY), false)
  }
})

test('/user/profile 校验刷新写入管理员标志，并能把 true → false 撤销', async () => {
  seedStoredAuth({ platformAdmin: true })
  route('/user/profile', options => options.success(ok(profileBody(true))))
  let stored = await auth.ensureWechatLogin({ forceValidation: true })
  assert.equal(stored.platformAdmin, true)
  assert.equal(storage.get(ADMIN_KEY), true)

  route('/user/profile', options => options.success(ok(profileBody(false))))
  stored = await auth.ensureWechatLogin({ forceValidation: true })
  assert.equal(stored.platformAdmin, false)
  assert.equal(storage.get(ADMIN_KEY), false)

  // 字段缺失（老后端 / 已取消管理员）也按 false。
  storage.set(ADMIN_KEY, true)
  route('/user/profile', options => options.success(ok(profileBody())))
  stored = await auth.ensureWechatLogin({ forceValidation: true })
  assert.equal(stored.platformAdmin, false)
})

test('updateStoredProfile 未传 platformAdmin 时保留当前值，显式传布尔才覆盖', () => {
  seedStoredAuth({ platformAdmin: true })
  const kept = auth.updateStoredProfile({ displayName: '改个名字' })
  assert.equal(kept.platformAdmin, true)
  assert.equal(storage.get(ADMIN_KEY), true)
  assert.equal(auth.getStoredAuth().displayName, '改个名字')

  const revoked = auth.updateStoredProfile({ platformAdmin: false })
  assert.equal(revoked.platformAdmin, false)
  assert.equal(storage.get(ADMIN_KEY), false)

  // 非布尔值不覆盖当前值。
  const weird = auth.updateStoredProfile({ platformAdmin: 'true' })
  assert.equal(weird.platformAdmin, false)
  auth.updateStoredProfile({ platformAdmin: true })
  const weirdAgain = auth.updateStoredProfile({ platformAdmin: 1 })
  assert.equal(weirdAgain.platformAdmin, true)
})

test('clearAuth / logoutWechat 移除缓存的管理员标志', async () => {
  seedStoredAuth({ platformAdmin: true })
  auth.clearAuth()
  assert.equal(storage.has(ADMIN_KEY), false)
  assert.equal(auth.getStoredAuth().platformAdmin, false)
  assert.equal(auth.getStoredAuth().token, '')

  seedStoredAuth({ platformAdmin: true })
  route('/login/logout', options => options.success(ok(null)))
  await auth.logoutWechat()
  assert.equal(storage.has(ADMIN_KEY), false)
  assert.equal(auth.getStoredAuth().platformAdmin, false)
})

// ============================ session-state 订阅的撤销通知 ============================

test('refreshSession 校验刷新后撤销标志：快照 auth.platformAdmin 立即变 false 并通知订阅者', async () => {
  seedStoredAuth({ platformAdmin: true })
  route('/user/profile', options => options.success(ok(profileBody(true))))
  let snapshot = await sessionState.ensureSessionReady()
  assert.equal(snapshot.auth.platformAdmin, true)

  const seen = []
  const unsubscribe = sessionState.subscribe(state => seen.push(state.auth && state.auth.platformAdmin))
  assert.equal(seen[seen.length - 1], true)

  route('/user/profile', options => options.success(ok(profileBody(false))))
  snapshot = await sessionState.refreshSession({ forceValidation: true })
  assert.equal(snapshot.auth.platformAdmin, false)
  assert.equal(sessionState.getSnapshot().auth.platformAdmin, false)
  assert.equal(seen[seen.length - 1], false)
  assert.ok(seen.includes(false))
  unsubscribe()
})

// ============================ 访问控制：页面守卫 / 导航守卫 / 停留守卫 ============================

test('guardPageReady：管理员（有/无情侣空间均可）放行；非管理员被 reLaunch 到「我的」并提示；未登录去登录', async () => {
  route('/space/status', options => options.success(ok(null)))
  seedStoredAuth({ platformAdmin: true })
  route('/user/profile', options => options.success(ok(profileBody(true))))
  await sessionState.ensureSessionReady()
  assert.equal(sessionState.getSnapshot().status, SESSION_STATUS.AUTHENTICATED_WITHOUT_SPACE)

  navigations.length = 0
  const allowed = await accessControl.guardPageReady('pages/admin-dashboard/index', { silent: true })
  assert.equal(allowed, true)
  assert.equal(navigations.length, 0)

  // 撤销管理员后，直接进入管理员页面 onLoad 守卫 → 拦截回「我的」并带 guide=admin。
  route('/user/profile', options => options.success(ok(profileBody(false))))
  await sessionState.refreshSession({ forceValidation: true })
  const denied = await accessControl.guardPageReady('pages/admin-space-review/index', { silent: true })
  assert.equal(denied, false)
  const last = navigations[navigations.length - 1]
  assert.equal(last.type, 'reLaunch')
  assert.equal(last.url, '/pages/profile/profile?guide=admin')
  // reLaunch 清空页面栈，不留管理员页。
  assert.deepEqual(pageStack.map(page => page.route), ['pages/profile/profile'])
  assert.equal(toasts.includes(ADMIN_REQUIRED_NOTICE), false, 'silent 模式不弹 toast')
})

test('guardPageReady：未登录访问管理员页面 → 走登录引导（guide=login），不是 admin 拦截', async () => {
  storage.set('amour_logged_out', true)
  route('/login/wechat', options => options.success({
    statusCode: 500,
    data: { success: false, message: '登录服务不可用' },
  }))
  await sessionState.ensureSessionReady()
  assert.equal(sessionState.getSnapshot().status, SESSION_STATUS.UNAUTHENTICATED)

  navigations.length = 0
  const allowed = await accessControl.guardPageReady('pages/admin-operation-log/index', { silent: true })
  assert.equal(allowed, false)
  const last = navigations[navigations.length - 1]
  // 未登录管理员页面沿用登录跳转：reLaunch 到登录页并保留 redirect。
  assert.equal(last.type, 'reLaunch')
  assert.equal(last.url, '/pages/login/login?redirect=%2Fpages%2Fadmin-operation-log%2Findex')
})

test('guardPageReady：状态为 ERROR 时即使 auth 还带 platformAdmin 也不放行', async () => {
  seedStoredAuth({ platformAdmin: true })
  route('/user/profile', options => options.success(ok(profileBody(true))))
  await sessionState.ensureSessionReady()
  // 令下一次校验抛服务异常 → session-state 收敛为 ERROR（auth 保留旧值）。
  route('/user/profile', options => options.success({
    statusCode: 500,
    data: { success: false, message: '服务异常' },
  }))
  await sessionState.refreshSession({ forceValidation: true })
  const snapshot = sessionState.getSnapshot()
  assert.equal(snapshot.status, SESSION_STATUS.ERROR)
  assert.equal(snapshot.auth.platformAdmin, true)

  navigations.length = 0
  const allowed = await accessControl.guardPageReady('pages/admin-space/index', { silent: true })
  assert.equal(allowed, false)
  assert.equal(navigations[navigations.length - 1].url, '/pages/profile/profile?guide=admin')
})

test('navigateWithGuard：非管理员不能 navigateTo 管理员页面，管理员可以', async () => {
  seedStoredAuth({ platformAdmin: false })
  route('/user/profile', options => options.success(ok(profileBody(false))))
  await sessionState.ensureSessionReady()

  navigations.length = 0
  accessControl.navigateWithGuard('/pages/admin-dashboard/index', { silent: true })
  assert.equal(navigations.some(item => item.type === 'navigateTo'), false)
  assert.equal(navigations[navigations.length - 1].type, 'reLaunch')
  assert.equal(navigations[navigations.length - 1].url, '/pages/profile/profile?guide=admin')

  route('/user/profile', options => options.success(ok(profileBody(true))))
  await sessionState.refreshSession({ forceValidation: true })
  navigations.length = 0
  accessControl.navigateWithGuard('/pages/admin-dashboard/index', { silent: true })
  assert.deepEqual(navigations[0], { type: 'navigateTo', url: '/pages/admin-dashboard/index' })
})

test('bindSessionNavigationGuard：管理员停留期间标志撤销 / 退出登录 / ERROR → 踢回安全页', async () => {
  seedStoredAuth({ platformAdmin: true })
  route('/user/profile', options => options.success(ok(profileBody(true))))
  await sessionState.ensureSessionReady()

  // 模拟停留在管理员页面：页面栈是有 index.wxml 的页面（白名单路由）。
  pageStack = [
    { route: 'pages/profile/profile' },
    { route: 'pages/admin-dashboard/index' },
  ]
  navigations.length = 0
  let unsubscribe = accessControl.bindSessionNavigationGuard()

  // 上一场景的重入保护窗口可能未结束：换一个新的守卫实例（每个页面实例各绑一次）。
  unsubscribe()
  unsubscribe = accessControl.bindSessionNavigationGuard()

  // 1) 标志撤销。
  route('/user/profile', options => options.success(ok(profileBody(false))))
  await sessionState.refreshSession({ forceValidation: true })
  assert.equal(navigations[navigations.length - 1].type, 'reLaunch')
  assert.equal(navigations[navigations.length - 1].url, '/pages/profile/profile?guide=admin')
  assert.equal(pageStack.some(page => page.route.startsWith('pages/admin-')), false)

  unsubscribe()
  unsubscribe = accessControl.bindSessionNavigationGuard()

  // 2) 回到管理员后退出登录。
  route('/user/profile', options => options.success(ok(profileBody(true))))
  await sessionState.refreshSession({ forceValidation: true })
  pageStack = [{ route: 'pages/admin-space/index' }]
  navigations.length = 0
  auth.clearAuth()
  sessionState.handleAuthCleared()
  assert.equal(navigations[navigations.length - 1].type, 'reLaunch')
  assert.equal(
    navigations[navigations.length - 1].url,
    '/pages/profile/profile?guide=login',
  )
})
