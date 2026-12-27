const {
  ensureWechatLogin,
  getStoredAuth,
  updateStoredProfile,
} = require('../../utils/auth')
const { encryptPassword } = require('../../utils/login-crypto')
const { post } = require('../../utils/request')
const { withComponentPageViewTracking } = require('../../utils/page-view-lifecycle')
const sessionState = require('../../utils/session-state')
const { SESSION_STATUS } = require('../../utils/session-constants')
const { resolvePublicFallbackRoute } = require('../../utils/plaza-switch')
const { isWaitingForPartner, deriveHasSpace } = require('../../utils/session-rules')
const { openSpaceSetup, openSpaceStudio, navigateWithGuard } = require('../../utils/access-control')
const { ADMIN_ENTRIES, findAdminEntry, hasAdminAccess } = require('../../utils/admin-access')

/**
 * 被守卫拦回「我的」时的页面内说明文案。
 *
 * 刻意不用「创建或绑定情侣空间后才能使用这个功能」这类负向措辞：
 * 用户可能只是点了一个还没来得及展示的入口，页面本身不会因此不可用。
 */
const GUIDE_NOTICES = {
  login: '登录后才能访问这个页面',
  space: '这个页面需要一个情侣空间，创建或绑定后就能回来',
  admin: '该页面仅平台管理员可访问',
}

function getInitial(value) {
  const normalized = String(value || '').trim()
  return normalized ? normalized.slice(0, 1).toUpperCase() : 'A'
}

function getErrorMessage(error) {
  return error instanceof Error && error.message
    ? error.message
    : '暂时无法连接登录服务'
}

/** 账号显示名：微信用户不为空的 username 之外统一展示「微信用户」。 */
function getAccountLabel(username) {
  const normalized = String(username || '').trim()
  return normalized && !normalized.startsWith('wx_') ? normalized : '微信用户'
}

/** 空间状态的展示文案（只在已登录但没有可用空间 / 状态异常时使用）。 */
function describeSpaceState(status, snapshot) {
  if (status === SESSION_STATUS.ERROR) {
    return {
      spaceStateTitle: '情侣空间状态暂时无法确认',
      spaceStateNote: snapshot.spaceError || snapshot.authError || '请检查网络后重试',
      spaceStateError: true,
    }
  }
  return {
    spaceStateTitle: '还没有情侣空间',
    spaceStateNote: '创建或绑定后，故事、相册、留言等功能会自动开启',
    spaceStateError: false,
  }
}

/** 空间信息摘要：已存在空间时用于展示名称与状态。 */
function describeSpace(space) {
  if (!deriveHasSpace(space)) return { spaceName: '', spaceSummary: '' }
  const name = String(space.spaceName || '').trim() || '我们的小空间'
  if (isWaitingForPartner(space)) {
    return { spaceName: name, spaceSummary: '等待另一半加入' }
  }
  const count = Number(space.memberCount)
  return {
    spaceName: name,
    spaceSummary: Number.isFinite(count) && count > 0 ? `${count} 位成员` : '成员信息暂不可用',
  }
}

/** 空间状态自动刷新的最小间隔：避免页面反复 show 时重复请求。 */
const SPACE_REFRESH_INTERVAL_MS = 10000

/** 密码弹窗跟随键盘过渡时的兜底时长与时长限制（ms）。 */
const PASSWORD_KEYBOARD_DEFAULT_DURATION = 250
const PASSWORD_KEYBOARD_MIN_DURATION = 80
const PASSWORD_KEYBOARD_MAX_DURATION = 400
const PASSWORD_KEYBOARD_EASING = 'cubic-bezier(0.22, 0.61, 0.36, 1)'
const PASSWORD_KEYBOARD_MIN_HEIGHT = 160

function resolvePasswordKeyboardDuration(duration) {
  const value = Number(duration)
  if (!Number.isFinite(value) || value <= 0) return PASSWORD_KEYBOARD_DEFAULT_DURATION
  return Math.min(
    PASSWORD_KEYBOARD_MAX_DURATION,
    Math.max(PASSWORD_KEYBOARD_MIN_DURATION, Math.round(value)),
  )
}

/** 与系统键盘动画保持同一时长与缓动，避免弹窗瞬移造成闪动。 */
function buildPasswordKeyboardTransition(duration) {
  const ms = resolvePasswordKeyboardDuration(duration)
  return `transform ${ms}ms ${PASSWORD_KEYBOARD_EASING}, max-height ${ms}ms ${PASSWORD_KEYBOARD_EASING}`
}

Component(withComponentPageViewTracking({
  data: {
    /* —— 会话状态（唯一来源：utils/session-state） —— */
    sessionStatus: SESSION_STATUS.LOADING,
    statusLoading: true,
    loggedIn: false,
    hasSpace: false,
    spaceName: '',
    spaceSummary: '',
    /** 登录 / 空间状态错误文案：为空表示没有错误 */
    sessionError: '',
    /** 引导区文案 */
    spaceStateTitle: '',
    spaceStateNote: '',
    spaceStateError: false,
    /** 从受限页面被拦截跳转过来时的提示 */
    guideNotice: '',
    /** 平台管理员标志（唯一来源：auth.platformAdmin === true 且会话已确认登录） */
    platformAdmin: false,
    /** 管理控制台入口区是否可见：仅已登录平台管理员可见 */
    adminEntryVisible: false,
    /** 管理控制台入口（唯一声明来自 utils/admin-access） */
    adminEntries: ADMIN_ENTRIES,

    /* —— 账号信息 —— */
    authenticating: false,
    loggingIn: false,
    loggingOut: false,
    loginError: '',
    username: '',
    displayName: '恋语间 用户',
    avatar: '',
    avatarError: false,
    initial: 'A',
    passwordSet: false,

    /* —— 密码面板 —— */
    passwordModalOpen: false,
    passwordSheetClosing: false,
    /** 面板位移，单位统一为 rpx；跟手时由 clientY 的 px 差值换算得到。 */
    passwordSheetOffset: 0,
    passwordSheetTransition: '',
    /** 遮罩透明度：拖动与退出时同步淡出。 */
    passwordSheetMaskOpacity: 1,
    passwordSheetMaskTransition: '',
    /** 键盘高度（px）：弹窗跟随键盘上移，避免输入框被遮挡。 */
    passwordKeyboardHeight: 0,
    /** 键盘弹出时弹窗可滚动区域的最大高度（px）；0 表示不限制。 */
    passwordSheetMaxHeight: 0,
    /** 当前聚焦输入框的滚动锚点，保证切换输入项时仍在键盘上方可见。 */
    passwordSheetScrollIntoView: '',
    passwordSaving: false,
    passwordForm: { current: '', next: '', confirm: '' },
  },

  lifetimes: {
    attached() {
      this.pageDisposed = false
      // 全局状态订阅：登录 / 退出 / 创建 / 绑定 / 401 都会立即反映到「我的」页面。
      this.unsubscribe = sessionState.subscribe(snapshot => this.applySession(snapshot))
      this.lastSpaceRefreshAt = 0
      this.consumeGuideFromOptions()
      this.bindPasswordKeyboardListener()
      sessionState.ensureSessionReady().catch(() => undefined)
    },

    detached() {
      this.pageDisposed = true
      if (typeof this.unsubscribe === 'function') this.unsubscribe()
      this.unsubscribe = undefined
      // 组件卸载时作废关闭定时器，避免旧动画在页面重建后关闭新面板。
      this.passwordSheetToken = (this.passwordSheetToken || 0) + 1
      this.passwordFocusScrollToken = (this.passwordFocusScrollToken || 0) + 1
      this.clearPasswordSheetTimer()
      this.passwordSheetTouchStartY = undefined
      this.unbindPasswordKeyboardListener()
    },
  },

  pageLifetimes: {
    show() {
      this.consumeGuideFromOptions()
      this.applyAuth(getStoredAuth())
      const snapshot = sessionState.getSnapshot()
      this.applySession(snapshot)
      // 从后台 / 其它页面回来时轻量刷新一次空间状态：写操作（创建、绑定、解绑）后
      // 全局状态已强制刷新，这里只兜底外部变化，并按间隔去重避免重复请求。
      if (snapshot.status === SESSION_STATUS.LOADING) {
        sessionState.ensureSessionReady().catch(() => undefined)
        return
      }
      const now = Date.now()
      if (now - (this.lastSpaceRefreshAt || 0) < SPACE_REFRESH_INTERVAL_MS) return
      this.lastSpaceRefreshAt = now
      sessionState.refreshSpaceStatus({ reason: 'profile:show' }).catch(() => undefined)
    },
  },

  methods: {
    /* ===================== 状态应用 ===================== */

    /**
     * 把全局状态映射成页面数据。
     *
     * 这里是「我的」页面唯一的判断入口：Tab 之外的引导、登录入口、错误重试
     * 全部由 sessionStatus 推导，不再各写一份 loggedIn / hasSpace 判断。
     */
    applySession(snapshot) {
      if (!snapshot || this.pageDisposed) return
      const status = snapshot.status
      const loading = status === SESSION_STATUS.LOADING
      const auth = snapshot.auth || getStoredAuth()
      const displayName = (auth && auth.displayName) || '恋语间 用户'
      const loggedIn = Boolean(auth && auth.token)
      const spaceLabels = describeSpace(snapshot.space)
      const hasSpace = status === SESSION_STATUS.AUTHENTICATED_WITH_SPACE
      const showSpaceGuide = !loading && !hasSpace
      const stateCopy = showSpaceGuide ? describeSpaceState(status, snapshot) : null

      const patch = {
        sessionStatus: status,
        statusLoading: loading,
        loggedIn,
        hasSpace,
        spaceName: spaceLabels.spaceName,
        spaceSummary: spaceLabels.spaceSummary,
        sessionError: status === SESSION_STATUS.ERROR
          ? (snapshot.spaceError || snapshot.authError || '')
          : '',
        username: (auth && auth.username) || '',
        displayName,
        avatar: (auth && auth.avatar) || '',
        avatarError: false,
        initial: getInitial(displayName),
        passwordSet: Boolean(auth && auth.passwordSet),
        // 仅已确认登录（非 loading / 未登录 / error）且 platformAdmin 严格为 true 才展示管理员入口。
        platformAdmin: hasAdminAccess(status, auth),
        adminEntryVisible: Boolean(loggedIn) && hasAdminAccess(status, auth),
      }
      if (!loggedIn) {
        // 掉线后关闭未完成的密码面板，避免重新登录时带着旧状态重新弹出。
        this.passwordSheetToken = (this.passwordSheetToken || 0) + 1
        this.clearPasswordSheetTimer()
        this.passwordSheetTouchStartY = undefined
        patch.passwordModalOpen = false
        patch.passwordSheetClosing = false
        patch.passwordSheetOffset = 0
        patch.passwordSheetTransition = ''
        patch.passwordSheetMaskOpacity = 1
        patch.passwordSheetMaskTransition = ''
        patch.passwordKeyboardHeight = 0
        patch.passwordSheetMaxHeight = 0
        patch.passwordSheetScrollIntoView = ''
        patch.passwordForm = { current: '', next: '', confirm: '' }
      }
      if (showSpaceGuide) {
        patch.spaceStateTitle = stateCopy.spaceStateTitle
        patch.spaceStateNote = stateCopy.spaceStateNote
        patch.spaceStateError = stateCopy.spaceStateError
      }
      this.setData(patch)
    },

    /**
     * 从页面 query 读取被拦截跳转的说明（guide=login / guide=space）。
     *
     * 这里只设置页面内的静默提示条（guideNotice，由 profile.wxml 渲染），
     * 不再弹 toast：「我的」页面本身已经按状态展示登录卡 / 创建绑定引导卡，
     * 再叠一条「创建或绑定情侣空间后才能使用这个功能」只会像是误报。
     */
    consumeGuideFromOptions() {
      let guide = ''
      try {
        const pages = getCurrentPages()
        const current = pages && pages.length ? pages[pages.length - 1] : null
        guide = current && current.options && typeof current.options.guide === 'string'
          ? current.options.guide
          : ''
      } catch (error) {
        guide = ''
      }
      if (!guide || guide === this.lastGuide) return
      this.lastGuide = guide
      const notice = guide === 'login'
        ? GUIDE_NOTICES.login
        : (guide === 'admin' ? GUIDE_NOTICES.admin : GUIDE_NOTICES.space)
      this.setData({ guideNotice: notice })
      // 提示只展示一次：清掉 query，避免返回时重复展示。
      try {
        const pages = getCurrentPages()
        const current = pages && pages.length ? pages[pages.length - 1] : null
        if (current && current.options) current.options.guide = ''
      } catch (error) {
        // 清理失败不影响功能。
      }
    },

    /* ===================== 登录 ===================== */

    /** 微信登录入口：登录成功后自动查询情侣空间状态并更新 Tab。 */
    async onLogin() {
      if (this.data.loggingIn || this.data.authenticating) return
      this.setData({ loggingIn: true, authenticating: true, loginError: '' })
      try {
        const session = await ensureWechatLogin({ force: true })
        const snapshot = await sessionState.notifyLoginSuccess(session)
        if (this.pageDisposed) return
        this.setData({ loggingIn: false, authenticating: false })
        if (snapshot.status === SESSION_STATUS.AUTHENTICATED_WITH_SPACE) {
          wx.showToast({ title: '登录成功，已恢复完整功能', icon: 'success', duration: 1500 })
          return
        }
        if (snapshot.status === SESSION_STATUS.AUTHENTICATED_WITHOUT_SPACE) {
          wx.showToast({ title: '登录成功，先创建情侣空间吧', icon: 'none', duration: 1800 })
          return
        }
        // 登录成功但状态确认失败：留在本页展示错误与重试，不假装成功。
        this.setData({ loginError: snapshot.authError || snapshot.spaceError || '登录状态确认失败' })
      } catch (error) {
        if (this.pageDisposed) return
        this.setData({
          loggingIn: false,
          authenticating: false,
          loginError: getErrorMessage(error),
        })
      }
    },

    /** 重试：未登录时重新登录，已登录时重新确认情侣空间状态。 */
    async onRetrySession() {
      if (this.data.authenticating) return
      const snapshot = sessionState.getSnapshot()
      if (snapshot.status === SESSION_STATUS.UNAUTHENTICATED) {
        this.onLogin()
        return
      }
      this.setData({ authenticating: true, loginError: '' })
      try {
        const next = await sessionState.refreshSession({ force: true, reason: 'profile:retry' })
        if (this.pageDisposed) return
        this.setData({ authenticating: false })
        if (next.status === SESSION_STATUS.ERROR) {
          this.setData({ loginError: next.spaceError || next.authError || '情侣空间状态仍未确认' })
        }
      } catch (error) {
        if (this.pageDisposed) return
        this.setData({ authenticating: false, loginError: getErrorMessage(error) })
      }
    },

    /* ===================== 情侣空间入口 ===================== */

    /** 创建情侣空间：统一走 access-control，先过登录态与页面权限检查。 */
    onCreateSpace() {
      if (this.data.authenticating) return
      openSpaceSetup('create')
    },

    /** 绑定 / 加入情侣空间。 */
    onBindSpace() {
      if (this.data.authenticating) return
      openSpaceSetup('bind')
    },

    /** 已有空间时进入情侣空间首页（会先确认当前状态）。 */
    onOpenSpace() {
      if (!this.data.hasSpace) return
      wx.reLaunch({
        url: '/pages/index/index',
        fail: () => wx.showToast({ title: '暂时无法打开情侣空间', icon: 'none' }),
      })
    },

    /**
     * 已有空间时进入「空间设置」。
     *
     * 统一走 access-control 的 openSpaceSetup('settings')：未登录时由它先重定向登录页，
     * 登录后回跳；导航与失败兜底也不在本页重复实现。
     */
    onOpenSpaceSettings() {
      if (this.data.authenticating) return
      openSpaceSetup('settings')
    },

    /** 已有空间时进入内容编辑工作台（首页 / 故事 / 留言 / 相册 / 纪念日）。 */
    onOpenSpaceStudio() {
      if (this.data.authenticating) return
      openSpaceStudio()
    },

    /**
     * 管理控制台入口点击：按入口 id 查找唯一入口定义，再走带守卫的跳转。
     *
     * 守卫会再次确认管理员资格（canNavigate），即使入口区因状态滞后一度可见，
     * 非管理员也不会真正进入管理员页面。
     */
    onOpenAdminEntry(event) {
      if (this.data.authenticating) return
      if (!this.data.adminEntryVisible) return
      const dataset = (event && event.currentTarget && event.currentTarget.dataset) || {}
      const entry = findAdminEntry(dataset.id)
      if (!entry) return
      navigateWithGuard(entry.route)
    },

    /* ===================== 账号资料 ===================== */

    applyAuth(auth = {}) {
      const displayName = auth.displayName || '恋语间 用户'
      this.setData({
        username: auth.username || '',
        displayName,
        avatar: auth.avatar || '',
        avatarError: false,
        initial: getInitial(displayName),
        passwordSet: Boolean(auth.passwordSet),
      })
    },

    /** 账号摘要点击：已登录进资料编辑，未登录直接发起登录。 */
    onAccountTap() {
      if (this.data.authenticating) return
      if (!this.data.loggedIn) {
        this.onLogin()
        return
      }
      this.openProfileEditor()
    },

    openProfileEditor() {
      if (this.data.authenticating) return
      if (!this.data.loggedIn) {
        this.onLogin()
        return
      }
      wx.navigateTo({ url: '../profile-edit/profile-edit' })
    },

    onAvatarError() {
      if (this.data.avatar && !this.data.avatarError) this.setData({ avatarError: true })
    },

    /* ===================== 退出登录 ===================== */

    requestLogout() {
      if (!this.data.loggedIn || this.data.loggingOut) return
      wx.showModal({
        title: '退出登录',
        content: '退出后将无法查看情侣空间内的内容，确定退出吗？',
        confirmText: '退出',
        confirmColor: '#b85060',
        success: (result) => {
          if (result.confirm) this.logout()
        },
      })
    },

    /**
     * 退出登录：先请求登出接口（失败也继续本地清理），
     * 再通过全局状态源清空登录态与情侣空间缓存，最后 reLaunch 重建页面栈。
     */
    async logout() {
      if (this.data.loggingOut) return
      this.setData({ loggingOut: true })
      try {
        await require('../../utils/auth').logoutWechat()
      } catch (error) {
        // 服务端登出失败不影响本地清理：本地凭证已在 logoutWechat 中清除。
      }
      await sessionState.logoutSession()
      if (this.pageDisposed) return
      this.setData({ loggingOut: false, passwordModalOpen: false })
      wx.showToast({ title: '已退出登录', icon: 'success', duration: 1200 })
      // 重建页面栈：退出后不能通过返回键回到情侣空间相关页面。
      wx.reLaunch({
        url: '/pages/profile/profile',
        fail: () => wx.reLaunch({ url: resolvePublicFallbackRoute() }),
      })
    },

    /* ===================== 密码相关（保持原有行为） ===================== */

    clearPasswordSheetTimer() {
      if (this.passwordSheetCloseTimer) {
        clearTimeout(this.passwordSheetCloseTimer)
        this.passwordSheetCloseTimer = null
      }
    },

    /** 窗口宽度用于把 touch 的 px 位移换算成 rpx，保证位移与阈值单位一致。 */
    getPasswordSheetRpxRatio() {
      try {
        const info = typeof wx.getWindowInfo === 'function' ? wx.getWindowInfo() : wx.getSystemInfoSync()
        const width = Number(info && info.windowWidth)
        return width > 0 ? 750 / width : 2
      } catch (error) {
        return 2
      }
    },

    /** 窗口高度（px）：用于计算键盘弹出后弹窗可滚动区域的最大高度。 */
    getPasswordWindowHeight() {
      try {
        const info = typeof wx.getWindowInfo === 'function' ? wx.getWindowInfo() : wx.getSystemInfoSync()
        const height = Number(info && info.windowHeight)
        return height > 0 ? height : 0
      } catch (error) {
        return 0
      }
    },

    bindPasswordKeyboardListener() {
      if (this.passwordKeyboardListening) return
      if (typeof wx.onKeyboardHeightChange !== 'function') return
      this.passwordKeyboardHandler = event => this.onPasswordKeyboardHeightChange(event)
      wx.onKeyboardHeightChange(this.passwordKeyboardHandler)
      this.passwordKeyboardListening = true
    },

    unbindPasswordKeyboardListener() {
      if (this.passwordKeyboardListening
        && typeof wx.offKeyboardHeightChange === 'function'
        && this.passwordKeyboardHandler) {
        wx.offKeyboardHeightChange(this.passwordKeyboardHandler)
      }
      this.passwordKeyboardListening = false
      this.passwordKeyboardHandler = undefined
    },

    /**
     * 跟随键盘高度调整弹窗：
     * - 关闭输入框原生 adjust-position，弹窗通过 transform 上移，不改动遮罩布局；
     * - 过渡时长取键盘事件自带的 duration，让弹窗位移与系统键盘动画同步；
     * - 按可视高度收紧滚动区域，键盘弹出后可在弹窗内上下拖动查看所有输入项。
     */
    onPasswordKeyboardHeightChange(event) {
      if (!this.data.passwordModalOpen || this.data.passwordSheetClosing) return
      const height = Math.max(0, Math.round(Number(event && event.height) || 0))
      if (height === this.data.passwordKeyboardHeight) return
      const transition = buildPasswordKeyboardTransition(event && event.duration)
      const windowHeight = this.getPasswordWindowHeight()
      const patch = {
        passwordKeyboardHeight: height,
        passwordSheetTransition: transition,
      }
      if (windowHeight > 0) {
        // 键盘收起时回到完整窗口高度（而不是 0 / none），保证 max-height 也能平滑过渡。
        patch.passwordSheetMaxHeight = height > 0
          ? Math.max(PASSWORD_KEYBOARD_MIN_HEIGHT, windowHeight - height)
          : windowHeight
      } else if (height === 0) {
        patch.passwordSheetMaxHeight = 0
      }
      if (height === 0) patch.passwordSheetScrollIntoView = ''
      this.setData(patch)
    },

    /**
     * 输入框聚焦：仅当输入项超出滚动区域时才定位，且避免重复清空 / 写入锚点。
     *
     * 点击输入框时焦点事件会先于键盘动画触发，若每次都强制 scroll-into-view，
     * scroll-view 会立即跳位并叠加键盘位移形成闪动；这里先测量可视区域，
     * 已在视口内的输入项不做任何渲染更新，快速连续点击时用序号丢弃过期回调。
     */
    onPasswordFieldFocus(event) {
      const field = event && event.currentTarget && event.currentTarget.dataset
        ? event.currentTarget.dataset.field
        : ''
      if (!field || !this.data.passwordModalOpen || this.data.passwordSheetClosing) return
      const target = `password-field-${field}`
      if (this.data.passwordSheetScrollIntoView === target) return
      this.scrollPasswordFieldIntoViewIfNeeded(target)
    },

    scrollPasswordFieldIntoViewIfNeeded(target) {
      if (!target || !this.data.passwordModalOpen || this.data.passwordSheetClosing) return
      if (typeof wx.createSelectorQuery !== 'function') {
        if (this.data.passwordSheetScrollIntoView !== target) {
          this.setData({ passwordSheetScrollIntoView: target })
        }
        return
      }
      const token = (this.passwordFocusScrollToken || 0) + 1
      this.passwordFocusScrollToken = token
      try {
        const query = wx.createSelectorQuery()
        query.select('.password-sheet-scroll').boundingClientRect()
        query.select(`#${target}`).boundingClientRect()
        query.exec((rects) => {
          if (token !== this.passwordFocusScrollToken || this.pageDisposed) return
          if (!this.data.passwordModalOpen || this.data.passwordSheetClosing) return
          const container = rects && rects[0]
          const field = rects && rects[1]
          if (!container || !field) return
          const containerTop = Number(container.top)
          const containerBottom = Number(container.bottom)
          const fieldTop = Number(field.top)
          const fieldBottom = Number(field.bottom)
          if (![containerTop, containerBottom, fieldTop, fieldBottom].every(Number.isFinite)) return
          if (fieldTop >= containerTop - 1 && fieldBottom <= containerBottom + 1) return
          if (this.data.passwordSheetScrollIntoView === target) return
          this.setData({ passwordSheetScrollIntoView: target })
        })
      } catch (error) {
        // 测量失败时保持当前滚动位置，不影响输入与提交流程。
      }
    },

    openPasswordModal() {
      if (this.data.authenticating || !this.data.loggedIn) return
      // 作废旧关闭定时器：旧面板的退场动画不能关闭刚打开的新面板。
      this.passwordSheetToken = (this.passwordSheetToken || 0) + 1
      this.passwordFocusScrollToken = (this.passwordFocusScrollToken || 0) + 1
      this.clearPasswordSheetTimer()
      this.passwordSheetTouchStartY = undefined
      const windowHeight = this.getPasswordWindowHeight()
      this.setData({
        passwordModalOpen: true,
        passwordSheetClosing: false,
        passwordSheetOffset: 0,
        passwordSheetTransition: '',
        passwordSheetMaskOpacity: 1,
        passwordSheetMaskTransition: '',
        passwordKeyboardHeight: 0,
        passwordSheetMaxHeight: windowHeight > 0 ? windowHeight : 0,
        passwordSheetScrollIntoView: '',
        passwordForm: { current: '', next: '', confirm: '' },
      })
    },

    closePasswordModal() {
      if (this.data.passwordSaving || this.data.passwordSheetClosing) return
      const token = (this.passwordSheetToken || 0) + 1
      this.passwordSheetToken = token
      this.passwordSheetTouchStartY = undefined
      this.setData({
        passwordSheetClosing: true,
        passwordSheetOffset: 1000,
        passwordSheetTransition: 'transform 220ms ease-in',
        passwordSheetMaskOpacity: 0,
        passwordSheetMaskTransition: 'opacity 220ms ease-in',
      })
      // 等滑出动画结束后再卸载面板，避免直接消失。
      this.passwordSheetCloseTimer = setTimeout(() => {
        this.passwordSheetCloseTimer = null
        if (this.passwordSheetToken !== token || this.pageDisposed) return
        this.setData({
          passwordModalOpen: false,
          passwordSheetClosing: false,
          passwordSheetOffset: 0,
          passwordSheetTransition: '',
          passwordSheetMaskOpacity: 1,
          passwordSheetMaskTransition: '',
          passwordKeyboardHeight: 0,
          passwordSheetMaxHeight: 0,
          passwordSheetScrollIntoView: '',
          passwordForm: { current: '', next: '', confirm: '' },
        })
      }, 230)
    },

    stopPropagation() {},

    onSheetTouchStart(event) {
      if (this.data.passwordSaving || this.data.passwordSheetClosing) return
      const touch = event && event.touches && event.touches[0]
      if (!touch) return
      this.passwordSheetTouchStartY = touch.clientY
      this.passwordSheetRpxRatio = this.getPasswordSheetRpxRatio()
      this.setData({
        passwordSheetTransition: '',
        passwordSheetMaskTransition: '',
      })
    },

    onSheetTouchMove(event) {
      if (this.data.passwordSaving || this.data.passwordSheetClosing || this.passwordSheetTouchStartY === undefined) return
      const touch = event && event.touches && event.touches[0]
      if (!touch) return
      const ratio = this.passwordSheetRpxRatio || this.getPasswordSheetRpxRatio()
      // 只允许向下拖动；向上拖动保持 0，避免面板被拉出顶部。
      const offset = Math.max(0, Math.min(1000, Math.round((touch.clientY - this.passwordSheetTouchStartY) * ratio)))
      // 遮罩跟随面板位移淡出，拖到 420rpx 时完全透明。
      const maskOpacity = Math.max(0, Math.min(1, 1 - offset / 420))
      this.setData({
        passwordSheetOffset: offset,
        passwordSheetMaskOpacity: maskOpacity,
      })
    },

    /** 短距离、上滑与 touchcancel 统一回弹到关闭位置。 */
    reboundPasswordSheet() {
      this.passwordSheetTouchStartY = undefined
      this.setData({
        passwordSheetOffset: 0,
        passwordSheetTransition: 'transform 180ms ease-out',
        passwordSheetMaskOpacity: 1,
        passwordSheetMaskTransition: 'opacity 180ms ease-out',
      })
    },

    onSheetTouchEnd() {
      if (this.data.passwordSaving || this.data.passwordSheetClosing) return
      const startY = this.passwordSheetTouchStartY
      this.passwordSheetTouchStartY = undefined
      if (startY === undefined) return
      if (this.data.passwordSheetOffset >= 140) {
        this.closePasswordModal()
        return
      }
      this.reboundPasswordSheet()
    },

    onSheetTouchCancel() {
      if (this.data.passwordSaving || this.data.passwordSheetClosing) return
      if (this.passwordSheetTouchStartY === undefined) return
      this.reboundPasswordSheet()
    },

    onPasswordInput(event) {
      const field = event && event.currentTarget && event.currentTarget.dataset
        ? event.currentTarget.dataset.field
        : ''
      if (field) this.setData({ [`passwordForm.${field}`]: event.detail.value || '' })
    },

    async onPasswordSubmit() {
      if (this.data.passwordSaving) return
      const current = String(this.data.passwordForm.current || '')
      const next = String(this.data.passwordForm.next || '')
      const confirm = String(this.data.passwordForm.confirm || '')
      if (this.data.passwordSet && !current) return wx.showToast({ title: '请输入当前密码', icon: 'none' })
      if (next.length < 6 || next.length > 64) return wx.showToast({ title: '新密码需为 6-64 个字符', icon: 'none' })
      if (next !== confirm) return wx.showToast({ title: '两次输入的新密码不一致', icon: 'none' })
      if (this.data.passwordSet && current === next) return wx.showToast({ title: '新密码不能与当前密码相同', icon: 'none' })

      this.setData({ passwordSaving: true })
      const wasPasswordSet = this.data.passwordSet
      try {
        const tasks = [encryptPassword(next)]
        if (wasPasswordSet) tasks.push(encryptPassword(current))
        const encrypted = await Promise.all(tasks)
        const payload = {
          newChallengeId: encrypted[0].challengeId,
          encryptedNewPassword: encrypted[0].encryptedPassword,
        }
        if (encrypted[1]) {
          payload.currentChallengeId = encrypted[1].challengeId
          payload.encryptedCurrentPassword = encrypted[1].encryptedPassword
        }
        await post('/user/password/change', payload)
        updateStoredProfile({ passwordSet: true })
        this.passwordSheetToken = (this.passwordSheetToken || 0) + 1
        this.clearPasswordSheetTimer()
        this.passwordSheetTouchStartY = undefined
        this.setData({
          passwordSet: true,
          passwordModalOpen: false,
          passwordSheetClosing: false,
          passwordSheetOffset: 0,
          passwordSheetTransition: '',
          passwordSheetMaskOpacity: 1,
          passwordSheetMaskTransition: '',
          passwordKeyboardHeight: 0,
          passwordSheetMaxHeight: 0,
          passwordSheetScrollIntoView: '',
          passwordForm: { current: '', next: '', confirm: '' },
        })
        wx.showToast({ title: wasPasswordSet ? '密码已更新' : '密码已设置', icon: 'success' })
        await sessionState.refreshSession({ force: true, forceValidation: true, reason: 'profile:password-changed' })
      } catch (error) {
        wx.showToast({ title: getErrorMessage(error), icon: 'none' })
      } finally {
        this.setData({ passwordSaving: false })
      }
    },
  },
}, 'pages/profile/profile'))
