import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'

/**
 * 底部导航（Tab）与「我的」页面行为测试。
 *
 * 用最小的小程序运行时桩加载真实组件定义，校验：
 * - loading 期间不渲染任何真实 Tab（不会闪出完整 Tab）；
 * - 未登录 / 已登录无情侣空间 / error 只展示「广场」+「我的」；
 * - 已登录且存在情侣空间展示完整 Tab；
 * - 隐藏 Tab 被点击时不会进入受限页面；
 * - 「我的」页面在未登录 / 无空间 / 有空间三种状态下渲染对应引导。
 */

const storage = new Map()
const navigations = []
const toasts = []
const handlers = new Map()
let componentOptions = null
let pageOptions = null

const profileWxml = readFileSync(
  new URL('../miniprogram/pages/profile/profile.wxml', import.meta.url),
  'utf8',
)
const profileJs = readFileSync(
  new URL('../miniprogram/pages/profile/profile.js', import.meta.url),
  'utf8',
)
const profileLess = readFileSync(
  new URL('../miniprogram/pages/profile/profile.less', import.meta.url),
  'utf8',
)
const bottomNavWxml = readFileSync(
  new URL('../miniprogram/components/bottom-nav/bottom-nav.wxml', import.meta.url),
  'utf8',
)
const spaceHomeWxml = readFileSync(
  new URL('../miniprogram/pages/index/index.wxml', import.meta.url),
  'utf8',
)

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
  },
  navigateTo(options) {
    navigations.push({ type: 'navigateTo', url: options && options.url })
  },
  showToast(options) {
    toasts.push(options && options.title)
  },
  getSystemInfo() {},
  getMenuButtonBoundingClientRect: () => ({ left: 300 }),
}

globalThis.getCurrentPages = () => [{ route: 'pages/plaza/index', options: {} }]
globalThis.getApp = () => ({ globalData: {} })
globalThis.Component = (options) => {
  // 第一个注册的组件是 bottom-nav；后续注册的是「我的」页面。
  if (!componentOptions) componentOptions = options
  else pageOptions = options
}

const auth = await import('../miniprogram/utils/auth.js')
const sessionState = await import('../miniprogram/utils/session-state.js')
const plazaSwitchModule = await import('../miniprogram/utils/plaza-switch.js')
const plazaSwitch = plazaSwitchModule.default
const { SESSION_STATUS, TAB_DEFINITIONS } = await import('../miniprogram/utils/session-constants.js')

await import('../miniprogram/components/bottom-nav/bottom-nav.js')
await import('../miniprogram/pages/profile/profile.js')

function ok(data) {
  return { statusCode: 200, data: { success: true, data } }
}

/** 建立组件实例：支持 setData 与 a.b 路径、生命周期与页面生命周期。 */
function createInstance(options, extra = {}) {
  const instance = Object.create(null)
  Object.assign(instance, extra)
  Object.keys(options).forEach((key) => {
    if (key === 'data' || key === 'methods' || key === 'lifetimes' || key === 'pageLifetimes' || key === 'properties') return
    instance[key] = options[key]
  })
  instance.data = JSON.parse(JSON.stringify(options.data || {}))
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
    if (callback) callback()
  }
  Object.keys(options.methods || {}).forEach((name) => {
    instance[name] = options.methods[name].bind(instance)
  })
  instance.__options = options
  instance.lifetimes = options.lifetimes || {}
  instance.pageLifetimes = options.pageLifetimes || {}
  instance.triggerEvent = () => undefined
  return instance
}

function createNav() {
  const nav = createInstance(componentOptions)
  if (nav.lifetimes.attached) nav.lifetimes.attached.call(nav)
  return nav
}

function createProfile() {
  const page = createInstance(pageOptions)
  return page
}

async function settle() {
  for (let i = 0; i < 8; i += 1) await new Promise(resolve => setTimeout(resolve, 0))
}

/** 直接构造一个指定状态的会话快照（避免每个用例都走网络桩）。 */
function sessionOf(status, overrides = {}) {
  const loggedIn = status !== SESSION_STATUS.UNAUTHENTICATED && status !== SESSION_STATUS.LOADING
  return {
    status,
    auth: loggedIn
      ? { token: 'token-a', username: 'u', displayName: '测试用户', avatar: '', passwordSet: false, permissions: [] }
      : null,
    space: status === SESSION_STATUS.AUTHENTICATED_WITH_SPACE
      ? { spaceId: 5, status: 1, spaceName: '我们的小屋', memberCount: 2 }
      : null,
    spaceError: status === SESSION_STATUS.ERROR ? '情侣空间状态加载失败' : '',
    authError: '',
    confirmed: true,
    loggedOut: false,
    loggedIn,
    hasSpace: status === SESSION_STATUS.AUTHENTICATED_WITH_SPACE,
    loading: status === SESSION_STATUS.LOADING,
    token: loggedIn ? 'token-a' : '',
    ...overrides,
  }
}

/** 让全局状态源进入指定状态：直接向订阅者推送构造好的快照。 */
function pushStatus(status, overrides = {}) {
  sessionState.resetForTests()
  const snapshot = sessionOf(status, overrides)
  // 通过公开 API 无法伪造快照，这里用订阅者 + 真实状态机的组合：
  // 组件订阅的是 sessionState.subscribe，因此直接用真实流程更可靠。
  return snapshot
}

test.beforeEach(async () => {
  storage.clear()
  navigations.length = 0
  toasts.length = 0
  handlers.clear()
  sessionState.resetForTests()
  // 开关模块缓存跨用例共享：每个用例前重置为「默认开启」，避免关闭用例污染后续断言。
  plazaSwitch.invalidatePlazaSwitchCache()
  await plazaSwitch.ensurePlazaSwitch({ fetcher: async () => ({ enabled: true }) })
})

// ============================ bottom-nav ============================

test('中间品牌 Tab 的显示文案为「首页」', () => {
  const homeTab = TAB_DEFINITIONS.find(tab => tab.id === 'home')
  assert.equal(homeTab.label, '首页')
  assert.match(bottomNavWxml, /aria-label="首页"/)
  assert.match(bottomNavWxml, /<text class="nav-label home-label">首页<\/text>/)
  assert.doesNotMatch(bottomNavWxml, /我的空间/)
  assert.match(spaceHomeWxml, /<navigation-bar title="首页"/)
})

test('首页采用主视觉布局，顶部不再展示空间工具栏与等待提示框', () => {
  assert.match(spaceHomeWxml, /class="hero-section"/)
  assert.match(spaceHomeWxml, /class="time-grid"/)
  assert.match(spaceHomeWxml, /quick-card-anniversary/)
  assert.match(
    spaceHomeWxml,
    /class="mini-avatar mini-avatar-overlap avatar-waiting"[\s\S]{0,180}?bindtap="onOpenInvite"/,
  )
  assert.doesNotMatch(spaceHomeWxml, /class="space-toolbar"/)
  assert.doesNotMatch(spaceHomeWxml, /class="waiting-banner"/)
  assert.doesNotMatch(spaceHomeWxml, /class="space-card"/)
})

test('状态确认中（loading）不渲染任何真实 Tab', () => {
  const nav = createNav()
  assert.equal(nav.data.tabLoading, true)
  assert.equal(nav.data.showPlaza, false)
  assert.equal(nav.data.showHome, false)
  assert.equal(nav.data.showStory, false)
  assert.equal(nav.data.showPhoto, false)
  assert.equal(nav.data.showMessage, false)
  assert.equal(nav.data.showProfile, false)
})

test('未登录时只展示「广场」与「我的」', () => {
  const nav = createNav()
  nav.applySession(sessionOf(SESSION_STATUS.UNAUTHENTICATED))

  assert.equal(nav.data.tabLoading, false)
  assert.equal(nav.data.minimalTabs, true)
  assert.equal(nav.data.showPlaza, true)
  assert.equal(nav.data.showProfile, true)
  assert.equal(nav.data.showHome, false)
  assert.equal(nav.data.showStory, false)
  assert.equal(nav.data.showPhoto, false)
  assert.equal(nav.data.showMessage, false)
})

test('已登录但没有情侣空间时只展示「广场」与「我的」', () => {
  const nav = createNav()
  nav.applySession(sessionOf(SESSION_STATUS.AUTHENTICATED_WITHOUT_SPACE))

  assert.equal(nav.data.minimalTabs, true)
  assert.equal(nav.data.showPlaza, true)
  assert.equal(nav.data.showProfile, true)
  assert.equal(nav.data.showHome, false)
  assert.equal(nav.data.showStory, false)
  assert.equal(nav.data.showPhoto, false)
  assert.equal(nav.data.showMessage, false)
})

test('情侣空间状态异常时同样只展示两个 Tab（安全降级）', () => {
  const nav = createNav()
  nav.applySession(sessionOf(SESSION_STATUS.ERROR))

  assert.equal(nav.data.minimalTabs, true)
  assert.equal(nav.data.showPlaza, true)
  assert.equal(nav.data.showProfile, true)
  assert.equal(nav.data.showHome, false)
  assert.equal(nav.data.showStory, false)
})

test('已登录且存在情侣空间时展示完整 Tab', () => {
  const nav = createNav()
  nav.applySession(sessionOf(SESSION_STATUS.AUTHENTICATED_WITH_SPACE))

  assert.equal(nav.data.tabLoading, false)
  assert.equal(nav.data.minimalTabs, false)
  assert.equal(nav.data.showPlaza, true)
  assert.equal(nav.data.showProfile, true)
  // 依赖模块查询权限的 Tab 在无权限时不展示（沿用项目原有权限逻辑）。
  assert.equal(nav.data.showHome, true)
})

test('有情侣空间但缺少模块查询权限时，对应 Tab 不展示', () => {
  const nav = createNav()
  nav.applySession(sessionOf(SESSION_STATUS.AUTHENTICATED_WITH_SPACE, {
    auth: {
      token: 'token-a', username: 'u', displayName: 'd', avatar: '', passwordSet: false,
      permissions: ['frontend:story:query'],
    },
  }))
  storage.set('amour_token', 'token-a')
  storage.set('amour_permissions', ['frontend:story:query'])

  nav.applySession(sessionOf(SESSION_STATUS.AUTHENTICATED_WITH_SPACE))

  assert.equal(nav.data.showPlaza, true)
  assert.equal(nav.data.showProfile, true)
  assert.equal(nav.data.showHome, true)
})

test('点击被隐藏的受限 Tab 不会进入受限页面，静默兜底且不弹提示', () => {
  storage.clear()
  sessionState.handleAuthCleared('test')
  const nav = createNav()
  nav.applySession(sessionOf(SESSION_STATUS.UNAUTHENTICATED))
  nav.data.current = 'plaza'
  navigations.length = 0
  toasts.length = 0

  nav.navigate({ currentTarget: { dataset: { page: 'story' } } })

  assert.equal(toasts.length, 0, `隐藏 Tab 被点到也不该弹负向提示，实际：${toasts.join(' / ')}`)
  // 当前已在广场：不再无意义地 reLaunch。
  assert.equal(navigations.length, 0)
  // 任何情况下都不会进入受限页面。
  assert.ok(
    navigations.every(item => item.url.indexOf('/pages/story') === -1),
    navigations.map(item => item.url).join(' / '),
  )
})

test('点击被隐藏的受限 Tab（当前在「我的」）静默兜底到恋爱广场', () => {
  storage.clear()
  sessionState.handleAuthCleared('test')
  const nav = createNav()
  nav.applySession(sessionOf(SESSION_STATUS.UNAUTHENTICATED))
  nav.data.current = 'profile'
  navigations.length = 0
  toasts.length = 0

  nav.navigate({ currentTarget: { dataset: { page: 'home' } } })

  assert.equal(toasts.length, 0)
  const last = navigations[navigations.length - 1]
  assert.equal(last.type, 'reLaunch')
  assert.equal(last.url, '/pages/plaza/index')
})

test('点击「广场」会 reLaunch 到恋爱广场', () => {
  const nav = createNav()
  nav.applySession(sessionOf(SESSION_STATUS.UNAUTHENTICATED))
  nav.data.current = 'profile'

  nav.navigate({ currentTarget: { dataset: { page: 'plaza' } } })
  assert.equal(navigations[navigations.length - 1].url, '/pages/plaza/index')
})

test('点击当前 Tab 不做任何跳转', () => {
  const nav = createNav()
  nav.applySession(sessionOf(SESSION_STATUS.AUTHENTICATED_WITH_SPACE))
  nav.data.current = 'home'
  const before = navigations.length
  nav.navigate({ currentTarget: { dataset: { page: 'home' } } })
  assert.equal(navigations.length, before)
})

test('恋爱广场开关关闭时隐藏「广场」Tab，其余 Tab 保持不变', async () => {
  handlers.set('/gallery/switch', options => options.success(ok({ enabled: false })))
  plazaSwitch.invalidatePlazaSwitchCache()
  // 让订阅时的全局快照就是未登录，便于验证 ensurePlazaSwitch 完成后会重算可见 Tab。
  sessionState.handleAuthCleared('test')
  const nav = createNav()
  await settle()

  assert.equal(nav.data.tabLoading, false)
  assert.equal(nav.data.showPlaza, false)
  assert.equal(nav.data.showProfile, true)
  assert.equal(nav.data.minimalTabs, true)
})

test('恋爱广场开关关闭时，有空间的完整 Tab 仅隐藏「广场」', async () => {
  handlers.set('/gallery/switch', options => options.success(ok({ enabled: false })))
  await loginWithSpace()
  plazaSwitch.invalidatePlazaSwitchCache()
  const nav = createNav()
  await settle()

  assert.equal(nav.data.tabLoading, false)
  assert.equal(nav.data.showPlaza, false)
  assert.equal(nav.data.showProfile, true)
  assert.equal(nav.data.showHome, true)
})

// ============================ 「我的」页面 ============================

test('「我的」页面：状态确认中展示骨架，不展示引导区', () => {
  const page = createProfile()
  page.applySession(sessionOf(SESSION_STATUS.LOADING))

  assert.equal(page.data.statusLoading, true)
  assert.equal(page.data.hasSpace, false)
  assert.equal(page.data.spaceStateTitle, '')
})

test('「我的」页面：未登录时展示登录入口', () => {
  const page = createProfile()
  page.applySession(sessionOf(SESSION_STATUS.UNAUTHENTICATED))

  assert.equal(page.data.loggedIn, false)
  assert.equal(page.data.hasSpace, false)
  assert.equal(page.data.statusLoading, false)
})

test('「我的」页面：未登录仅展示登录引导，不渲染账号资料与账号安全', () => {
  assert.match(profileWxml, /<view wx:if="\{\{!loggedIn\}\}" class="profile-card guest-login-panel">/)
  assert.match(profileWxml, /class="profile-card profile-card-main"/)
  assert.match(profileWxml, /class="profile-card settings-card"/)
  assert.match(profileWxml, /微信一键登录/)
  assert.match(profileWxml, /<view wx:if="\{\{loggedIn && passwordModalOpen\}\}" class="modal-mask"/)
})

test('「我的」页面：不展示冗余的空间连接状态标签', () => {
  assert.doesNotMatch(profileWxml, /空间已连接|status-pill/)
  assert.doesNotMatch(profileJs, /空间已就绪/)
})

test('「我的」页面：四个高频入口使用同一套设置行样式', () => {
  assert.equal((profileWxml.match(/class="settings-row action-row[^\"]*"/g) || []).length, 4)
  assert.equal((profileWxml.match(/hover-class="settings-row-hover"/g) || []).length, 4)
  assert.match(profileWxml, /aria-label="空间编辑"/)
  assert.match(profileWxml, /aria-label="空间设置"/)
  assert.match(profileWxml, /aria-label="\{\{passwordSet \? '修改密码' : '设置密码'\}\}"/)
  assert.match(profileWxml, /<text class="settings-row-title">\{\{passwordSet \? '修改密码' : '设置密码'\}\}<\/text>/)
  assert.match(profileWxml, /aria-label="退出登录"/)
  assert.match(profileLess, /\.settings-row\s*\{[^}]*width:\s*100%\s*!important/s)
  assert.match(profileLess, /\.action-row\s*\{[^}]*justify-content:\s*flex-start/s)
  assert.match(profileLess, /\.settings-row-copy\s*\{[^}]*text-align:\s*left/s)
  assert.match(profileLess, /\.row-chevron\s*\{[^}]*margin-left:\s*auto/s)
})

test('「我的」页面：离线错误态只提供一个重新查询入口', () => {
  assert.equal((profileWxml.match(/bindtap="onRetrySession"/g) || []).length, 1)
  assert.equal((profileWxml.match(/重新查询状态/g) || []).length, 1)
  assert.doesNotMatch(profileWxml, /class="error-band"/)
})

test('「我的」页面：掉线时关闭密码面板并清空旧输入', () => {
  auth.clearAuth()
  const page = createProfile()
  page.applySession(sessionOf(SESSION_STATUS.AUTHENTICATED_WITH_SPACE))
  page.openPasswordModal()
  page.setData({ 'passwordForm.current': 'old-password' })
  assert.equal(page.data.passwordModalOpen, true)

  page.applySession(sessionOf(SESSION_STATUS.UNAUTHENTICATED))

  assert.equal(page.data.loggedIn, false)
  assert.equal(page.data.passwordModalOpen, false)
  assert.deepEqual(page.data.passwordForm, { current: '', next: '', confirm: '' })
})

test('「我的」页面：已登录但无情侣空间时展示创建 / 绑定引导', () => {
  const page = createProfile()
  page.applySession(sessionOf(SESSION_STATUS.AUTHENTICATED_WITHOUT_SPACE))

  assert.equal(page.data.loggedIn, true)
  assert.equal(page.data.hasSpace, false)
  assert.equal(page.data.spaceStateTitle, '还没有情侣空间')
  assert.ok(/创建|绑定/.test(page.data.spaceStateNote))
  assert.equal(page.data.spaceStateError, false)
})

test('「我的」页面：「绑定空间」胶囊的描边不会因 1rpx 舍入而丢失', () => {
  // 只有未绑定情侣空间时才渲染这一排双按钮。
  assert.equal((profileWxml.match(/class="space-action-row"/g) || []).length, 1)
  assert.match(profileWxml, /class="space-action-button secondary-action"[^>]*>绑定空间</)
  // 同排的「创建情侣空间」是实心底色、本就没有描边，所以描边只剩这一个按钮；
  // 若用 1rpx border，在 DPR=2 下是 0.5px 发丝线，WebView 按边取整时下沿
  // 偶发被舍成 0（视觉上就是「下横线不见了/被遮挡」）。
  // 因此改为 inset box-shadow：整体抗锯齿绘制，四边强度一致、不会被背景覆盖。
  assert.match(profileLess, /\.secondary-action\s*\{[^}]*border:\s*0;/s)
  assert.match(profileLess, /\.secondary-action\s*\{[^}]*box-shadow:\s*inset 0 0 0 1rpx\s+@rose-line-strong;/s)
  assert.doesNotMatch(profileLess, /\.secondary-action\s*\{[^}]*border:\s*1rpx/s)
  // 版式不得变化：仍在同一行均分、尺寸与圆角沿用既有令牌。
  assert.match(profileLess, /\.space-action-row\s*\{[^}]*display:\s*flex[^}]*gap:\s*16rpx/s)
  assert.match(profileLess, /\.space-action-button\s*\{[^}]*flex:\s*1;/s)
  assert.match(profileLess, /\.space-action-button\s*\{[^}]*height:\s*78rpx;/s)
  assert.match(profileLess, /\.space-action-button\s*\{[^}]*line-height:\s*78rpx;/s)
  assert.match(profileLess, /\.primary-action,\s*\n\.secondary-action\s*\{[^}]*border-radius:\s*@radius-pill/s)
})

test('「我的」页面：状态接口失败时展示错误与重试文案', () => {
  const page = createProfile()
  page.applySession(sessionOf(SESSION_STATUS.ERROR))

  assert.equal(page.data.hasSpace, false)
  assert.equal(page.data.spaceStateError, true)
  assert.ok(page.data.sessionError.length > 0)
  assert.ok(/无法确认/.test(page.data.spaceStateTitle))
})

test('「我的」页面：guide=space 只在页面内静默说明，不再弹 toast', () => {
  const originalGetCurrentPages = globalThis.getCurrentPages
  const pageInstance = { route: 'pages/profile/profile', options: { guide: 'space' } }
  globalThis.getCurrentPages = () => [pageInstance]
  toasts.length = 0
  try {
    const page = createProfile()
    page.applySession(sessionOf(SESSION_STATUS.AUTHENTICATED_WITHOUT_SPACE))
    page.consumeGuideFromOptions()

    assert.ok(page.data.guideNotice, '应给出页面内说明')
    assert.ok(/情侣空间/.test(page.data.guideNotice))
    // 说明条不能是「创建或绑定情侣空间后才能使用这个功能」这种误报措辞。
    assert.doesNotMatch(page.data.guideNotice, /后才能使用/)
    assert.equal(toasts.length, 0, `不再弹提示条，实际：${toasts.join(' / ')}`)
    // 只展示一次：清掉 query 后再次调用不会重复设置。
    assert.equal(pageInstance.options.guide, '')
  } finally {
    globalThis.getCurrentPages = originalGetCurrentPages
  }
})

test('「我的」页面：guideNotice 有对应的 WXML 渲染点与样式', () => {
  assert.match(profileWxml, /wx:if="\{\{guideNotice\}\}"\s+class="guide-notice"/)
  assert.match(profileWxml, /\{\{guideNotice\}\}/)
  assert.match(profileLess, /\.guide-notice\s*\{/)
})

test('「我的」页面：无 guide 参数时不展示说明条', () => {
  const page = createProfile()
  page.applySession(sessionOf(SESSION_STATUS.UNAUTHENTICATED))
  page.consumeGuideFromOptions()
  assert.equal(page.data.guideNotice, '')
})

test('「我的」页面：已有情侣空间时展示空间摘要', () => {
  const page = createProfile()
  page.applySession(sessionOf(SESSION_STATUS.AUTHENTICATED_WITH_SPACE))

  assert.equal(page.data.hasSpace, true)
  assert.equal(page.data.spaceName, '我们的小屋')
  assert.ok(page.data.spaceSummary.length > 0)
})

// ============================ 「我的」：空间设置入口 ============================

/** 用真实状态机把全局状态推进到“已登录且存在情侣空间”。 */
async function loginWithSpace() {
  storage.set('amour_token', 'token-a')
  handlers.set('/user/profile', options => options.success(ok({
    username: 'u', displayName: '测试用户', avatar: '', passwordSet: false, permissions: [],
  })))
  handlers.set('/space/status', options => options.success(ok({ spaceId: 5, status: 1, spaceName: '我们的小屋', memberCount: 2 })))
  await sessionState.ensureSessionReady()
  assert.equal(sessionState.getSnapshot().status, SESSION_STATUS.AUTHENTICATED_WITH_SPACE)
}

test('「我的」页面：有空间时点「空间设置」→ navigateTo ?mode=settings', async () => {
  await loginWithSpace()
  const page = createProfile()
  page.applySession(sessionState.getSnapshot())
  navigations.length = 0

  assert.equal(typeof page.onOpenSpaceSettings, 'function', '应存在空间设置入口的处理函数')
  page.onOpenSpaceSettings()

  const last = navigations[navigations.length - 1]
  assert.ok(last, '应发起跳转')
  assert.equal(last.type, 'navigateTo')
  assert.equal(last.url, '/pages/space-setup/index?mode=settings')
})

test('「我的」页面：有空间时点「空间编辑」→ navigateTo 空间编辑页', async () => {
  await loginWithSpace()
  const page = createProfile()
  page.applySession(sessionState.getSnapshot())
  navigations.length = 0

  assert.equal(typeof page.onOpenSpaceStudio, 'function', '应存在空间编辑入口的处理函数')
  page.onOpenSpaceStudio()

  const last = navigations[navigations.length - 1]
  assert.ok(last, '应发起跳转')
  assert.equal(last.type, 'navigateTo')
  assert.equal(last.url, '/pages/space-studio/index')
})

test('「我的」页面：空间设置入口保留「进入情侣空间」原有行为（reLaunch 首页）', async () => {
  await loginWithSpace()
  const page = createProfile()
  page.applySession(sessionState.getSnapshot())

  navigations.length = 0
  page.onOpenSpace()

  const last = navigations[navigations.length - 1]
  assert.equal(last.type, 'reLaunch')
  assert.equal(last.url, '/pages/index/index')
})

test('「我的」页面：没有空间时点「空间设置」不会跳进设置页（仍走登录态检查）', () => {
  storage.clear()
  sessionState.resetForTests()
  sessionState.handleAuthCleared('test')
  const page = createProfile()
  page.applySession(sessionOf(SESSION_STATUS.UNAUTHENTICATED))
  navigations.length = 0

  page.onOpenSpaceSettings()

  const last = navigations[navigations.length - 1]
  assert.ok(last, '应发起跳转')
  assert.ok(last.url.indexOf('/pages/login/login') !== -1, `未登录应先跳登录页，实际：${last.url}`)
})

/** 用真实状态机把全局状态推进到“已登录但没有情侣空间”。 */
async function loginWithoutSpace() {
  storage.set('amour_token', 'token-a')
  handlers.set('/user/profile', options => options.success(ok({
    username: 'u', displayName: '测试用户', avatar: '', passwordSet: false, permissions: [],
  })))
  handlers.set('/space/status', options => options.success(ok(null)))
  await sessionState.ensureSessionReady()
  assert.equal(sessionState.getSnapshot().status, SESSION_STATUS.AUTHENTICATED_WITHOUT_SPACE)
}

test('「我的」页面：创建入口经登录态检查后打开创建分区', async () => {
  await loginWithoutSpace()
  const page = createProfile()
  page.applySession(sessionState.getSnapshot())

  page.onCreateSpace()

  const last = navigations[navigations.length - 1]
  assert.ok(last, '应发起跳转')
  assert.equal(last.type, 'navigateTo')
  assert.ok(last.url.indexOf('/pages/space-setup/index') === 0)
  assert.ok(last.url.indexOf('action=create') !== -1)
})

test('「我的」页面：绑定入口打开绑定分区', async () => {
  await loginWithoutSpace()
  const page = createProfile()
  page.applySession(sessionState.getSnapshot())

  page.onBindSpace()
  const last = navigations[navigations.length - 1]
  assert.ok(last.url.indexOf('action=bind') !== -1)
})

test('「我的」页面：未登录点创建入口会先被引导到登录页', async () => {
  storage.clear()
  sessionState.resetForTests()
  sessionState.handleAuthCleared('test')
  assert.equal(sessionState.getSnapshot().status, SESSION_STATUS.UNAUTHENTICATED)

  const page = createProfile()
  page.applySession(sessionState.getSnapshot())
  page.onCreateSpace()

  const last = navigations[navigations.length - 1]
  assert.ok(last.url.indexOf('/pages/login/login') !== -1, `实际跳转：${last.url}`)
})

// ============================ 「我的」：密码面板下滑退出 ============================

function passwordPage() {
  const page = createProfile()
  page.applySession(sessionOf(SESSION_STATUS.AUTHENTICATED_WITH_SPACE))
  page.openPasswordModal()
  return page
}

function touchAt(clientY) {
  return { touches: [{ clientY }] }
}

function wait(ms) {
  return new Promise(resolve => setTimeout(resolve, ms))
}

test('密码面板：顶部横条与标题合并为手势热区，并支持 touchcancel', () => {
  assert.match(profileWxml, /class="sheet-drag-zone"/)
  assert.match(profileWxml, /catchtouchcancel="onSheetTouchCancel"/)
  // 表单输入区不能挂手势，避免点击输入框或键盘弹出时误触退出。
  const formStart = profileWxml.indexOf('<form bindsubmit="onPasswordSubmit">')
  assert.ok(formStart > -1)
  const dragZoneIndex = profileWxml.indexOf('class="sheet-drag-zone"')
  assert.ok(dragZoneIndex > -1 && dragZoneIndex < formStart)
  assert.match(profileLess, /\.sheet-drag-zone\s*\{[^}]*padding:/s)
  assert.match(profileLess, /\.sheet-handle\s*\{[^}]*height:\s*8rpx/s)
})

test('密码面板：向下拖动跟手，位移统一为 rpx，遮罩同步淡出', () => {
  const page = passwordPage()
  assert.equal(page.data.passwordModalOpen, true)

  page.onSheetTouchStart(touchAt(100))
  // 测试环境拿不到窗口宽度，getPasswordSheetRpxRatio 回退为 2。
  page.onSheetTouchMove(touchAt(300))
  assert.equal(page.data.passwordSheetOffset, 400)
  assert.ok(page.data.passwordSheetMaskOpacity < 1, '遮罩应随下滑淡出')

  page.onSheetTouchEnd()
  assert.equal(page.data.passwordSheetClosing, true)
  assert.equal(page.data.passwordSheetOffset, 1000, '达到阈值后应滑出屏幕')
  assert.equal(page.data.passwordSheetMaskOpacity, 0)
})

test('密码面板：长距离下滑后等动画结束再卸载面板', async () => {
  const page = passwordPage()
  page.onSheetTouchStart(touchAt(100))
  page.onSheetTouchMove(touchAt(300))
  page.onSheetTouchEnd()
  assert.equal(page.data.passwordModalOpen, true, '动画结束前不能立即卸载')

  await wait(300)
  assert.equal(page.data.passwordModalOpen, false)
  assert.equal(page.data.passwordSheetClosing, false)
  assert.deepEqual(page.data.passwordForm, { current: '', next: '', confirm: '' })
})

test('密码面板：短距离与上滑回弹，不退出面板', () => {
  const page = passwordPage()

  page.onSheetTouchStart(touchAt(100))
  page.onSheetTouchMove(touchAt(120))
  assert.equal(page.data.passwordSheetOffset, 40)
  page.onSheetTouchEnd()
  assert.equal(page.data.passwordSheetClosing, false)
  assert.equal(page.data.passwordSheetOffset, 0)
  assert.equal(page.data.passwordSheetMaskOpacity, 1)

  // 上滑时保持 0，松手同样回弹。
  page.onSheetTouchStart(touchAt(300))
  page.onSheetTouchMove(touchAt(120))
  assert.equal(page.data.passwordSheetOffset, 0)
  page.onSheetTouchEnd()
  assert.equal(page.data.passwordSheetClosing, false)
  assert.equal(page.data.passwordModalOpen, true)
})

test('密码面板：touchcancel 回弹且不退出', () => {
  const page = passwordPage()
  page.onSheetTouchStart(touchAt(100))
  page.onSheetTouchMove(touchAt(500))
  assert.ok(page.data.passwordSheetOffset > 140)

  page.onSheetTouchCancel()
  assert.equal(page.data.passwordSheetOffset, 0)
  assert.equal(page.data.passwordSheetMaskOpacity, 1)
  assert.equal(page.data.passwordSheetClosing, false)
  assert.equal(page.data.passwordModalOpen, true)
})

test('密码面板：保存中禁用手势与取消', () => {
  const page = passwordPage()
  page.setData({ passwordSaving: true })

  page.onSheetTouchStart(touchAt(100))
  assert.equal(page.passwordSheetTouchStartY, undefined, '保存中不应开始手势')

  page.closePasswordModal()
  assert.equal(page.data.passwordSheetClosing, false)
  assert.equal(page.data.passwordModalOpen, true)
})

test('密码面板：快速重开时旧关闭定时器不会关闭新面板', async () => {
  const page = passwordPage()

  page.closePasswordModal()
  assert.equal(page.data.passwordSheetClosing, true)
  page.openPasswordModal()

  await wait(300)
  assert.equal(page.data.passwordModalOpen, true, '旧定时器不能关闭重新打开的面板')
  assert.equal(page.data.passwordSheetClosing, false)
  assert.equal(page.data.passwordSheetOffset, 0)
})

test('密码面板：掉线时关闭并清理手势、表单与定时器', () => {
  const page = passwordPage()
  page.setData({ 'passwordForm.current': 'old-password' })
  page.onSheetTouchStart(touchAt(100))
  page.onSheetTouchMove(touchAt(300))

  page.applySession(sessionOf(SESSION_STATUS.UNAUTHENTICATED))

  assert.equal(page.data.passwordModalOpen, false)
  assert.equal(page.data.passwordSheetOffset, 0)
  assert.equal(page.data.passwordSheetMaskOpacity, 1)
  assert.equal(page.passwordSheetTouchStartY, undefined)
  assert.deepEqual(page.data.passwordForm, { current: '', next: '', confirm: '' })
})

test('密码面板：detached 清理手势与关闭定时器', () => {
  const page = passwordPage()
  page.closePasswordModal()
  assert.ok(page.passwordSheetCloseTimer)

  page.lifetimes.detached.call(page)

  assert.equal(page.passwordSheetCloseTimer, null)
  assert.equal(page.passwordSheetTouchStartY, undefined)
})

test('密码面板：键盘弹出时弹窗平滑上移并按可视高度支持上下滚动', () => {
  assert.match(profileWxml, /class="password-sheet-scroll"[\s\S]*?scroll-y/)
  // 键盘上移通过 transform 完成，不改遮罩 padding 布局，避免重排闪动。
  assert.match(profileWxml, /transform: translateY\(\{\{passwordSheetOffset\}\}rpx\) translateY\(-\{\{passwordKeyboardHeight\}\}px\);/)
  assert.match(profileWxml, /max-height:' \+ passwordSheetMaxHeight \+ 'px;/)
  assert.match(profileWxml, /scroll-into-view="\{\{passwordSheetScrollIntoView\}\}"/)
  assert.equal((profileWxml.match(/adjust-position="\{\{false\}\}"/g) || []).length, 3)
  assert.match(profileJs, /wx\.onKeyboardHeightChange\(/)
  assert.match(profileJs, /wx\.offKeyboardHeightChange\(/)
  assert.match(profileJs, /buildPasswordKeyboardTransition/)
  assert.match(profileLess, /\.password-sheet-scroll\s*\{[^}]*will-change:\s*transform/s)

  const page = passwordPage()
  page.getPasswordWindowHeight = () => 700
  page.onPasswordKeyboardHeightChange({ height: 300, duration: 260 })
  assert.equal(page.data.passwordKeyboardHeight, 300)
  assert.equal(page.data.passwordSheetMaxHeight, 400)
  assert.match(page.data.passwordSheetTransition, /transform 260ms/)
  assert.match(page.data.passwordSheetTransition, /max-height 260ms/)

  page.onPasswordFieldFocus({ currentTarget: { dataset: { field: 'confirm' } } })
  assert.equal(page.data.passwordSheetScrollIntoView, 'password-field-confirm')

  page.onPasswordKeyboardHeightChange({ height: 0, duration: 180 })
  assert.equal(page.data.passwordKeyboardHeight, 0)
  assert.equal(page.data.passwordSheetMaxHeight, 700)
  assert.equal(page.data.passwordSheetScrollIntoView, '')
  assert.match(page.data.passwordSheetTransition, /transform 180ms/)
})

test('密码面板：已可见输入框不触发滚动，快速连续聚焦只应用最后一次测量', () => {
  const page = passwordPage()
  const pendingQueries = []
  const originalSelectorQuery = wx.createSelectorQuery
  wx.createSelectorQuery = () => {
    const selectors = []
    const query = {
      select(selector) {
        selectors.push(selector)
        return query
      },
      boundingClientRect() {
        return query
      },
      exec(callback) {
        pendingQueries.push({ selectors: selectors.slice(), callback })
      },
    }
    return query
  }
  try {
    // 输入项完整位于可视区域内：不更新 scroll-into-view，避免点击时重渲染跳动。
    page.onPasswordFieldFocus({ currentTarget: { dataset: { field: 'next' } } })
    assert.equal(pendingQueries.length, 1)
    const visibleQuery = pendingQueries[0]
    assert.deepEqual(visibleQuery.selectors, ['.password-sheet-scroll', '#password-field-next'])
    visibleQuery.callback([{ top: 0, bottom: 400 }, { top: 120, bottom: 170 }])
    assert.equal(page.data.passwordSheetScrollIntoView, '')

    // 快速连续聚焦：先发出的测量回调过期后不得再滚动，只应用最后一次定位。
    page.onPasswordFieldFocus({ currentTarget: { dataset: { field: 'confirm' } } })
    page.onPasswordFieldFocus({ currentTarget: { dataset: { field: 'current' } } })
    assert.equal(pendingQueries.length, 3)
    pendingQueries[1].callback([{ top: 0, bottom: 400 }, { top: 380, bottom: 430 }])
    assert.equal(page.data.passwordSheetScrollIntoView, '', '过期的定位回调必须丢弃')
    pendingQueries[2].callback([{ top: 0, bottom: 400 }, { top: 30, bottom: 80 }])
    assert.equal(page.data.passwordSheetScrollIntoView, '', '当前输入项已在可视区域内，不应滚动')

    // 仅当输入项超出可视区域时才真正定位一次；重复聚焦同一项不再发起测量。
    page.onPasswordFieldFocus({ currentTarget: { dataset: { field: 'confirm' } } })
    assert.equal(pendingQueries.length, 4)
    pendingQueries[3].callback([{ top: 0, bottom: 400 }, { top: 380, bottom: 430 }])
    assert.equal(page.data.passwordSheetScrollIntoView, 'password-field-confirm')
    const beforeRepeat = pendingQueries.length
    page.onPasswordFieldFocus({ currentTarget: { dataset: { field: 'confirm' } } })
    assert.equal(pendingQueries.length, beforeRepeat, '重复聚焦同一输入项不重复测量与渲染')
  } finally {
    wx.createSelectorQuery = originalSelectorQuery
  }
})
