import test from 'node:test'
import assert from 'node:assert/strict'

/**
 * 「我的」页管理控制台入口：真实挂载 profile 组件（Component 选项）的行为测试。
 *
 * 与 admin-access.test.mjs 的源码断言互补：这里用最小 wx 运行时桩加载真实的
 * profile.js、session-state、auth、request 与 access-control，验证：
 * - 只有「已确认登录 + platformAdmin === true」时 adminEntryVisible / platformAdmin 才为 true
 *   （管理员是否有情侣空间都可见；非管理员、标志缺失、字符串 'true'、ERROR、LOADING、未登录均隐藏）；
 * - 管理员点击四个入口分别 navigateTo 到 ADMIN_ENTRIES 对应路由；
 * - 非管理员（即使 UI 状态滞后被强制置为可见）点击入口也会被守卫拦下，不会 navigateTo 管理页；
 * - 真实会话流程：服务端 /user/profile 返回 platformAdmin=true/false 时入口显隐跟随，
 *   标志被撤销后入口隐藏。
 */

const storage = new Map()
const requests = []
const navigations = []
const toasts = []
let profileOptions = null
let pageStack = [{ route: 'pages/profile/profile', options: {} }]

function normalizePath(url) {
  return String(url || '').replace(/^https?:\/\/[^/]+/, '').replace(/^\/api/, '')
}

function ok(options, data) {
  options.success({ statusCode: 200, data: { success: true, data } })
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
      if (path === '/user/profile') {
        ok(options, {
          username: 'admin',
          displayName: '平台管理员',
          avatar: '',
          email: '',
          passwordSet: true,
          permissions: ['frontend:story:query'],
          platformAdmin: storage.get('amour_platform_admin') === true,
        })
        return
      }
      if (path === '/space/status') {
        ok(options, null)
        return
      }
      ok(options, null)
    },
    login(options) {
      if (options && options.success) options.success({ code: 'mock-wechat-code' })
    },
    reLaunch(options) {
      navigations.push({ type: 'reLaunch', url: options && options.url })
      pageStack = [{ route: String((options && options.url) || '').replace(/^\//, '').split('?')[0], options: {} }]
      if (options && options.success) options.success()
    },
    navigateTo(options) {
      navigations.push({ type: 'navigateTo', url: options && options.url })
      if (options && options.success) options.success()
    },
    redirectTo(options) {
      navigations.push({ type: 'redirectTo', url: options && options.url })
      if (options && options.success) options.success()
    },
    switchTab(options) {
      navigations.push({ type: 'switchTab', url: options && options.url })
    },
    showToast(options) {
      toasts.push(options && options.title)
      if (options && options.success) options.success()
    },
    getSystemInfo() {},
    getSystemInfoSync: () => ({ windowHeight: 800, windowWidth: 375, screenHeight: 800, statusBarHeight: 20 }),
    getMenuButtonBoundingClientRect: () => ({ left: 300 }),
  }
  globalThis.getCurrentPages = () => pageStack
  globalThis.getApp = () => ({ globalData: {} })
}

installWx()
globalThis.Component = (options) => { profileOptions = options }

await import('../miniprogram/pages/profile/profile.js')
const sessionState = await import('../miniprogram/utils/session-state.js')
const { SESSION_STATUS, PAGE_ACCESS } = await import('../miniprogram/utils/session-constants.js')
const { ADMIN_ENTRIES } = await import('../miniprogram/utils/admin-access.js')

assert.ok(profileOptions, 'profile.js 应通过 Component 注册页面')
assert.equal(profileOptions.methods.onOpenAdminEntry instanceof Function, true)

function createProfile() {
  const instance = Object.create(null)
  Object.keys(profileOptions).forEach((key) => {
    if (['data', 'methods', 'lifetimes', 'pageLifetimes', 'properties', 'observers'].includes(key)) return
    instance[key] = profileOptions[key]
  })
  instance.data = JSON.parse(JSON.stringify(profileOptions.data || {}))
  instance.setData = (patch, callback) => {
    Object.keys(patch || {}).forEach((key) => {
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
  Object.keys(profileOptions.methods || {}).forEach((name) => {
    instance[name] = profileOptions.methods[name].bind(instance)
  })
  return instance
}

function snapshotOf(status, platformAdmin, loggedIn = true) {
  const auth = loggedIn
    ? {
      token: 'token-a',
      username: 'u',
      displayName: '用户',
      avatar: '',
      email: '',
      passwordSet: false,
      // 前台模块权限对所有人都相同，不能当成管理员权限。
      permissions: ['frontend:story:query', 'frontend:photo:query', 'frontend:message:query', 'frontend:anniversary:query'],
      platformAdmin,
    }
    : null
  return {
    status,
    auth,
    space: null,
    spaceError: '',
    authError: '',
    confirmed: true,
    loggedOut: false,
    loggedIn,
    hasSpace: false,
    loading: status === SESSION_STATUS.LOADING,
    token: loggedIn ? 'token-a' : '',
  }
}

test.beforeEach(() => {
  storage.clear()
  requests.length = 0
  navigations.length = 0
  toasts.length = 0
  pageStack = [{ route: 'pages/profile/profile', options: {} }]
  sessionState.resetForTests()
  installWx()
})

test('profile 挂载：只有已确认登录且 platformAdmin === true 才展示管理控制台入口（与是否有情侣空间无关）', () => {
  const S = SESSION_STATUS
  const cases = [
    ['管理员 · 无情侣空间', snapshotOf(S.AUTHENTICATED_WITHOUT_SPACE, true), true],
    ['管理员 · 有情侣空间', snapshotOf(S.AUTHENTICATED_WITH_SPACE, true), true],
    ['普通用户 · 拥有全部前台模块权限', snapshotOf(S.AUTHENTICATED_WITHOUT_SPACE, false), false],
    ['旧缓存缺 platformAdmin 字段', snapshotOf(S.AUTHENTICATED_WITHOUT_SPACE, undefined), false],
    ['platformAdmin 为字符串 "true"（非严格布尔）', snapshotOf(S.AUTHENTICATED_WITHOUT_SPACE, 'true'), false],
    ['platformAdmin 为 1（非严格布尔）', snapshotOf(S.AUTHENTICATED_WITH_SPACE, 1), false],
    ['ERROR 状态即使 auth 仍带 true 也隐藏', snapshotOf(S.ERROR, true), false],
    ['LOADING 状态即使 auth 仍带 true 也隐藏', snapshotOf(S.LOADING, true), false],
    ['未登录（本地缓存残留 true）', snapshotOf(S.UNAUTHENTICATED, true, false), false],
  ]
  for (const [name, snapshot, expected] of cases) {
    storage.set('amour_platform_admin', snapshot.auth ? snapshot.auth.platformAdmin : true)
    const page = createProfile()
    page.applySession(snapshot)
    assert.equal(page.data.adminEntryVisible, expected, `${name} → adminEntryVisible`)
    assert.equal(page.data.platformAdmin, expected, `${name} → platformAdmin`)
    assert.equal(page.data.adminEntries.length, 4, `${name} → 入口清单固定四项`)
    assert.deepEqual(
      page.data.adminEntries.map(entry => entry.id),
      ['dashboard', 'space-review', 'space', 'operation-log'],
    )
  }
})

test('profile 挂载：管理员点击四个入口分别 navigateTo 到 ADMIN_ENTRIES 路由；非管理员 / 未知 id 点击被忽略', async () => {
  // 真实会话：服务端 /user/profile 返回 platformAdmin=true，/space/status 返回 null（无情侣空间）。
  storage.set('amour_token', 'token-a')
  storage.set('amour_platform_admin', true)
  const snapshot = await sessionState.ensureSessionReady()
  assert.equal(snapshot.status, SESSION_STATUS.AUTHENTICATED_WITHOUT_SPACE)

  const page = createProfile()
  page.applySession(snapshot)
  assert.equal(page.data.adminEntryVisible, true)

  for (const entry of ADMIN_ENTRIES) {
    navigations.length = 0
    page.onOpenAdminEntry({ currentTarget: { dataset: { id: entry.id } } })
    assert.equal(navigations.length, 1, `点击 ${entry.label} 应发起一次跳转`)
    assert.equal(navigations[0].type, 'navigateTo')
    assert.equal(navigations[0].url, entry.route)
  }
  // 四个路由都在 app.json 的 pages 里，并且访问级别是 ADMIN。
  const appJson = JSON.parse((await import('node:fs')).readFileSync(new URL('../miniprogram/app.json', import.meta.url), 'utf8'))
  const { resolvePageAccess } = await import('../miniprogram/utils/session-rules.js')
  for (const entry of ADMIN_ENTRIES) {
    assert.ok(appJson.pages.includes(entry.route.replace(/^\//, '')), `${entry.route} 应已注册`)
    assert.equal(resolvePageAccess(entry.route), PAGE_ACCESS.ADMIN, `${entry.route} 访问级别`)
  }

  // 未知 id：忽略。
  navigations.length = 0
  page.onOpenAdminEntry({ currentTarget: { dataset: { id: 'unknown-entry' } } })
  assert.equal(navigations.length, 0)

  // 非管理员真实会话：入口隐藏，点击被忽略。
  storage.set('amour_platform_admin', false)
  sessionState.resetForTests()
  const guestSnapshot = await sessionState.ensureSessionReady()
  assert.equal(guestSnapshot.auth.platformAdmin, false)
  const plain = createProfile()
  plain.applySession(guestSnapshot)
  assert.equal(plain.data.adminEntryVisible, false)
  navigations.length = 0
  plain.onOpenAdminEntry({ currentTarget: { dataset: { id: 'dashboard' } } })
  assert.equal(navigations.length, 0, '非管理员点击入口不发起任何跳转')
})

test('profile 挂载：即使入口因状态滞后被强制可见，非管理员点击仍被导航守卫拦回「我的」', async () => {
  storage.set('amour_token', 'token-a')
  storage.set('amour_platform_admin', false)
  const snapshot = await sessionState.ensureSessionReady()
  assert.equal(snapshot.status, SESSION_STATUS.AUTHENTICATED_WITHOUT_SPACE)

  const page = createProfile()
  page.applySession(snapshot)
  page.data.adminEntryVisible = true // 模拟 UI 状态滞后
  navigations.length = 0
  toasts.length = 0
  page.onOpenAdminEntry({ currentTarget: { dataset: { id: 'space-review' } } })
  assert.equal(navigations.filter(item => item.type === 'navigateTo').length, 0, '不得进入管理员页面')
  assert.equal(navigations.length, 1)
  assert.equal(navigations[0].type, 'reLaunch')
  assert.equal(navigations[0].url, '/pages/profile/profile?guide=admin')
  assert.ok(toasts.includes('该页面仅平台管理员可访问'))
})

test('profile 挂载：真实会话下撤销管理员标志后入口隐藏', async () => {
  storage.set('amour_token', 'token-a')
  storage.set('amour_platform_admin', true)
  let snapshot = await sessionState.ensureSessionReady()
  const page = createProfile()
  page.applySession(snapshot)
  assert.equal(page.data.adminEntryVisible, true)

  // 服务端撤销管理员标志：/user/profile 的桩按缓存值返回 false。
  storage.set('amour_platform_admin', false)
  snapshot = await sessionState.refreshSession({ forceValidation: true })
  assert.equal(snapshot.auth.platformAdmin, false)
  page.applySession(snapshot)
  assert.equal(page.data.adminEntryVisible, false)
  assert.equal(page.data.platformAdmin, false)
  navigations.length = 0
  page.onOpenAdminEntry({ currentTarget: { dataset: { id: 'dashboard' } } })
  assert.equal(navigations.length, 0, '撤销后点击入口被忽略')
})

test('profile 挂载：applyAuth 不改变入口显隐（唯一判断在 applySession）', () => {
  const page = createProfile()
  page.applySession(snapshotOf(SESSION_STATUS.AUTHENTICATED_WITHOUT_SPACE, true))
  assert.equal(page.data.adminEntryVisible, true)
  page.applyAuth({ username: 'admin', displayName: '新昵称', avatar: '', passwordSet: true })
  assert.equal(page.data.displayName, '新昵称')
  assert.equal(page.data.adminEntryVisible, true)
})
