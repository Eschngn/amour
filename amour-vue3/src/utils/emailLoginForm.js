/**
 * 登录表单的纯逻辑：三种登录方式的校验、请求体拼装与验证码倒计时。
 *
 * 页面只负责渲染与调用，这里保持无副作用，便于用 node --test 直接覆盖表单行为。
 */

/** 三种登录方式，顺序即页面标签顺序。 */
export const LOGIN_MODES = [
  { id: 'username', label: '用户名密码' },
  { id: 'emailPassword', label: '邮箱密码' },
  { id: 'emailCode', label: '邮箱验证码' },
]

/** 与后端 EmailUtil 保持一致的格式与长度规则。 */
export const MAX_EMAIL_LENGTH = 128
export const EMAIL_PATTERN = /^[A-Za-z0-9!#$%&'*+/=?^_`{|}~.-]+@[A-Za-z0-9-]+(\.[A-Za-z0-9-]+)*\.[A-Za-z]{2,}$/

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

/**
 * 校验当前登录方式的表单。
 *
 * @returns {string} 可直接展示给用户的错误文案；通过校验时返回空串
 */
export function validateLoginForm(mode, form = {}) {
  const username = String(form.username ?? '').trim()
  const email = normalizeEmail(form.email)
  const password = String(form.password ?? '')
  const code = String(form.code ?? '').trim()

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
