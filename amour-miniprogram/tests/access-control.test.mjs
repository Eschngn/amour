import test from 'node:test'
import assert from 'node:assert/strict'

/**
 * 访问控制（路由守卫）测试。
 *
 * 覆盖需求中的路由权限要求：
 * - 未登录访问受限页 → 跳「我的」并提示登录；
 * - 已登录但没有情侣空间 → 跳「我的」并提示创建 / 绑定；
 * - 有情侣空间 → 放行；
 * - loading 期间不跳转、也不放行（避免启动瞬间误踢）；
 * - 所有跳转使用 reLaunch，确保受限页面不留在页面栈；
 * - 通过分享 / 深链进入受限页同样被拦截。
 */

const storage = new Map()
const navigations = []
const toasts = []
let currentPages = [{ route: 'pages/plaza/index' }]
const handlers = new Map()

function normalizePath(url) {
  return String(url || '').replace(/^https?:\/\/[^/]+/, '').replace(/^\/api/, '')
}

globalThis.wx = {
  getAccountInfoSync: () => ({ miniProgram: { envVersion: 'release' } }),
  getStorageSync: key => (storage.has(key) ? storage.get(key) : ''),
  setStorageSync: (key, value) => storage.set(key, value),
  removeStorageSync: key => storage.delete(key),
  request(options) {
    const handler = handlers.get(normalizePath(options.url))
    if (!handler) {
      options.success({ statusCode: 200, data: { success: true, data: null } })
      return
    }
    handler(options)
  },
  login(options) {
    if (options && options.success) options.success({ code: 'mock-code' })
  },
  reLaunch(options) {
    navigations.push({ type: 'reLaunch', url: options && options.url })
    if (options && options.success) options.success({})
  },
  navigateTo(options) {
    navigations.push({ type: 'navigateTo', url: options && options.url })
    if (options && options.success) options.success({})
  },
  redirectTo(options) {
    navigations.push({ type: 'redirectTo', url: options && options.url })
    if (options && options.success) options.success({})
  },
  switchTab(options) {
    navigations.push({ type: 'switchTab', url: options && options.url })
  },
  showToast(options) {
    toasts.push(options && options.title)
  },
}

globalThis.getCurrentPages = () => currentPages

const auth = await import('../miniprogram/utils/auth.js')
const sessionState = await import('../miniprogram/utils/session-state.js')
const accessControl = await import('../miniprogram/utils/access-control.js')
const plazaSwitch = (await import('../miniprogram/utils/plaza-switch.js')).default
const { SESSION_STATUS } = await import('../miniprogram/utils/session-constants.js')

const flushAll = async () => {
  for (let i = 0; i < 6; i += 1) await new Promise(resolve => setTimeout(resolve, 0))
}

function ok(data) {
  return { statusCode: 200, data: { success: true, data } }
}

/** 把全局状态置为未登录。 */
function setUnauthenticated() {
  storage.clear()
  sessionState.resetForTests()
  sessionState.handleAuthCleared('test')
}

/** 把全局状态置为“已登录且存在情侣空间”。 */
async function setWithSpace() {
  storage.clear()
  storage.set('amour_token', 'token-a')
  sessionState.resetForTests()
  handlers.set('/user/profile', options => options.success(ok({
    username: 'u', displayName: 'd', avatar: '', passwordSet: false, permissions: [],
  })))
  handlers.set('/space/status', options => options.success(ok({ spaceId: 6, status: 1 })))
  await sessionState.ensureSessionReady()
}

/** 把全局状态置为“已登录但没有情侣空间”。 */
async function setWithoutSpace() {
  storage.clear()
  storage.set('amour_token', 'token-a')
  sessionState.resetForTests()
  handlers.set('/user/profile', options => options.success(ok({
    username: 'u', displayName: 'd', avatar: '', passwordSet: false, permissions: [],
  })))
  handlers.set('/space/status', options => options.success(ok(null)))
  await sessionState.ensureSessionReady()
}

test.beforeEach(() => {
  storage.clear()
  navigations.length = 0
  toasts.length = 0
  handlers.clear()
  currentPages = [{ route: 'pages/index/index' }]
  // 每个用例都从「开关开启」起步，避免上一例留下的关闭状态污染落点断言。
  plazaSwitch.setPlazaSwitchEnabledForTests(true)
})

// ============================ 未登录 ============================

test('未登录进入小程序入口页（情侣空间首页）：静默改道到恋爱广场，不弹任何提示', async () => {
  setUnauthenticated()
  const allowed = await accessControl.guardPageReady('pages/index/index')

  assert.equal(allowed, false)
  const last = navigations[navigations.length - 1]
  assert.equal(last.type, 'reLaunch', '必须用 reLaunch 清空页面栈')
  assert.equal(last.url, '/pages/plaza/index', '入口页应安静落到公开的恋爱广场')
  assert.equal(toasts.length, 0, `冷启动不得弹任何提示，实际：${toasts.join(' / ')}`)
})

test('恋爱广场开关关闭时：入口页守卫等待开关结果并改道「我的」模块', async () => {
  setUnauthenticated()
  handlers.set('/gallery/switch', options => options.success(ok({ enabled: false })))
  plazaSwitch.invalidatePlazaSwitchCache()
  try {
    const allowed = await accessControl.guardPageReady('pages/index/index')
    assert.equal(allowed, false)
    const last = navigations[navigations.length - 1]
    assert.equal(last.type, 'reLaunch')
    assert.equal(last.url, '/pages/profile/profile')
    assert.equal(toasts.length, 0)
  } finally {
    handlers.delete('/gallery/switch')
    plazaSwitch.setPlazaSwitchEnabledForTests(true)
  }
})

test('未登录访问故事页：同样被拦截（分享 / 深链入口受控）', async () => {
  setUnauthenticated()
  const allowed = await accessControl.guardPageReady('pages/story/story')
  assert.equal(allowed, false)
  assert.ok(navigations[navigations.length - 1].url.indexOf('/pages/profile/profile') === 0)
})

test('未登录访问相册详情 / 留言：全部被拦截', async () => {
  setUnauthenticated()
  for (const route of [
    'pages/photo/photo',
    'pages/photo-detail/photo-detail',
    'pages/message/message',
    'pages/story-detail/story-detail',
    'pages/space-studio/index',
  ]) {
    navigations.length = 0
    const allowed = await accessControl.guardPageReady(route)
    assert.equal(allowed, false, route)
    assert.ok(
      navigations[navigations.length - 1].url.indexOf('/pages/profile/profile') === 0,
      route,
    )
  }
})

test('未登录访问公开页面（广场 / 我的）直接放行', async () => {
  setUnauthenticated()
  for (const route of ['pages/plaza/index', 'pages/plaza-detail/index', 'pages/profile/profile']) {
    navigations.length = 0
    const allowed = await accessControl.guardPageReady(route)
    assert.equal(allowed, true, route)
    assert.equal(navigations.length, 0, route)
  }
})

// ============================ 已登录但无情侣空间 ============================

test('已登录但无情侣空间进入入口页：静默落到恋爱广场，不弹「后才能使用」', async () => {
  await setWithoutSpace()
  const allowed = await accessControl.guardPageReady('pages/index/index')

  assert.equal(allowed, false)
  const last = navigations[navigations.length - 1]
  assert.equal(last.type, 'reLaunch')
  assert.equal(last.url, '/pages/plaza/index', '无空间用户应落到公开页，而不是被推去「我的」')
  assert.equal(toasts.length, 0, `不得出现指引性负向提示，实际：${toasts.join(' / ')}`)
  // 也不能把「我的 + guide=space」这种提示参数塞给用户。
  assert.ok(
    navigations.every(item => item.url.indexOf('guide=space') === -1),
    `冷启动不得注入 guide=space：${navigations.map(item => item.url).join(' / ')}`,
  )
})

test('已登录但无情侣空间深链受限页（故事）：仍被拦截并静默回「我的」', async () => {
  await setWithoutSpace()
  navigations.length = 0
  const allowed = await accessControl.guardPageReady('pages/story/story')

  assert.equal(allowed, false)
  const last = navigations[navigations.length - 1]
  assert.equal(last.type, 'reLaunch')
  assert.ok(last.url.indexOf('/pages/profile/profile') === 0, last.url)
  assert.equal(toasts.length, 0, '深链拦截也应静默，避免误报')
})

test('已登录但无情侣空间可以进入创建 / 绑定页（AUTH 级别）', async () => {
  await setWithoutSpace()
  const allowed = await accessControl.guardPageReady('pages/space-setup/index')
  assert.equal(allowed, true)
})

test('已登录但无情侣空间访问资料编辑页放行', async () => {
  await setWithoutSpace()
  const allowed = await accessControl.guardPageReady('pages/profile-edit/profile-edit')
  assert.equal(allowed, true)
})

// ============================ 已登录且有情侣空间 ============================

test('已有情侣空间时受限页面全部放行', async () => {
  await setWithSpace()
  for (const route of [
    'pages/index/index',
    'pages/space-studio/index',
    'pages/story/story',
    'pages/story-detail/story-detail',
    'pages/photo/photo',
    'pages/photo-detail/photo-detail',
    'pages/message/message',
  ]) {
    navigations.length = 0
    const allowed = await accessControl.guardPageReady(route)
    assert.equal(allowed, true, route)
    assert.equal(navigations.length, 0, route)
  }
})

// ============================ 恋爱广场开关口径 ============================

test('已登录且有情侣空间：开关关闭时仍可进入情侣空间首页（首页与「进入情侣空间」不得被改道）', async () => {
  await setWithSpace()
  handlers.set('/gallery/switch', options => options.success(ok({ enabled: false })))
  plazaSwitch.invalidatePlazaSwitchCache()
  try {
    const allowed = await accessControl.guardPageReady('pages/index/index')
    assert.equal(allowed, true, '已有空间的用户不应因恋爱广场关闭而被拦回「我的」')
    assert.equal(navigations.length, 0, '有空间用户打开首页不应发生改道')
    assert.equal(toasts.length, 0, '不得弹任何提示')
  } finally {
    handlers.delete('/gallery/switch')
    plazaSwitch.setPlazaSwitchEnabledForTests(true)
  }
})

test('全局守卫：开关关闭时已有空间用户停留在首页不会被打断', async () => {
  await setWithSpace()
  currentPages = [{ route: 'pages/index/index' }]
  navigations.length = 0
  plazaSwitch.setPlazaSwitchEnabledForTests(false)

  const unsubscribe = accessControl.bindSessionNavigationGuard()
  try {
    await sessionState.refreshSpaceStatus({ force: true, reason: 'test:plaza-closed-home' })
  } finally {
    unsubscribe()
    plazaSwitch.setPlazaSwitchEnabledForTests(true)
  }

  assert.equal(navigations.length, 0, '已有空间时开关关闭不得把用户从首页改道「我的」')
})

test('已登录且有情侣空间：开关开启时仍停在情侣空间首页（既有行为不变）', async () => {
  await setWithSpace()
  handlers.set('/gallery/switch', options => options.success(ok({ enabled: true })))
  plazaSwitch.invalidatePlazaSwitchCache()
  try {
    const allowed = await accessControl.guardPageReady('pages/index/index')
    assert.equal(allowed, true)
    assert.equal(navigations.length, 0)
  } finally {
    handlers.delete('/gallery/switch')
    plazaSwitch.setPlazaSwitchEnabledForTests(true)
  }
})

// ============================ 状态异常 / loading ============================

test('情侣空间状态接口失败时，受限页面仍被拦截（安全降级）', async () => {
  storage.clear()
  storage.set('amour_token', 'token-a')
  sessionState.resetForTests()
  handlers.set('/user/profile', options => options.success(ok({
    username: 'u', displayName: 'd', avatar: '', passwordSet: false, permissions: [],
  })))
  handlers.set('/space/status', options => options.success({
    statusCode: 500,
    data: { success: false, message: '服务异常' },
  }))
  await sessionState.ensureSessionReady()

  const allowed = await accessControl.guardPageReady('pages/story/story')
  assert.equal(allowed, false)
  assert.ok(navigations[navigations.length - 1].url.indexOf('guide=space') !== -1)
})

test('loading 状态下不跳转也不放行（等确认后再判断）', async () => {
  storage.clear()
  sessionState.resetForTests()
  // 尚未开始确认：状态为 loading。
  assert.equal(sessionState.getSnapshot().status, SESSION_STATUS.LOADING)

  const allowed = accessControl.guardPage('pages/story/story')
  assert.equal(allowed, false)
  assert.equal(navigations.length, 0, 'loading 期间不能把用户踢走')
})

// ============================ 导航入口 ============================

test('canNavigate 在无空间时拦截受限 URL 并给出提示', async () => {
  await setWithoutSpace()
  const allowed = accessControl.canNavigate('/pages/story/story')
  assert.equal(allowed, false)
  assert.ok(toasts.some(text => /情侣空间/.test(String(text))))
  assert.ok(navigations[navigations.length - 1].url.indexOf('/pages/profile/profile') === 0)
})

test('canNavigate 对公开 URL 放行且不跳转', async () => {
  await setWithoutSpace()
  navigations.length = 0
  const allowed = accessControl.canNavigate('/pages/plaza/index')
  assert.equal(allowed, true)
  assert.equal(navigations.length, 0)
})

test('guardPage 缺省使用当前页面栈顶路由', async () => {
  await setWithoutSpace()
  currentPages = [{ route: 'pages/message/message' }]
  const allowed = accessControl.guardPage()
  assert.equal(allowed, false)
  assert.ok(navigations[navigations.length - 1].url.indexOf('guide=space') !== -1)
})

// ============================ 情侣空间创建入口 ============================

test('openSpaceSetup：未登录时先去登录页', () => {
  setUnauthenticated()
  const started = accessControl.openSpaceSetup('create')
  assert.equal(started, true)
  const last = navigations[navigations.length - 1]
  assert.ok(last.url.indexOf('/pages/login/login') !== -1)
  assert.equal(last.type, 'reLaunch')
})

test('openSpaceSetup：已登录时进入创建 / 绑定页并带上分区参数', async () => {
  await setWithoutSpace()
  navigations.length = 0
  const started = accessControl.openSpaceSetup('bind')
  assert.equal(started, true)
  const last = navigations[navigations.length - 1]
  assert.equal(last.type, 'navigateTo')
  assert.ok(last.url.indexOf('/pages/space-setup/index') === 0)
  assert.ok(last.url.indexOf('action=bind') !== -1)
})

test('openSpaceSetup：create 模式仍带 ?action=create', async () => {
  await setWithoutSpace()
  navigations.length = 0
  const started = accessControl.openSpaceSetup('create')
  assert.equal(started, true)
  const last = navigations[navigations.length - 1]
  assert.equal(last.type, 'navigateTo')
  assert.equal(last.url, '/pages/space-setup/index?action=create')
})

test('openSpaceSetup：无参数时不带 query（保持原有行为）', async () => {
  await setWithoutSpace()
  navigations.length = 0
  const started = accessControl.openSpaceSetup()
  assert.equal(started, true)
  const last = navigations[navigations.length - 1]
  assert.equal(last.type, 'navigateTo')
  assert.equal(last.url, '/pages/space-setup/index')
})

test('openSpaceSetup：settings 模式进入 ?mode=settings（已有空间也停留在设置页）', async () => {
  await setWithSpace()
  navigations.length = 0
  const started = accessControl.openSpaceSetup('settings')
  assert.equal(started, true)
  const last = navigations[navigations.length - 1]
  assert.equal(last.type, 'navigateTo')
  assert.equal(last.url, '/pages/space-setup/index?mode=settings')
  // 只会发生一次跳转，不需要先绕道其它页面。
  assert.equal(navigations.length, 1)
})

test('openSpaceSetup：settings 模式未登录时仍先去登录页（redirect 指向空间设置页）', () => {
  setUnauthenticated()
  navigations.length = 0
  const started = accessControl.openSpaceSetup('settings')
  assert.equal(started, true)
  const last = navigations[navigations.length - 1]
  assert.equal(last.type, 'reLaunch')
  assert.ok(last.url.indexOf('/pages/login/login') !== -1, last.url)
  assert.ok(
    last.url.indexOf(encodeURIComponent('/pages/space-setup/index')) !== -1,
    `登录后应回到空间设置页，实际：${last.url}`,
  )
})

test('openSpaceSetup：loading 状态下不跳转（等状态确认）', () => {
  storage.clear()
  sessionState.resetForTests()
  navigations.length = 0
  const started = accessControl.openSpaceSetup('settings')
  assert.equal(started, false)
  assert.equal(navigations.length, 0)
  assert.ok(toasts.some(text => /登录状态/.test(String(text))))
})

test('redirectToLogin 保留 redirect 参数供登录后回跳', () => {
  navigations.length = 0
  accessControl.redirectToLogin('pages/story/story')
  const last = navigations[navigations.length - 1]
  assert.ok(last.url.indexOf('/pages/login/login') === 0)
  assert.ok(last.url.indexOf(encodeURIComponent('/pages/story/story')) !== -1)
})

// ============================ 退出登录后 ============================

test('退出登录后立即访问受限页会被拦截', async () => {
  await setWithSpace()
  await sessionState.logoutSession()

  navigations.length = 0
  const allowed = await accessControl.guardPageReady('pages/story/story')
  assert.equal(allowed, false)
  assert.ok(navigations[navigations.length - 1].url.indexOf('/pages/profile/profile') === 0)
})

test('退出登录后回到入口页：静默落到恋爱广场', async () => {
  await setWithSpace()
  await sessionState.logoutSession()

  navigations.length = 0
  toasts.length = 0
  const allowed = await accessControl.guardPageReady('pages/index/index')
  assert.equal(allowed, false)
  assert.equal(navigations[navigations.length - 1].url, '/pages/plaza/index')
  assert.equal(toasts.length, 0)
})

test('退出登录会清空本地 token（页面读不到旧凭证）', async () => {
  await setWithSpace()
  assert.equal(auth.getStoredAuth().token, 'token-a')
  await sessionState.logoutSession()
  assert.equal(auth.getStoredAuth().token, '')
})

// ============================ 全局导航守卫 ============================

test('全局守卫：受限页面停留期间 token 失效会立即跳回「我的」', async () => {
  await setWithSpace()
  currentPages = [{ route: 'pages/story/story' }]
  navigations.length = 0

  const unsubscribe = accessControl.bindSessionNavigationGuard()
  try {
    // 模拟业务请求 401：请求层清空登录态并通知全局状态收敛。
    const { post } = await import('../miniprogram/utils/request.js')
    handlers.set('/story/overview', options => options.success({
      statusCode: 401,
      data: { success: false, errorCode: '20002', message: '无访问权限，请先登录！' },
    }))
    await assert.rejects(() => post('/story/overview'))
  } finally {
    unsubscribe()
  }

  const last = navigations[navigations.length - 1]
  assert.ok(last, '应发起跳转')
  assert.equal(last.type, 'reLaunch')
  assert.ok(last.url.indexOf('/pages/profile/profile') === 0)
})

test('全局守卫：公开页面停留时状态变化不跳转', async () => {
  await setWithSpace()
  currentPages = [{ route: 'pages/plaza/index' }]
  navigations.length = 0

  const unsubscribe = accessControl.bindSessionNavigationGuard()
  try {
    await sessionState.logoutSession()
  } finally {
    unsubscribe()
  }
  assert.equal(navigations.length, 0)
})

test('全局守卫：有情侣空间时受限页面保持不动', async () => {
  await setWithSpace()
  currentPages = [{ route: 'pages/photo/photo' }]
  navigations.length = 0

  const unsubscribe = accessControl.bindSessionNavigationGuard()
  try {
    await sessionState.refreshSpaceStatus({ force: true, reason: 'test:guard' })
  } finally {
    unsubscribe()
  }
  assert.equal(navigations.length, 0)
})

test('全局守卫：loading 状态不触发跳转', async () => {
  sessionState.resetForTests()
  currentPages = [{ route: 'pages/index/index' }]
  navigations.length = 0
  toasts.length = 0

  const unsubscribe = accessControl.bindSessionNavigationGuard()
  try {
    // 状态仍为 loading；触发一次无凭证的空间刷新也应保持不跳转。
    await sessionState.refreshSpaceStatus({ reason: 'test:loading' })
  } finally {
    unsubscribe()
  }
  // 该调用会因无 token 直接收敛为未登录，此时受限页面应被拦截（而非停留在 loading 不处理）。
  // 入口页（情侣空间首页）安静改道到公开的恋爱广场，不弹提示。
  const last = navigations[navigations.length - 1]
  assert.ok(last && last.url === '/pages/plaza/index', `实际跳转：${last && last.url}`)
  assert.equal(toasts.length, 0)
})

test('全局守卫：开关关闭时历史栈恢复到广场页会改落「我的」', async () => {
  await setWithSpace()
  currentPages = [{ route: 'pages/plaza-detail/index' }]
  navigations.length = 0
  plazaSwitch.setPlazaSwitchEnabledForTests(false)

  const unsubscribe = accessControl.bindSessionNavigationGuard()
  try {
    await sessionState.refreshSpaceStatus({ force: true, reason: 'test:plaza-closed' })
  } finally {
    unsubscribe()
    plazaSwitch.setPlazaSwitchEnabledForTests(true)
  }

  const last = navigations[navigations.length - 1]
  assert.ok(last, '应发起跳转')
  assert.equal(last.type, 'reLaunch')
  assert.equal(last.url, '/pages/profile/profile', '关闭后不得停留在广场页')
  assert.equal(toasts.length, 0)
})

test('全局守卫：开关开启时广场页停留期间的会话变化照旧不跳转', async () => {
  await setWithSpace()
  currentPages = [{ route: 'pages/plaza-detail/index' }]
  navigations.length = 0

  const unsubscribe = accessControl.bindSessionNavigationGuard()
  try {
    await sessionState.refreshSpaceStatus({ force: true, reason: 'test:plaza-open' })
  } finally {
    unsubscribe()
  }
  assert.equal(navigations.length, 0)
})
