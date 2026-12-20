import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'

/**
 * 管理员访问级别：纯规则 + 路由登记 + 唯一入口定义测试。
 *
 * 覆盖：
 * - admin-access.js 是唯一入口定义（四个入口、四个路由，无重复）；
 * - PAGE_ACCESS.ADMIN === 'admin'，四个管理员路由都登记为 ADMIN，且与 app.json 一致；
 * - 管理员资格严格 === true、必须已确认登录且有 token，与是否有情侣空间无关；
 * - loading 不放行，ERROR 不放行，未登录走登录引导，已登录非管理员回「我的」+ guide=admin；
 * - 既有 PUBLIC / AUTH / SPACE 的判定完全不变，二参旧调用向后兼容。
 */

const {
  ADMIN_ENTRIES,
  ADMIN_ACCESS_LEVEL,
  ADMIN_REQUIRED_NOTICE,
  isPlatformAdmin,
  isAdminRoute,
  findAdminEntry,
  normalizeAdminRoute,
  hasAdminAccess,
} = await import('../miniprogram/utils/admin-access.js')

const {
  SESSION_STATUS,
  PAGE_ACCESS,
} = await import('../miniprogram/utils/session-constants.js')

const {
  PAGE_ACCESS_BY_ROUTE,
  resolvePageAccess,
  canAccessPage,
  resolveAccessRedirect,
  resolveAdminRedirect,
  isLoggedInStatus,
} = await import('../miniprogram/utils/session-rules.js')

const appJson = JSON.parse(readFileSync(new URL('../miniprogram/app.json', import.meta.url), 'utf8'))

const ADMIN_ROUTES = [
  'pages/admin-dashboard/index',
  'pages/admin-space-review/index',
  'pages/admin-space/index',
  'pages/admin-operation-log/index',
]

const adminAuth = (overrides = {}) => ({
  token: 'token-a',
  username: 'admin',
  displayName: '管理员',
  avatar: '',
  email: '',
  passwordSet: true,
  permissions: [],
  platformAdmin: true,
  ...overrides,
})

const plainAuth = (overrides = {}) => adminAuth({ platformAdmin: false, ...overrides })

// ============================ 唯一入口定义 ============================

test('admin-access：四个管理员入口，id / label / route / description 齐全且唯一', () => {
  assert.equal(ADMIN_ENTRIES.length, 4)
  const ids = ADMIN_ENTRIES.map(entry => entry.id)
  const routes = ADMIN_ENTRIES.map(entry => entry.route.replace(/^\//, ''))
  assert.equal(new Set(ids).size, 4)
  assert.equal(new Set(routes).size, 4)
  assert.deepEqual([...routes].sort(), [...ADMIN_ROUTES].sort())
  assert.deepEqual(ADMIN_ENTRIES.map(entry => entry.label), ['数据看板', '空间审核', '空间管理', '操作日志'])
  ADMIN_ENTRIES.forEach((entry) => {
    assert.ok(entry.id && entry.label && entry.route && entry.description)
    assert.ok(entry.route.startsWith('/pages/admin-'))
  })
  // 冻结：入口定义不允许被页面运行时改写。
  assert.ok(Object.isFrozen(ADMIN_ENTRIES))
  ADMIN_ENTRIES.forEach(entry => assert.ok(Object.isFrozen(entry)))
})

test('admin-access：isAdminRoute 兼容前导斜杠 / query / 尾斜杠，只认四个路由', () => {
  ADMIN_ROUTES.forEach((route) => {
    assert.equal(isAdminRoute(route), true)
    assert.equal(isAdminRoute(`/${route}`), true)
    assert.equal(isAdminRoute(`${route}?id=1`), true)
    assert.equal(isAdminRoute(`/${route}/`), true)
    assert.equal(isAdminRoute(`/${route}#top`), true)
  })
  assert.equal(isAdminRoute('pages/profile/profile'), false)
  assert.equal(isAdminRoute('pages/admin'), false)
  assert.equal(isAdminRoute('pages/admin-dashboard/index2'), false)
  assert.equal(isAdminRoute(''), false)
  assert.equal(isAdminRoute(null), false)
  assert.equal(isAdminRoute(undefined), false)
  assert.equal(normalizeAdminRoute('/pages/admin-space/index/?a=1'), 'pages/admin-space/index')
})

test('admin-access：findAdminEntry 可以按 id / 路由（含前导斜杠）查找，未知返回 null', () => {
  ADMIN_ENTRIES.forEach((entry) => {
    assert.equal(findAdminEntry(entry.id), entry)
    assert.equal(findAdminEntry(entry.route), entry)
    assert.equal(findAdminEntry(entry.route.replace(/^\//, '')), entry)
  })
  assert.equal(findAdminEntry('nope'), null)
  assert.equal(findAdminEntry(''), null)
  assert.equal(findAdminEntry(null), null)
})

test('admin-access：入口与 ADMIN_ACCESS_LEVEL 同 session-constants 的值一致', () => {
  assert.equal(ADMIN_ACCESS_LEVEL, 'admin')
  assert.equal(PAGE_ACCESS.ADMIN, 'admin')
  assert.equal(ADMIN_REQUIRED_NOTICE, '该页面仅平台管理员可访问')
})

// ============================ 管理员资格（严格布尔） ============================

test('isPlatformAdmin：只有 platformAdmin === true 才是管理员', () => {
  assert.equal(isPlatformAdmin({ platformAdmin: true }), true)
  assert.equal(isPlatformAdmin({ platformAdmin: false }), false)
  assert.equal(isPlatformAdmin({ platformAdmin: 'true' }), false)
  assert.equal(isPlatformAdmin({ platformAdmin: 1 }), false)
  assert.equal(isPlatformAdmin({ platformAdmin: {} }), false)
  assert.equal(isPlatformAdmin({}), false)
  assert.equal(isPlatformAdmin(null), false)
  assert.equal(isPlatformAdmin(undefined), false)
})

test('hasAdminAccess：已确认登录 + token + platformAdmin === true，有无情侣空间都放行', () => {
  assert.equal(hasAdminAccess(SESSION_STATUS.AUTHENTICATED_WITH_SPACE, adminAuth()), true)
  assert.equal(hasAdminAccess(SESSION_STATUS.AUTHENTICATED_WITHOUT_SPACE, adminAuth()), true)
  assert.equal(hasAdminAccess(SESSION_STATUS.AUTHENTICATED_WITHOUT_SPACE, adminAuth({ token: '' })), false)
  assert.equal(hasAdminAccess(SESSION_STATUS.AUTHENTICATED_WITH_SPACE, adminAuth({ token: '   ' })), false)
  assert.equal(hasAdminAccess(SESSION_STATUS.AUTHENTICATED_WITH_SPACE, adminAuth({ token: null })), false)
  assert.equal(hasAdminAccess(SESSION_STATUS.AUTHENTICATED_WITH_SPACE, plainAuth()), false)
  assert.equal(hasAdminAccess(SESSION_STATUS.AUTHENTICATED_WITHOUT_SPACE, null), false)
})

test('hasAdminAccess：loading / unauthenticated / error 一律 false（即使 auth 仍带 platformAdmin）', () => {
  const auth = adminAuth()
  assert.equal(hasAdminAccess(SESSION_STATUS.LOADING, auth), false)
  assert.equal(hasAdminAccess(SESSION_STATUS.UNAUTHENTICATED, auth), false)
  assert.equal(hasAdminAccess(SESSION_STATUS.ERROR, auth), false)
  assert.equal(hasAdminAccess('unknown', auth), false)
  assert.equal(hasAdminAccess(undefined, auth), false)
})

// ============================ 路由表 ============================

test('session-rules：四个管理员路由都登记为 ADMIN 级别，并已注册到 app.json', () => {
  ADMIN_ROUTES.forEach((route) => {
    assert.equal(PAGE_ACCESS_BY_ROUTE[route], PAGE_ACCESS.ADMIN, `${route} 应为 admin 级别`)
    assert.equal(resolvePageAccess(route), PAGE_ACCESS.ADMIN)
    assert.equal(resolvePageAccess(`/${route}`), PAGE_ACCESS.ADMIN)
    assert.ok(appJson.pages.includes(route), `${route} 未注册到 app.json`)
  })
  // 双向一致：app.json 的每个页面都必须有访问级别，访问级别表里的每个路由都已注册。
  appJson.pages.forEach((page) => {
    assert.ok(
      Object.prototype.hasOwnProperty.call(PAGE_ACCESS_BY_ROUTE, page),
      `${page} 缺少访问级别`,
    )
  })
  Object.keys(PAGE_ACCESS_BY_ROUTE).forEach((route) => {
    assert.ok(appJson.pages.includes(route), `访问级别表里的 ${route} 不在 app.json`)
  })
  assert.ok(Object.values(PAGE_ACCESS).includes('admin'))
})

test('既有访问级别不变：PUBLIC / AUTH / SPACE 的已知路由未受影响', () => {
  assert.equal(PAGE_ACCESS_BY_ROUTE['pages/plaza/index'], PAGE_ACCESS.PUBLIC)
  assert.equal(PAGE_ACCESS_BY_ROUTE['pages/profile/profile'], PAGE_ACCESS.PUBLIC)
  assert.equal(PAGE_ACCESS_BY_ROUTE['pages/space-setup/index'], PAGE_ACCESS.AUTH)
  assert.equal(PAGE_ACCESS_BY_ROUTE['pages/index/index'], PAGE_ACCESS.SPACE)
  assert.equal(PAGE_ACCESS.PUBLIC, 'public')
  assert.equal(PAGE_ACCESS.AUTH, 'auth')
  assert.equal(PAGE_ACCESS.SPACE, 'space')
})

// ============================ canAccessPage ============================

test('canAccessPage(ADMIN)：管理员与是否有情侣空间无关；非管理员 / loading / error / 未登录均不放行', () => {
  const admin = adminAuth()
  assert.equal(canAccessPage(PAGE_ACCESS.ADMIN, SESSION_STATUS.AUTHENTICATED_WITH_SPACE, admin), true)
  assert.equal(canAccessPage(PAGE_ACCESS.ADMIN, SESSION_STATUS.AUTHENTICATED_WITHOUT_SPACE, admin), true)
  assert.equal(canAccessPage(PAGE_ACCESS.ADMIN, SESSION_STATUS.AUTHENTICATED_WITH_SPACE, plainAuth()), false)
  assert.equal(canAccessPage(PAGE_ACCESS.ADMIN, SESSION_STATUS.AUTHENTICATED_WITHOUT_SPACE, plainAuth()), false)
  assert.equal(canAccessPage(PAGE_ACCESS.ADMIN, SESSION_STATUS.LOADING, admin), false)
  assert.equal(canAccessPage(PAGE_ACCESS.ADMIN, SESSION_STATUS.ERROR, admin), false)
  assert.equal(canAccessPage(PAGE_ACCESS.ADMIN, SESSION_STATUS.UNAUTHENTICATED, null), false)
  assert.equal(canAccessPage(PAGE_ACCESS.ADMIN, SESSION_STATUS.UNAUTHENTICATED, admin), false)
  // 二参旧调用向后兼容：缺省 auth 按非管理员处理。
  assert.equal(canAccessPage(PAGE_ACCESS.ADMIN, SESSION_STATUS.AUTHENTICATED_WITH_SPACE), false)
  assert.equal(canAccessPage(PAGE_ACCESS.ADMIN, SESSION_STATUS.AUTHENTICATED_WITHOUT_SPACE), false)
})

test('canAccessPage：既有 PUBLIC / AUTH / SPACE 行为与旧判定完全一致', () => {
  const statuses = Object.values(SESSION_STATUS)
  statuses.forEach((status) => {
    assert.equal(canAccessPage(PAGE_ACCESS.PUBLIC, status, null), true)
    // AUTH 与原来的 isLoggedInStatus 等价（加上 loading 提前 false 的原有实现）。
    if (status === SESSION_STATUS.LOADING) {
      assert.equal(canAccessPage(PAGE_ACCESS.AUTH, status, adminAuth()), false)
    } else {
      assert.equal(canAccessPage(PAGE_ACCESS.AUTH, status, adminAuth()), isLoggedInStatus(status))
    }
    assert.equal(
      canAccessPage(PAGE_ACCESS.SPACE, status, adminAuth()),
      status === SESSION_STATUS.AUTHENTICATED_WITH_SPACE,
    )
  })
  // 管理员身份不会让 SPACE / AUTH 的语义改变。
  assert.equal(canAccessPage(PAGE_ACCESS.SPACE, SESSION_STATUS.AUTHENTICATED_WITHOUT_SPACE, adminAuth()), false)
  assert.equal(canAccessPage(PAGE_ACCESS.AUTH, SESSION_STATUS.UNAUTHENTICATED, adminAuth()), false)
})

// ============================ 跳转目标（纯规则） ============================

test('resolveAccessRedirect(ADMIN)：已登录非管理员 / ERROR 回「我的」并带 guide=admin 明确提示', () => {
  const blocked = resolveAccessRedirect(SESSION_STATUS.AUTHENTICATED_WITHOUT_SPACE, { access: PAGE_ACCESS.ADMIN })
  assert.deepEqual(blocked, { url: '/pages/profile/profile?guide=admin', notice: ADMIN_REQUIRED_NOTICE })
  const errorBlocked = resolveAccessRedirect(SESSION_STATUS.ERROR, { access: PAGE_ACCESS.ADMIN })
  assert.deepEqual(errorBlocked, { url: '/pages/profile/profile?guide=admin', notice: ADMIN_REQUIRED_NOTICE })
  // 未登录仍沿用登录引导（回「我的」展示登录入口）。
  const guest = resolveAccessRedirect(SESSION_STATUS.UNAUTHENTICATED, { access: PAGE_ACCESS.ADMIN })
  assert.equal(guest.url, '/pages/profile/profile?guide=login')
  // 传入管理员路由也可以识别（resolveAdminRedirect 显式语义）。
  assert.deepEqual(
    resolveAdminRedirect(SESSION_STATUS.AUTHENTICATED_WITHOUT_SPACE),
    { url: '/pages/profile/profile?guide=admin', notice: ADMIN_REQUIRED_NOTICE },
  )
  assert.equal(resolveAdminRedirect(SESSION_STATUS.UNAUTHENTICATED).url, '/pages/profile/profile?guide=login')
})

test('resolveAccessRedirect（按 route）：管理员路由（带 / 不带前导斜杠）都走 admin 语义，不是 space 文案', () => {
  ADMIN_ROUTES.forEach((route) => {
    const result = resolveAccessRedirect(SESSION_STATUS.AUTHENTICATED_WITHOUT_SPACE, { route })
    assert.deepEqual(result, { url: '/pages/profile/profile?guide=admin', notice: ADMIN_REQUIRED_NOTICE })
    const slashResult = resolveAccessRedirect(SESSION_STATUS.ERROR, { route: `/${route}` })
    assert.deepEqual(slashResult, { url: '/pages/profile/profile?guide=admin', notice: ADMIN_REQUIRED_NOTICE })
    const guest = resolveAccessRedirect(SESSION_STATUS.UNAUTHENTICATED, { route })
    assert.equal(guest.url, '/pages/profile/profile?guide=login')
  })
  // 普通受限页面仍按原逻辑：已登录无空间 → guide=space。
  const normal = resolveAccessRedirect(SESSION_STATUS.AUTHENTICATED_WITHOUT_SPACE, { route: 'pages/story/story' })
  assert.equal(normal.url, '/pages/profile/profile?guide=space')
})

test('resolveAccessRedirect：既有非管理员规则不变（未登录 / 无空间）', () => {
  assert.equal(
    resolveAccessRedirect(SESSION_STATUS.UNAUTHENTICATED).url,
    '/pages/profile/profile?guide=login',
  )
  assert.equal(
    resolveAccessRedirect(SESSION_STATUS.AUTHENTICATED_WITHOUT_SPACE).url,
    '/pages/profile/profile?guide=space',
  )
  assert.equal(
    resolveAccessRedirect(SESSION_STATUS.AUTHENTICATED_WITH_SPACE).url,
    '/pages/profile/profile?guide=space',
  )
})

// ============================ 入口显隐的纯函数 + 页面源码断言 ============================

const profileWxml = readFileSync(new URL('../miniprogram/pages/profile/profile.wxml', import.meta.url), 'utf8')
const profileJs = readFileSync(new URL('../miniprogram/pages/profile/profile.js', import.meta.url), 'utf8')

test('profile 源码：管理控制台入口区由 adminEntryVisible 条件渲染，四个入口走唯一入口定义', () => {
  assert.match(profileWxml, /<block wx:if="\{\{adminEntryVisible\}\}">/)
  assert.match(profileWxml, /ADMIN CONSOLE/)
  assert.match(profileWxml, /管理控制台/)
  assert.match(profileWxml, /wx:for="\{\{adminEntries\}\}"/)
  assert.match(profileWxml, /bindtap="onOpenAdminEntry"/)
  assert.match(profileWxml, /data-id="\{\{item\.id\}\}"/)
  // wx:for 与 wx:if 不同节点：wx:if 在 block 上，wx:for 在 button 上。
  assert.doesNotMatch(profileWxml, /<button[^>]*wx:if[^>]*wx:for/)
  assert.doesNotMatch(profileWxml, /<button[^>]*wx:for[^>]*wx:if/)
  // 事件处理函数在页面脚本里存在。
  assert.match(profileJs, /onOpenAdminEntry\(\s*event\s*\)\s*\{/)
  // 数据层使用唯一入口定义，而不是在 profile 里另写一份清单。
  assert.match(profileJs, /require\('\.\.\/\.\.\/utils\/admin-access'\)/)
  assert.match(profileJs, /adminEntries:\s*ADMIN_ENTRIES/)
  assert.match(profileJs, /adminEntryVisible:/)
  // 原有四个快捷入口保持不变（四个 settings-row action-row）。
  assert.equal((profileWxml.match(/class="settings-row action-row[^"]*"/g) || []).length, 4)
})

test('profile 源码：guide=admin 有可展示的提示文案，并复用 GUIDE_NOTICES 机制', () => {
  assert.match(profileJs, /admin:\s*'该页面仅平台管理员可访问'/)
  assert.match(profileJs, /guide === 'admin'/)
})

// ============================ admin-format 展示工具（纯函数） ============================

const adminFormat = await import('../miniprogram/utils/admin-format.js')

test('admin-format：数字千分位、空值 —、百分比与大数简写', () => {
  assert.equal(adminFormat.EMPTY_VALUE, '—')
  assert.equal(adminFormat.formatAdminNumber(1234567), '1,234,567')
  assert.equal(adminFormat.formatAdminNumber('1234.5', 1), '1,234.5')
  assert.equal(adminFormat.formatAdminNumber(null), '—')
  assert.equal(adminFormat.formatAdminNumber(undefined), '—')
  assert.equal(adminFormat.formatAdminNumber('abc'), '—')
  assert.equal(adminFormat.formatAdminPercent(12.5), '12.5%')
  assert.equal(adminFormat.formatAdminPercent(50), '50%')
  assert.equal(adminFormat.formatAdminPercent(null), '—')
  assert.equal(adminFormat.formatAdminCountShort(12345), '1.23 万')
  assert.equal(adminFormat.formatAdminCountShort(999), '999')
  assert.equal(adminFormat.formatAdminText('  你好 '), '你好')
  assert.equal(adminFormat.formatAdminText(''), '—')
  assert.equal(adminFormat.formatAdminText(null), '—')
})

test('admin-format：ISO 日期 / 日期时间显示，空值 / 无效为 —', () => {
  assert.equal(adminFormat.formatAdminDate('2026-01-02T03:04:05+08:00'), '2026-01-02')
  assert.equal(adminFormat.formatAdminDate('2026-01-02 03:04:05'), '2026-01-02')
  assert.equal(adminFormat.formatAdminDate(''), '—')
  assert.equal(adminFormat.formatAdminDate('not-a-date'), '—')
  assert.match(adminFormat.formatAdminDateTime('2026-01-02T03:04:05+08:00'), /^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}$/)
  assert.equal(adminFormat.formatAdminDateTime(null), '—')
  assert.equal(adminFormat.formatAdminDateRange('2026-01-01', '2026-01-07'), '2026-01-01 至 2026-01-07')
  assert.equal(adminFormat.formatAdminDateRange('2026-01-01', ''), '2026-01-01')
  assert.equal(adminFormat.formatAdminDateRange('', ''), '—')
})

test('admin-format：变化率方向 / 文案与客户端类型 / 请求方法标签', () => {
  assert.equal(adminFormat.adminChangeDirection(12), 'up')
  assert.equal(adminFormat.adminChangeDirection(-3), 'down')
  assert.equal(adminFormat.adminChangeDirection(0), 'flat')
  assert.equal(adminFormat.adminChangeDirection(null), 'none')
  assert.equal(adminFormat.formatAdminChangeRate(12.5), '+12.5%')
  assert.equal(adminFormat.formatAdminChangeRate(-3), '-3%')
  assert.equal(adminFormat.formatAdminChangeRate(0), '持平')
  assert.equal(adminFormat.formatAdminChangeRate(null), '—')
  assert.equal(adminFormat.formatAdminClientType('web'), 'Web端')
  assert.equal(adminFormat.formatAdminClientType('miniprogram'), '微信小程序端')
  assert.equal(adminFormat.formatAdminClientType(''), '未知')
  assert.equal(adminFormat.formatAdminHttpMethod('post'), 'POST')
  assert.equal(adminFormat.formatAdminHttpMethod(''), '—')
  assert.equal(adminFormat.isAdminSuccessHttpStatus(200), true)
  assert.equal(adminFormat.isAdminSuccessHttpStatus(302), true)
  assert.equal(adminFormat.isAdminSuccessHttpStatus(500), false)
  const up = adminFormat.describeAdminComparison(12, 100)
  assert.equal(up.direction, 'up')
  assert.match(up.text, /增加/)
})

test('admin-format：describeAdminError 保留 ApiError 文案，401/403/网络错误给明确语义', () => {
  assert.equal(adminFormat.describeAdminError({ statusCode: 403, message: 'x' }), '没有权限执行该操作')
  assert.equal(adminFormat.describeAdminError({ statusCode: 401, message: 'x' }), '登录已失效，请重新登录')
  assert.equal(adminFormat.describeAdminError({ errorCode: '20002', message: 'x' }), '登录已失效，请重新登录')
  assert.equal(
    adminFormat.describeAdminError({ statusCode: 500, message: '审核提交不存在', errorCode: '40400' }),
    '审核提交不存在',
  )
  assert.equal(adminFormat.describeAdminError({ isNetworkError: true }), '网络异常，请检查网络后重试')
  assert.equal(adminFormat.describeAdminError(null, '自定义兜底'), '自定义兜底')
  assert.equal(adminFormat.describeAdminError({}), '操作失败，请稍后重试')
})
