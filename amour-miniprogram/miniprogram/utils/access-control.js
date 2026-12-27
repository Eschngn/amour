/**
 * 页面访问控制（路由守卫）。
 *
 * 隐藏 Tab 只能解决“看不见入口”，不能阻止深链、分享、扫码、通知、
 * 页面历史栈恢复等入口。这里把所有入口收敛到同一套检查：
 *
 * 1. `guardPage(status)`：页面 onLoad / attached / onShow 调用，返回是否放行；
 *    不放行时用 reLaunch 重建页面栈，避免用户从返回键回到受限页面。
 * 2. `createPageGuard(options)`：给 `Page()` / `Component()` 页面包一层守卫，
 *    业务页面只声明自己的访问级别，不再各写一份 if / else。
 * 3. `navigateWithGuard(...)` / `switchTabWithGuard(...)`：统一导航入口，
 *    跳转前先查权限，受限时给出创建 / 绑定提示并落到公开页。
 * 4. `redirectToGuidedProfile()`：受限页的统一落点：入口页（pages/index/index）
 *    安静改道到恋爱广场，其它页面回「我的」并用页面内提示条说明。
 *
 * 设计约定：
 * - 状态来自 utils/session-state（唯一状态源），本文件不重复请求接口；
 * - loading 状态下不放行受限页面，也不做跳转（等状态确认后由订阅回调再判断），
 *   避免启动瞬间把用户误踢回首页；
 * - 所有跳转都使用 reLaunch，确保受限页面不留在页面栈里。
 */
const {
  SESSION_STATUS,
  PAGE_ACCESS,
  PROFILE_ROUTE,
  PLAZA_ROUTE,
  LOGIN_ROUTE,
  SPACE_SETUP_ROUTE,
  SPACE_STUDIO_ROUTE,
  SPACE_REQUIRED_TOAST,
  ADMIN_REQUIRED_TOAST,
  SESSION_LOG_PREFIX,
} = require('./session-constants')
const {
  resolvePageAccess,
  canAccessPage,
  resolveAccessRedirect,
  normalizeRoute,
  LAUNCH_ENTRY_ROUTE,
  resolveEntryLandingRoute,
} = require('./session-rules')
const { isAdminRoute } = require('./admin-access')
const { buildSpaceSetupUrl } = require('./space-setup-route')
const {
  ensurePlazaSwitch,
  getPlazaSwitchEnabled,
  isPlazaSwitchLoaded,
  resolvePublicFallbackRoute,
} = require('./plaza-switch')

/**
 * 恋爱广场模块的公开页面。
 *
 * 总开关关闭时这些页面不再允许停留：深链 / 分享由页面自身的 onLoad 守卫改道，
 * 历史栈恢复与后台切回前台由全局守卫（bindSessionNavigationGuard）改道。
 */
const PLAZA_MODULE_ROUTES = [
  PLAZA_ROUTE,
  '/pages/plaza-detail/index',
  '/pages/plaza-story/plaza-story',
  '/pages/plaza-photo/plaza-photo',
].map(item => normalizeRoute(item))

/** 目标路由是否恋爱广场模块页面。 */
function isPlazaModuleRoute(route) {
  const normalized = normalizeRoute(route)
  return Boolean(normalized) && PLAZA_MODULE_ROUTES.indexOf(normalized) !== -1
}

/** 目标路由是否小程序冷启动入口页（app.json pages[0]）。 */
function isLaunchEntryRoute(route) {
  return normalizeRoute(route) === normalizeRoute(LAUNCH_ENTRY_ROUTE)
}

/** 从当前页面栈顶取路由（不含 query）。 */
function resolveCurrentRoute() {
  try {
    const pages = typeof getCurrentPages === 'function' ? getCurrentPages() : []
    const current = pages && pages.length ? pages[pages.length - 1] : null
    return current && typeof current.route === 'string' ? current.route : ''
  } catch (error) {
    return ''
  }
}

/** 统一跳转：reLaunch 清空页面栈，杜绝返回键回到受限页面。 */
function relaunch(url) {
  try {
    wx.reLaunch({
      url,
      fail() {
        // reLaunch 失败（极端情况）时退化为 switchTab 兜底，仍不保留受限页面。
        wx.switchTab({ url: resolvePublicFallbackRoute(), fail: () => undefined })
      },
    })
  } catch (error) {
    console.warn(`${SESSION_LOG_PREFIX} 跳转失败`, error)
  }
}

/** 轻提示：用现有 toast 机制，不新增弹窗组件。 */
function toast(title) {
  if (!title) return
  try {
    wx.showToast({ title, icon: 'none', duration: 1800 })
  } catch (error) {
    // 提示失败不影响跳转。
  }
}

/**
 * 受限页面的公开落点（纯选择，不跳转）。
 *
 * 为什么未登录 / 无空间的用户会被送到首页，以及为什么现在不再弹提示：
 * 1. app.json 的 pages[0] 是 pages/index/index（情侣空间首页），小程序的冷启动
 *    永远先打开它；而这一页是 SPACE 级页面，所以未绑定空间的用户一进小程序
 *    就先撞上守卫 —— 问题不在提示本身，而在「默认入口选错了页面」。
 * 2. 因此入口页被拦时不回「我的」+引导参数，而是安静改道到恋爱广场：
 *    广场是 PUBLIC 页面，落上去不会再触发守卫，也没有任何负向文案。
 * 3. 深链 / 分享 / 历史栈进入的其它受限页仍回「我的」（带 guide 参数），由
 *    「我的」用页面内引导说明，不再弹 toast。
 *
 * 管理员页面（ADMIN 级别）被拦截时不走「情侣空间」文案：已登录非管理员 / 状态异常
 * 回「我的」并带 guide=admin，由页面内提示条说明「仅平台管理员可访问」。
 *
 * @param {string} status
 * @param {{ route?: string, access?: string }} [options]
 * @returns {{ url: string, notice: string }}
 */
function resolveGuardedRedirect(status, options) {
  const route = options && options.route ? normalizeRoute(options.route) : ''
  const adminTarget = (options && options.access === PAGE_ACCESS.ADMIN) || isAdminRoute(route)
  const redirect = adminTarget
    ? resolveAccessRedirect(status, { access: PAGE_ACCESS.ADMIN })
    : resolveAccessRedirect(status)
  // 恋爱广场关闭：入口页与广场模块页面统一改落「我的」，且不带 guide 参数
  // （已有空间的用户不应该被误报「需要情侣空间」）。
  if (route && getPlazaSwitchEnabled() === false
    && (isLaunchEntryRoute(route) || isPlazaModuleRoute(route))) {
    return { url: PROFILE_ROUTE, notice: redirect.notice }
  }
  if (route && isLaunchEntryRoute(route)) {
    // 开关开启：入口页交给纯规则决定落点（非 with_space 状态 → 恋爱广场）；
    // 纯规则 resolveEntryLandingRoute 本身不感知开关，保持不变。
    const landingUrl = resolveEntryLandingRoute(status) || redirect.url
    return { url: landingUrl, notice: redirect.notice }
  }
  return redirect
}

/**
 * 受限页面拦截：跳转到公开落点。
 *
 * 默认静默：页面守卫（首屏 / 深链 / 历史栈恢复）不再弹任何提示；
 * 只有调用方显式传 silent:false（用户主动点击受限入口）才会 toast。
 *
 * @param {string} status 当前会话状态
 * @param {{ silent?: boolean, route?: string }} [options] silent=false 时才弹 toast
 */
function redirectToGuidedProfile(status, options) {
  const redirect = resolveGuardedRedirect(status, options)
  if (options && options.silent === false) toast(redirect.notice)
  relaunch(redirect.url)
  return redirect
}

/** 受限页面跳登录页（保留 redirect 参数，登录成功后由调用方决定回到哪里）。 */
function redirectToLogin(redirectPath) {
  const target = normalizeRoute(redirectPath)
  const query = target ? `?redirect=${encodeURIComponent(`/${target}`)}` : ''
  relaunch(`${LOGIN_ROUTE}${query}`)
}

/**
 * 页面访问检查。
 *
 * @param {string} [route] 页面路由；缺省时取当前页面栈顶
 * @param {{ silent?: boolean }} [options]
 * @returns {boolean} 是否放行
 */
function guardPage(route, options) {
  const target = normalizeRoute(route) || resolveCurrentRoute()
  if (!target) return true
  const access = resolvePageAccess(target)
  if (access === PAGE_ACCESS.PUBLIC) return true

  const session = require('./session-state')
  const snapshot = session.getSnapshot()

  // 状态未确认：先不放行也不跳转，由 ensureSessionReady() 完成后重新判断。
  if (snapshot.status === SESSION_STATUS.LOADING) return false

  // 恋爱广场关闭时，入口页（情侣空间首页）不再是冷启动落点：
  // 无论未登录、无空间还是已有空间，一进入小程序都应改落「我的」。
  if (isLaunchEntryRoute(target) && getPlazaSwitchEnabled() === false) {
    redirectToGuidedProfile(snapshot.status, Object.assign({}, options, { route: target }))
    return false
  }

  // 管理员资格读取 snapshot.auth（唯一状态源）：platformAdmin 撤销 / 退出登录 / ERROR
  // 都会在 refreshSession 的 applyState 通知后由 guardPage 与全局守卫重新判定。
  if (canAccessPage(access, snapshot.status, snapshot.auth)) return true

  // 未登录访问管理员页面：沿用登录跳转（保留 redirect，登录成功后回跳）。
  if ((access === PAGE_ACCESS.AUTH || access === PAGE_ACCESS.ADMIN)
    && snapshot.status === SESSION_STATUS.UNAUTHENTICATED) {
    redirectToLogin(target)
    return false
  }
  // 把目标路由带进去：入口页（情侣空间首页）会改道到公开广场而不是「我的」。
  redirectToGuidedProfile(snapshot.status, Object.assign({}, options, { route: target }))
  return false
}

/**
 * 等待状态确认后再做一次页面检查（页面 onLoad 的首选入口）。
 *
 * @param {string} [route]
 * @param {{ silent?: boolean }} [options]
 * @returns {Promise<boolean>}
 */
function guardPageReady(route, options) {
  const session = require('./session-state')
  const sessionReady = session.ensureSessionReady().catch(() => undefined)
  // 入口页冷启动落点由恋爱广场开关决定：必须等待开关结果再判断，
  // 防止开关请求较慢时按默认开启把未登录 / 无空间用户送进已关闭的广场。
  if (isLaunchEntryRoute(route)) {
    return Promise.all([sessionReady, ensurePlazaSwitch()])
      .then(() => guardPage(route, options))
  }
  return sessionReady.then(() => guardPage(route, options))
}

/**
 * 导航前权限检查（Tab 点击、页面跳转统一走这里）。
 *
 * @param {string} url 目标地址（可带 query）
 * @param {{ toastText?: string, silent?: boolean }} [options]
 * @returns {boolean} 是否可以导航
 */
function canNavigate(url, options) {
  const route = normalizeRoute(url)
  if (!route) return true
  const access = resolvePageAccess(route)
  if (access === PAGE_ACCESS.PUBLIC) return true

  const session = require('./session-state')
  const snapshot = session.getSnapshot()

  if (access === PAGE_ACCESS.ADMIN) {
    // 管理员页面：状态未确认时不放行、不弹提示、不跳转（等全局守卫在状态确认后处理）。
    if (snapshot.status === SESSION_STATUS.LOADING) return false
    if (canAccessPage(access, snapshot.status, snapshot.auth)) return true
    // 未登录：沿用登录跳转。
    if (snapshot.status === SESSION_STATUS.UNAUTHENTICATED) {
      redirectToLogin(route)
      return false
    }
    // 已登录但非管理员 / 状态异常：给出明确提示，回「我的」并带 guide=admin。
    const adminToast = !(options && options.silent === true)
    if (adminToast) toast(options && options.toastText ? options.toastText : ADMIN_REQUIRED_TOAST)
    redirectToGuidedProfile(snapshot.status, { silent: true, route })
    return false
  }

  if (canAccessPage(access, snapshot.status, snapshot.auth)) return true

  // 只在可以提示时弹一次 toast：redirectToGuidedProfile 自身不再重复提示。
  const shouldToast = !(options && options.silent === true)
  if (shouldToast) {
    toast(options && options.toastText ? options.toastText : SPACE_REQUIRED_TOAST)
  }
  redirectToGuidedProfile(snapshot.status, { silent: true, route })
  return false
}

/** 带守卫的普通跳转：不可达时落到「我的」并展示引导。 */
function navigateWithGuard(url, options) {
  if (!canNavigate(url, options)) return false
  try {
    wx.navigateTo({
      url,
      fail() {
        toast('暂时无法打开这个页面')
      },
    })
  } catch (error) {
    console.warn(`${SESSION_LOG_PREFIX} 跳转失败`, error)
    return false
  }
  return true
}

/** 带守卫的重定向：用于替换当前页面（详情页 → 列表页等）。 */
function redirectWithGuard(url, options) {
  if (!canNavigate(url, options)) return false
  try {
    wx.redirectTo({
      url,
      fail() {
        relaunch(resolvePublicFallbackRoute())
      },
    })
  } catch (error) {
    console.warn(`${SESSION_LOG_PREFIX} 重定向失败`, error)
    return false
  }
  return true
}

/**
 * 打开情侣空间页（创建 / 绑定 / 空间设置）。
 *
 * 入口统一走这里：先确认登录态，未登录先去登录，登录后回到本页。
 *
 * 三种入口：
 * - 'create'：进入后默认展开创建分区；
 * - 'bind'：进入后默认展开绑定分区；
 * - 'settings'：已有空间的用户进入「空间设置」，停留本页管理邀请 / 销毁等，
 *   不再被自动跳回情侣空间首页。
 *
 * @param {'create'|'bind'|'settings'|''} [action] 进入后默认展开的视图 / 分区
 * @returns {boolean} 是否已发起跳转
 */
function openSpaceSetup(action) {
  const session = require('./session-state')
  const snapshot = session.getSnapshot()
  if (snapshot.status === SESSION_STATUS.LOADING) {
    toast('正在确认登录状态，请稍候')
    return false
  }
  const url = buildSpaceSetupUrl(action)
  if (snapshot.status === SESSION_STATUS.UNAUTHENTICATED) {
    redirectToLogin(SPACE_SETUP_ROUTE)
    return true
  }
  try {
    wx.navigateTo({
      url,
      fail() {
        relaunch(url)
      },
    })
  } catch (error) {
    console.warn(`${SESSION_LOG_PREFIX} 打开情侣空间设置失败`, error)
    return false
  }
  return true
}

/**
 * 打开空间内容编辑工作台。
 *
 * 该页面属于「必须存在情侣空间」的页面：无空间 / 未登录时由统一守卫拦截，
 * 不在各个入口重复实现判断。
 *
 * @returns {boolean} 是否已发起跳转
 */
function openSpaceStudio() {
  return navigateWithGuard(SPACE_STUDIO_ROUTE)
}

/**
 * 全局导航守卫（应用启动时绑定一次）。
 *
 * 页面自身的 onLoad / attached 守卫覆盖了“进入页面”的路径；
 * 这里补上“停留期间状态变化”的路径：
 * - 用户在受限页面时 token 失效 / 被 401 清理；
 * - 用户在受限页面时退出登录；
 * - 从历史栈恢复到受限页面。
 *
 * 一旦全局状态不再允许当前页面，立即 reLaunch 到「我的」，不留残留页面。
 *
 * @returns {() => void} 取消订阅函数
 */
function bindSessionNavigationGuard() {
  const session = require('./session-state')
  if (typeof session.subscribe !== 'function') return () => undefined
  let redirecting = false
  const applyRedirect = (status, route) => {
    // 避免重入：跳转本身会切换页面栈，期间不再重复跳。
    redirecting = true
    // 静默改道：状态变化（token 失效 / 退出登录 / 历史栈恢复）不是用户主动
    // 点受限入口，弹「后才能使用」只会让用户困惑，因此不再 toast。
    redirectToGuidedProfile(status, { route })
    setTimeout(() => {
      redirecting = false
    }, 1000)
  }
  /** 当前停留在该路由时，是否必须离开。 */
  const mustLeave = (snapshot, route) => {
    // 总开关关闭：入口页（冷启动落点）与广场模块页面都不再可达。
    // 历史栈恢复、分享进入后又收到状态变化，都在这里统一收敛。
    if (getPlazaSwitchEnabled() === false
      && (isLaunchEntryRoute(route) || isPlazaModuleRoute(route))) {
      return true
    }
    const access = resolvePageAccess(route)
    if (access === PAGE_ACCESS.PUBLIC) return false
    // ADMIN 级别同样纳入检查（不是 PUBLIC）：退出登录、platformAdmin 变为 false、
    // 状态变为 ERROR 都会在这里把管理员页面 reLaunch 回安全页面。
    return !canAccessPage(access, snapshot.status, snapshot.auth)
  }
  /** 判定依赖总开关的路由：开关请求可能晚于会话状态返回，需要等一次再判定。 */
  const isSwitchSensitive = route => isLaunchEntryRoute(route) || isPlazaModuleRoute(route)
  return session.subscribe((snapshot) => {
    if (!snapshot || snapshot.status === SESSION_STATUS.LOADING) return
    if (redirecting) return
    const route = resolveCurrentRoute()
    if (!route) return
    if (!mustLeave(snapshot, route)) return
    // 开关尚未确认时不急着改道（默认开启可能放行已关闭的广场），
    // 等结果出来后再按最新会话状态重新判定。
    if (isSwitchSensitive(route) && !isPlazaSwitchLoaded()) {
      ensurePlazaSwitch().then(() => {
        if (redirecting) return
        const latest = session.getSnapshot()
        if (!latest || latest.status === SESSION_STATUS.LOADING) return
        if (!mustLeave(latest, route)) return
        applyRedirect(latest.status, route)
      }).catch(() => undefined)
      return
    }
    applyRedirect(snapshot.status, route)
  })
}

module.exports = {
  bindSessionNavigationGuard,
  guardPage,
  guardPageReady,
  canNavigate,
  navigateWithGuard,
  redirectWithGuard,
  redirectToGuidedProfile,
  resolveGuardedRedirect,
  redirectToLogin,
  openSpaceSetup,
  openSpaceStudio,
  resolveCurrentRoute,
}
