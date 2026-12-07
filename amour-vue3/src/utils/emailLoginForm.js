/**
 * 登录表单的纯逻辑：账号密码 / 邮箱验证码两种登录方式的校验、请求体拼装与验证码倒计时。
 *
 * 页面只负责渲染与调用，这里保持无副作用，便于用 node --test 直接覆盖表单行为。
 */

/** 页面顶部的两种登录方式，顺序即标签顺序；默认进入账号密码登录。 */
export const LOGIN_MODES = [
  { id: 'password', label: '账号密码登录' },
  { id: 'emailCode', label: '邮箱验证码登录' },
]

/** 与后端 EmailUtil 保持一致的格式与长度规则。 */
export const MAX_EMAIL_LENGTH = 128
export const EMAIL_PATTERN = /^[A-Za-z0-9!#$%&'*+/=?^_`{|}~.-]+@[A-Za-z0-9-]+(\.[A-Za-z0-9-]+)*\.[A-Za-z]{2,}$/

/**
 * 用户名规则：4-20 位 ASCII 英文字母、数字或下划线，且至少包含一个英文字母。
 *
 * 与小程序 profile-edit 页、后端 UserProfileServiceImpl 保持一致。
 * 旧用户名不受此规则约束，仍可正常登录与仅修改昵称。
 */
export const USERNAME_PATTERN = /^(?=.*[A-Za-z])[A-Za-z0-9_]{4,20}$/

/** 验证码位数。 */
export const CODE_LENGTH = 6
/** 验证码重发倒计时（秒），与后端重发冷却一致。 */
export const RESEND_SECONDS = 60

/** 各登录方式对应的接口地址。 */
export const LOGIN_ENDPOINTS = {
  username: '/login/userLogin',
  emailPassword: '/login/emailPasswordLogin',
  emailCode: '/login/emailCodeLogin',
}

/** 发送登录验证码的接口地址。 */
export const SEND_LOGIN_CODE_ENDPOINT = '/login/email/code/send'

/** 去掉首尾空白并统一小写，与后端规范化规则一致。 */
export function normalizeEmail(value) {
  const trimmed = String(value ?? '').trim()
  return trimmed ? trimmed.toLowerCase() : ''
}

/** 判断规范化后的邮箱是否可用。 */
export function isValidEmail(value) {
  const email = normalizeEmail(value)
  if (!email || email.length > MAX_EMAIL_LENGTH) return false
  if (email.includes('..') || email.startsWith('.') || email.endsWith('.')) return false
  if (email.includes('.@') || email.includes('@.')) return false
  return EMAIL_PATTERN.test(email)
}

/** 判断输入是否满足用户名规则；旧用户名不经过此函数改写。 */
export function isValidUsername(value) {
  return USERNAME_PATTERN.test(String(value ?? ''))
}

/** 账号框含 @ 时按邮箱处理，其余按原用户名处理（保留大小写）。 */
export function isEmailAccount(value) {
  return String(value ?? '').trim().includes('@')
}

/**
 * 根据登录方式与账号内容选择接口：
 * - 账号密码：含 @ 调用邮箱密码登录，否则调用原用户名登录；
 * - 邮箱验证码：调用验证码登录。
 */
export function resolveLoginEndpoint(mode, form = {}) {
  if (mode === 'password') {
    return isEmailAccount(form.account)
      ? LOGIN_ENDPOINTS.emailPassword
      : LOGIN_ENDPOINTS.username
  }
  if (mode === 'emailCode') return LOGIN_ENDPOINTS.emailCode
  // 兼容旧调用方，页面已不再展示单独的「用户名密码」「邮箱密码」入口。
  if (mode === 'username') return LOGIN_ENDPOINTS.username
  if (mode === 'emailPassword') return LOGIN_ENDPOINTS.emailPassword
  throw new Error('不支持的登录方式')
}

/**
 * 校验当前登录方式的表单。
 *
 * @returns {string} 可直接展示给用户的错误文案；通过校验时返回空串
 */
export function validateLoginForm(mode, form = {}) {
  const account = String(form.account ?? '').trim()
  const username = String(form.username ?? '').trim()
  const email = normalizeEmail(form.email)
  const password = String(form.password ?? '')
  const code = String(form.code ?? '').trim()

  if (mode === 'password') {
    if (!account) return '请输入账号。'
    if (account.includes('@') && !isValidEmail(account)) {
      return '邮箱格式不正确，请检查后重试。'
    }
    if (!password) return '请输入密码。'
    return ''
  }
  // 兼容旧调用方：单独的「用户名密码」入口只校验非空，用户名大小写不敏感，
  // 也不套用新用户名规则，避免历史账号无法登录。
  if (mode === 'username') {
    if (!username) return '请输入用户名。'
    if (!password) return '请输入密码。'
    return ''
  }
  if (mode === 'emailPassword') {
    if (!email) return '请输入邮箱。'
    if (!isValidEmail(email)) return '邮箱格式不正确，请检查后重试。'
    if (!password) return '请输入密码。'
    return ''
  }
  if (mode === 'emailCode') {
    if (!email) return '请输入邮箱。'
    if (!isValidEmail(email)) return '邮箱格式不正确，请检查后重试。'
    if (!code) return '请输入验证码。'
    if (code.length !== CODE_LENGTH || !/^\d+$/.test(code)) {
      return `验证码为 ${CODE_LENGTH} 位数字。`
    }
    return ''
  }
  return '不支持的登录方式。'
}

/**
 * 拼装登录请求体。密码方式必须带 RSA 挑战密文，验证码登录不带任何密码字段。
 *
 * @param {string} mode 登录方式
 * @param {object} form 表单值
 * @param {object} [encrypted] encryptPassword 的返回值：{ challengeId, encryptedPassword }
 */
export function createLoginPayload(mode, form = {}, encrypted = null) {
  if (mode === 'password') {
    const account = String(form.account ?? '').trim()
    return {
      ...(isEmailAccount(account)
        ? { email: normalizeEmail(account) }
        : { username: account }),
      challengeId: encrypted?.challengeId || '',
      encryptedPassword: encrypted?.encryptedPassword || '',
    }
  }
  if (mode === 'username') {
    return {
      username: String(form.username ?? '').trim(),
      challengeId: encrypted?.challengeId || '',
      encryptedPassword: encrypted?.encryptedPassword || '',
    }
  }
  if (mode === 'emailPassword') {
    return {
      email: normalizeEmail(form.email),
      challengeId: encrypted?.challengeId || '',
      encryptedPassword: encrypted?.encryptedPassword || '',
    }
  }
  if (mode === 'emailCode') {
    return {
      email: normalizeEmail(form.email),
      code: String(form.code ?? '').trim(),
    }
  }
  throw new Error('不支持的登录方式')
}

/** 发送验证码前的校验：邮箱必须合法，且不在发送中或倒计时中。 */
export function validateSendCode(mode, form = {}, state = {}) {
  const email = normalizeEmail(form.email)
  if (!email) return '请先输入邮箱。'
  if (!isValidEmail(email)) return '邮箱格式不正确，请检查后重试。'
  if (state.sending) return '验证码正在发送，请稍候。'
  if (Number(state.countdown) > 0) return `请 ${state.countdown} 秒后再试。`
  return ''
}

/** 倒计时文案：0 表示可以重新发送。 */
export function formatCountdown(seconds) {
  const value = Number(seconds) || 0
  return value > 0 ? `${value} 秒后重发` : '获取验证码'
}

/**
 * 把请求异常转成可展示的中文文案。
 *
 * 优先使用服务端返回的业务错误信息，其次退回网络错误提示。
 */
export function describeLoginError(error, fallback = '登录失败，请重试。') {
  const message = error?.response?.data?.message
  if (typeof message === 'string' && message.trim()) return message
  if (error instanceof Error && error.message) return error.message
  return fallback
}
