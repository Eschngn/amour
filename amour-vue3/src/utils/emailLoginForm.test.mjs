import test from 'node:test'
import assert from 'node:assert/strict'
import {
  CODE_LENGTH,
  LOGIN_ENDPOINTS,
  LOGIN_MODES,
  RESEND_SECONDS,
  SEND_LOGIN_CODE_ENDPOINT,
  createLoginPayload,
  describeLoginError,
  formatCountdown,
  isValidEmail,
  normalizeEmail,
  validateLoginForm,
  validateSendCode,
} from './emailLoginForm.js'

/**
 * 运行：npm test
 *
 * 登录表单核心行为：三种登录方式的校验、请求体拼装与验证码倒计时。
 */

test('提供三种登录方式且顺序稳定', () => {
  assert.deepEqual(LOGIN_MODES.map(item => item.id), ['username', 'emailPassword', 'emailCode'])
  assert.deepEqual(LOGIN_MODES.map(item => item.label), ['用户名密码', '邮箱密码', '邮箱验证码'])
})

test('每种登录方式对应各自的接口，不破坏原有用户名登录接口', () => {
  assert.equal(LOGIN_ENDPOINTS.username, '/login/userLogin')
  assert.equal(LOGIN_ENDPOINTS.emailPassword, '/login/emailPasswordLogin')
  assert.equal(LOGIN_ENDPOINTS.emailCode, '/login/emailCodeLogin')
  assert.equal(SEND_LOGIN_CODE_ENDPOINT, '/login/email/code/send')
})

test('邮箱规范化：trim + 统一小写', () => {
  assert.equal(normalizeEmail('  User@Example.COM '), 'user@example.com')
  assert.equal(normalizeEmail(''), '')
  assert.equal(normalizeEmail(null), '')
  assert.equal(normalizeEmail(undefined), '')
})

test('邮箱格式与长度校验', () => {
  assert.equal(isValidEmail('user@example.com'), true)
  assert.equal(isValidEmail('  User@Example.com '), true)
  assert.equal(isValidEmail('plainaddress'), false)
  assert.equal(isValidEmail('user@example'), false)
  assert.equal(isValidEmail('user..name@example.com'), false)
  assert.equal(isValidEmail(''), false)
  assert.equal(isValidEmail(`${'a'.repeat(129)}@example.com`), false)
})

test('用户名密码登录：必填校验', () => {
  assert.equal(validateLoginForm('username', { username: '', password: '' }), '请输入用户名。')
  assert.equal(validateLoginForm('username', { username: 'u', password: '' }), '请输入密码。')
  assert.equal(validateLoginForm('username', { username: ' u ', password: 'p' }), '')
})

test('邮箱密码登录：邮箱格式与密码必填', () => {
  assert.equal(validateLoginForm('emailPassword', { email: '', password: 'p' }), '请输入邮箱。')
  assert.equal(validateLoginForm('emailPassword', { email: 'bad', password: 'p' }), '邮箱格式不正确，请检查后重试。')
  assert.equal(validateLoginForm('emailPassword', { email: 'u@example.com', password: '' }), '请输入密码。')
  assert.equal(validateLoginForm('emailPassword', { email: ' U@Example.com ', password: 'p' }), '')
})

test('邮箱验证码登录：只校验邮箱与验证码，不要求密码', () => {
  assert.equal(validateLoginForm('emailCode', { email: 'u@example.com', code: '' }), '请输入验证码。')
  assert.equal(validateLoginForm('emailCode', { email: 'u@example.com', code: '123' }), `验证码为 ${CODE_LENGTH} 位数字。`)
  assert.equal(validateLoginForm('emailCode', { email: 'u@example.com', code: '12345a' }), `验证码为 ${CODE_LENGTH} 位数字。`)
  assert.equal(validateLoginForm('emailCode', { email: 'u@example.com', code: '123456' }), '')
})

test('未知登录方式给出明确错误', () => {
  assert.equal(validateLoginForm('sms', {}), '不支持的登录方式。')
})

test('密码登录请求体携带 RSA 挑战密文，不传明文密码', () => {
  const encrypted = { challengeId: 'c-1', encryptedPassword: 'cipher' }

  assert.deepEqual(
    createLoginPayload('username', { username: ' user ', password: 'plain' }, encrypted),
    { username: 'user', challengeId: 'c-1', encryptedPassword: 'cipher' },
  )
  assert.deepEqual(
    createLoginPayload('emailPassword', { email: ' U@Example.com ', password: 'plain' }, encrypted),
    { email: 'u@example.com', challengeId: 'c-1', encryptedPassword: 'cipher' },
  )
})

test('验证码登录请求体只含邮箱与验证码', () => {
  const payload = createLoginPayload('emailCode', { email: ' U@Example.com ', code: ' 123456 ' })

  assert.deepEqual(payload, { email: 'u@example.com', code: '123456' })
  assert.equal('password' in payload, false)
  assert.equal('encryptedPassword' in payload, false)
  assert.equal('challengeId' in payload, false)
})

test('验证码发送前校验：邮箱格式、发送中与倒计时', () => {
  assert.equal(validateSendCode('emailCode', { email: '' }, {}), '请先输入邮箱。')
  assert.equal(validateSendCode('emailCode', { email: 'bad' }, {}), '邮箱格式不正确，请检查后重试。')
  assert.equal(
    validateSendCode('emailCode', { email: 'u@example.com' }, { sending: true }),
    '验证码正在发送，请稍候。',
  )
  assert.equal(
    validateSendCode('emailCode', { email: 'u@example.com' }, { countdown: 12 }),
    '请 12 秒后再试。',
  )
  assert.equal(validateSendCode('emailCode', { email: 'u@example.com' }, { countdown: 0 }), '')
})

test('倒计时文案：可发送与等待中', () => {
  assert.equal(formatCountdown(0), '获取验证码')
  assert.equal(formatCountdown(RESEND_SECONDS), `${RESEND_SECONDS} 秒后重发`)
  assert.equal(formatCountdown(-1), '获取验证码')
})

test('错误文案优先使用服务端业务错误', () => {
  assert.equal(
    describeLoginError({ response: { data: { message: '验证码不正确或已失效，请重新获取' } } }),
    '验证码不正确或已失效，请重新获取',
  )
  assert.equal(describeLoginError(new Error('网络异常')), '网络异常')
  assert.equal(describeLoginError(null, '登录失败，请重试。'), '登录失败，请重试。')
})
