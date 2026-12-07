const { getStoredAuth, updateStoredProfile } = require('../../utils/auth')
const { post, uploadFile } = require('../../utils/request')

// 与 Web / 后端一致：4-20 位 ASCII 字母、数字或下划线，且至少包含一个英文字母。
const USERNAME_PATTERN = /^(?=.*[A-Za-z])[A-Za-z0-9_]{4,20}$/
const USERNAME_RULE_MESSAGE = '用户名需为 4-20 位英文字母、数字或下划线，且至少包含一个英文字母'
const KEYBOARD_MIN_SCROLL_HEIGHT = 160
const MAX_EMAIL_LENGTH = 128
const EMAIL_PATTERN = /^[A-Za-z0-9!#$%&'*+/=?^_`{|}~.-]+@[A-Za-z0-9-]+(\.[A-Za-z0-9-]+)*\.[A-Za-z]{2,}$/
const CODE_LENGTH = 6
const RESEND_SECONDS = 60

function getInitial(value) {
  const normalized = String(value || '').trim()
  return normalized ? normalized.slice(0, 1).toUpperCase() : 'A'
}

function getErrorMessage(error) {
  return error instanceof Error && error.message ? error.message : '暂时无法连接服务'
}

/** 与后端一致的邮箱规范化：trim + 小写。 */
function normalizeEmail(value) {
  const trimmed = String(value || '').trim()
  return trimmed ? trimmed.toLowerCase() : ''
}

function isValidEmail(value) {
  const email = normalizeEmail(value)
  if (!email || email.length > MAX_EMAIL_LENGTH) return false
  if (email.indexOf('..') !== -1 || email.charAt(0) === '.' || email.charAt(email.length - 1) === '.') return false
  if (email.indexOf('.@') !== -1 || email.indexOf('@.') !== -1) return false
  return EMAIL_PATTERN.test(email)
}

function formatUsernameChangeAvailableAt(value) {
  if (!value) return ''
  const text = String(value)
  const dateParts = text.slice(0, 10).split('-')
  if (dateParts.length !== 3) return text
  const year = Number(dateParts[0])
  const month = Number(dateParts[1])
  const day = Number(dateParts[2])
  if (![year, month, day].every(Number.isInteger)) return text.slice(0, 10)
  const displayDate = new Date(year, month - 1, day)
  displayDate.setDate(displayDate.getDate() + 1)
  const displayMonth = String(displayDate.getMonth() + 1).padStart(2, '0')
  const displayDay = String(displayDate.getDate()).padStart(2, '0')
  return `${displayDate.getFullYear()}年${displayMonth}月${displayDay}日`
}

Page({
  data: {
    saving: false,
    avatarUploading: false,
    originalUsername: '',
    usernameChangeAvailableAt: '',
    usernameChangeAvailableAtText: '',
    usernameChangeLocked: false,
    avatarError: false,
    initial: 'A',
    form: {
      username: '',
      displayName: '',
      avatar: '',
    },
    /** 已绑定邮箱，只来自服务端资料，不缓存验证码。 */
    boundEmail: '',
    emailEditing: false,
    /** BIND：绑定或更换；CLEAR：清除已绑定邮箱。 */
    emailScene: 'BIND',
    emailForm: {
      email: '',
      code: '',
    },
    emailSaving: false,
    emailCodeSending: false,
    emailCountdown: 0,
    emailError: '',
    emailNotice: '',
    /** 键盘高度与内部 scroll-view 的像素高度；0 表示恢复 flex 布局。 */
    keyboardHeight: 0,
    scrollHeight: 0,
    scrollIntoView: '',
  },

  onLoad() {
    this.baseScrollHeight = 0
    this.activeEmailField = ''
    this.initKeyboardSupport()
    this.loadProfile()
  },

  onReady() {
    // 键盘弹出前先量出 scroll-view 的实际可视高度，键盘出现后按差值收缩。
    this.measureScrollViewport()
  },

  onUnload() {
    this.teardownKeyboardSupport()
    this.stopEmailCountdown()
    // 验证码不留在页面状态里。
    this.setData({ 'emailForm.code': '' })
  },

  /* ===================== 键盘与滚动补偿 ===================== */

  initKeyboardSupport() {
    this.keyboardHandler = (event) => {
      this.handleKeyboardHeight(event && event.height)
    }
    if (typeof wx.onKeyboardHeightChange === 'function') {
      wx.onKeyboardHeightChange(this.keyboardHandler)
      this.keyboardListening = true
    }
    this.windowResizeHandler = () => {
      this.baseScrollHeight = 0
      this.measureScrollViewport()
    }
    if (typeof wx.onWindowResize === 'function') {
      wx.onWindowResize(this.windowResizeHandler)
      this.windowResizeListening = true
    }
  },

  teardownKeyboardSupport() {
    if (this.keyboardListening && typeof wx.offKeyboardHeightChange === 'function') {
      wx.offKeyboardHeightChange(this.keyboardHandler)
    }
    if (this.windowResizeListening && typeof wx.offWindowResize === 'function') {
      wx.offWindowResize(this.windowResizeHandler)
    }
    this.keyboardListening = false
    this.windowResizeListening = false
    this.keyboardHandler = null
    this.windowResizeHandler = null
  },

  getWindowHeight() {
    if (typeof wx.getWindowInfo === 'function') {
      const info = wx.getWindowInfo()
      if (info && info.windowHeight) return info.windowHeight
    }
    if (typeof wx.getSystemInfoSync === 'function') {
      const info = wx.getSystemInfoSync()
      if (info && info.windowHeight) return info.windowHeight
    }
    return 0
  },

  measureScrollViewport() {
    if (typeof wx.createSelectorQuery !== 'function') {
      this.baseScrollHeight = this.getWindowHeight()
      return
    }
    try {
      wx.createSelectorQuery()
        .select('.page-scroll')
        .boundingClientRect((rect) => {
          if (rect && rect.height > 0) {
            this.baseScrollHeight = rect.height
            if (this.data.keyboardHeight > 0) {
              // 窗口尺寸变化后按新的基准高度重新计算，避免内容继续被键盘遮挡。
              this.applyKeyboardLayout(this.data.keyboardHeight)
            }
          }
        })
        .exec()
    } catch (error) {
      this.baseScrollHeight = this.getWindowHeight()
    }
  },

  handleKeyboardHeight(height) {
    const nextHeight = Math.max(0, Number(height) || 0)
    // 同一个键盘高度可能重复触发，忽略相同值避免反复滚动。
    if (nextHeight === this.data.keyboardHeight) return
    this.applyKeyboardLayout(nextHeight)
  },

  applyKeyboardLayout(keyboardHeight) {
    let scrollHeight = 0
    if (keyboardHeight > 0) {
      const baseHeight = this.baseScrollHeight || this.getWindowHeight()
      if (baseHeight > 0) {
        // 只收缩内部滚动区域；页面本身仍由 disableScroll 固定，不产生双重视口位移。
        scrollHeight = Math.max(KEYBOARD_MIN_SCROLL_HEIGHT, baseHeight - keyboardHeight)
      }
    }
    this.setData({ keyboardHeight, scrollHeight }, () => {
      if (keyboardHeight > 0) {
        this.scrollEmailIntoView()
      } else {
        this.setData({ scrollIntoView: '' })
      }
    })
  },

  getEmailScrollTarget() {
    return this.activeEmailField === 'code' ? 'email-code-row' : 'email-editor'
  },

  scrollEmailIntoView() {
    if (!this.data.emailEditing) return
    // 先清空再设置，保证连续聚焦同一行时也能重新触发滚动。
    this.setData({ scrollIntoView: '' }, () => {
      this.setData({ scrollIntoView: this.getEmailScrollTarget() })
    })
  },

  onEmailFieldFocus(event) {
    const field = event && event.currentTarget && event.currentTarget.dataset
      ? event.currentTarget.dataset.field
      : ''
    this.activeEmailField = field || ''
    this.scrollEmailIntoView()
  },

  onEmailFieldBlur(event) {
    const field = event && event.currentTarget && event.currentTarget.dataset
      ? event.currentTarget.dataset.field
      : ''
    if (!field || field === this.activeEmailField) {
      this.activeEmailField = ''
      this.setData({ scrollIntoView: '' })
    }
  },

  async loadProfile() {
    const stored = getStoredAuth()
    this.applyProfile(stored)
    try {
      const profile = await post('/user/profile')
      this.applyProfile(profile || {})
    } catch (error) {
      wx.showToast({ title: getErrorMessage(error), icon: 'none' })
    }
  },

  applyProfile(profile = {}) {
    const stored = getStoredAuth()
    const next = {
      username: typeof profile.username === 'string' ? profile.username : stored.username,
      displayName: typeof profile.displayName === 'string' ? profile.displayName : stored.displayName,
      avatar: typeof profile.avatar === 'string' ? profile.avatar : stored.avatar,
    }
    const usernameChangeAvailableAt = typeof profile.usernameChangeAvailableAt === 'string'
      ? profile.usernameChangeAvailableAt
      : ''
    const boundEmail = Object.prototype.hasOwnProperty.call(profile, 'email')
      ? normalizeEmail(profile.email)
      : normalizeEmail(stored.email)
    this.setData({
      form: next,
      originalUsername: next.username,
      usernameChangeAvailableAt,
      usernameChangeAvailableAtText: formatUsernameChangeAvailableAt(usernameChangeAvailableAt),
      usernameChangeLocked: this.isUsernameChangeLocked(usernameChangeAvailableAt),
      initial: getInitial(next.displayName),
      avatarError: false,
      boundEmail,
    })
  },

  isUsernameChangeLocked(availableAt) {
    const timestamp = Date.parse(String(availableAt || '').replace(' ', 'T'))
    return Number.isFinite(timestamp) && Date.now() < timestamp
  },

  onInput(event) {
    const field = event && event.currentTarget && event.currentTarget.dataset
      ? event.currentTarget.dataset.field
      : ''
    if (!field) return
    this.setData({ [`form.${field}`]: event.detail.value || '' })
  },

  onAvatarError() {
    this.setData({ avatarError: true })
  },

  async onChooseAvatar(event) {
    const filePath = event && event.detail && event.detail.avatarUrl
    if (!filePath || this.data.avatarUploading) return
    this.setData({ avatarUploading: true, avatarError: false })
    wx.showLoading({ title: '上传头像', mask: true })
    try {
      const profile = await uploadFile('/user/profile/avatar', filePath)
      const auth = updateStoredProfile(profile || {})
      this.applyProfile(profile || auth)
      wx.showToast({ title: '头像已更新', icon: 'success' })
    } catch (error) {
      wx.showToast({ title: getErrorMessage(error), icon: 'none' })
    } finally {
      wx.hideLoading()
      this.setData({ avatarUploading: false })
    }
  },

  async onSave(event) {
    if (this.data.saving) return
    // Use the form submission snapshot for nickname input. WeChat may run
    // nickname safety checks asynchronously after blur and clear the input.
    const submitted = event && event.detail && event.detail.value
      ? event.detail.value
      : {}
    const form = this.data.form
    const username = String(
      Object.prototype.hasOwnProperty.call(submitted, 'username')
        ? submitted.username
        : form.username || '',
    )
    const displayName = String(
      Object.prototype.hasOwnProperty.call(submitted, 'displayName')
        ? submitted.displayName
        : form.displayName || '',
    ).trim()
    const usernameChanged = username !== this.data.originalUsername
    // 只有实际修改用户名时才套用新规则；保留旧用户名的账号仍可修改昵称。
    if (usernameChanged && !USERNAME_PATTERN.test(username)) {
      wx.showToast({ title: USERNAME_RULE_MESSAGE, icon: 'none' })
      return
    }
    if (usernameChanged && this.isUsernameChangeLocked(this.data.usernameChangeAvailableAt)) {
      wx.showToast({ title: '用户名修改后 30 天内不能再次修改', icon: 'none' })
      return
    }
    if (!displayName) {
      wx.showToast({ title: '请输入昵称', icon: 'none' })
      return
    }
    this.setData({ saving: true })
    try {
      const profile = await post('/user/profile/update', { username, displayName })
      const auth = updateStoredProfile(profile || { username, displayName })
      this.applyProfile(profile || auth)
      const app = getApp()
      if (app && app.globalData) app.globalData.auth = auth
      wx.showToast({ title: '资料已保存', icon: 'success' })
      setTimeout(() => wx.navigateBack({ delta: 1 }), 500)
    } catch (error) {
      wx.showToast({ title: getErrorMessage(error), icon: 'none' })
    } finally {
      this.setData({ saving: false })
    }
  },

  /* ===================== 邮箱 ===================== */

  openBindEmail() {
    this.activeEmailField = ''
    this.setData({
      emailEditing: true,
      emailScene: 'BIND',
      emailForm: { email: '', code: '' },
      emailError: '',
      emailNotice: '',
      emailCountdown: 0,
      scrollIntoView: '',
    })
    this.stopEmailCountdown()
  },

  openClearEmail() {
    if (!this.data.boundEmail) return
    this.activeEmailField = ''
    this.setData({
      emailEditing: true,
      emailScene: 'CLEAR',
      emailForm: { email: '', code: '' },
      emailError: '',
      emailNotice: '',
      emailCountdown: 0,
      scrollIntoView: '',
    })
    this.stopEmailCountdown()
  },

  closeEmailEditor() {
    if (this.data.emailSaving) return
    this.activeEmailField = ''
    this.stopEmailCountdown()
    this.setData({
      emailEditing: false,
      emailForm: { email: '', code: '' },
      emailError: '',
      emailNotice: '',
      emailCountdown: 0,
      scrollIntoView: '',
    })
  },

  onEmailInput(event) {
    const field = event && event.currentTarget && event.currentTarget.dataset
      ? event.currentTarget.dataset.field
      : ''
    if (!field) return
    this.setData({ [`emailForm.${field}`]: event.detail.value || '' })
  },

  stopEmailCountdown() {
    if (this.emailCountdownTimer) {
      clearInterval(this.emailCountdownTimer)
      this.emailCountdownTimer = null
    }
  },

  startEmailCountdown() {
    this.stopEmailCountdown()
    this.setData({ emailCountdown: RESEND_SECONDS })
    this.emailCountdownTimer = setInterval(() => {
      const next = this.data.emailCountdown - 1
      if (next <= 0) {
        this.stopEmailCountdown()
        this.setData({ emailCountdown: 0 })
        return
      }
      this.setData({ emailCountdown: next })
    }, 1000)
  },

  async onSendEmailCode() {
    if (this.data.emailCodeSending || this.data.emailCountdown > 0) return
    const scene = this.data.emailScene
    const email = scene === 'CLEAR' ? this.data.boundEmail : normalizeEmail(this.data.emailForm.email)
    if (scene === 'BIND' && !isValidEmail(email)) {
      this.setData({ emailError: '邮箱格式不正确，请检查后重试', emailNotice: '' })
      return
    }
    this.setData({ emailCodeSending: true, emailError: '', emailNotice: '' })
    try {
      // 清除时由服务端使用当前已绑定地址，不接受客户端指定邮箱。
      await post('/user/email/code/send', scene === 'CLEAR' ? { scene } : { scene, email })
      this.setData({
        emailNotice: scene === 'CLEAR' ? '验证码已发送到当前绑定邮箱' : '验证码已发送到新邮箱',
      })
      this.startEmailCountdown()
    } catch (error) {
      this.setData({ emailError: getErrorMessage(error) })
    } finally {
      this.setData({ emailCodeSending: false })
    }
  },

  async onConfirmEmail() {
    if (this.data.emailSaving) return
    const scene = this.data.emailScene
    const code = String(this.data.emailForm.code || '').trim()
    if (code.length !== CODE_LENGTH || !/^\d+$/.test(code)) {
      this.setData({ emailError: `验证码为 ${CODE_LENGTH} 位数字`, emailNotice: '' })
      return
    }
    const email = scene === 'CLEAR' ? this.data.boundEmail : normalizeEmail(this.data.emailForm.email)
    if (scene === 'BIND' && !isValidEmail(email)) {
      this.setData({ emailError: '邮箱格式不正确，请检查后重试', emailNotice: '' })
      return
    }
    this.setData({ emailSaving: true, emailError: '', emailNotice: '' })
    try {
      const profile = scene === 'CLEAR'
        ? await post('/user/email/clear', { code })
        : await post('/user/email/bind', { email, code })
      const auth = updateStoredProfile(profile || {})
      this.applyProfile(profile || auth)
      const app = getApp()
      if (app && app.globalData) app.globalData.auth = auth
      this.stopEmailCountdown()
      // 提交后立即清空验证码，不留在页面状态里。
      this.setData({
        emailEditing: false,
        emailForm: { email: '', code: '' },
        emailError: '',
        emailNotice: '',
        emailCountdown: 0,
      })
      wx.showToast({ title: scene === 'CLEAR' ? '邮箱已清除' : '邮箱已更新', icon: 'success' })
    } catch (error) {
      this.setData({ emailError: getErrorMessage(error) })
    } finally {
      this.setData({ emailSaving: false })
    }
  },
})
