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
  isEmailAccount,
  isValidEmail,
  isValidUsername,
  normalizeEmail,
  resolveLoginEndpoint,
  validateLoginForm,
  validateSendCode,
} from './emailLoginForm.js'

/**
 * 运行：npm test
 *
 * 登录表单核心行为：账号密码 / 邮箱验证码两种登录方式、账号路由、用户名规则、
 * 请求体拼装与验证码倒计时。
 */

test('顶部只保留账号密码登录与邮箱验证码登录', () => {
  assert.deepEqual(LOGIN_MODES.map(item => item.id), ['password', 'emailCode'])
  assert.deepEqual(LOGIN_MODES.map(item => item.label), ['账号密码登录', '邮箱验证码登录'])
})

test('账号密码登录复用现有用户名与邮箱密码接口', () => {
  assert.equal(LOGIN_ENDPOINTS.username, '/login/userLogin')
  assert.equal(LOGIN_ENDPOINTS.emailPassword, '/login/emailPasswordLogin')
  assert.equal(LOGIN_ENDPOINTS.emailCode, '/login/emailCodeLogin')
  assert.equal(SEND_LOGIN_CODE_ENDPOINT, '/login/email/code/send')
})

test('账号含 @ 时路由到邮箱密码登录，否则保留用户名登录', () => {
  assert.equal(isEmailAccount(' user@example.com '), true)
  assert.equal(isEmailAccount(' TestUser '), false)
  assert.equal(resolveLoginEndpoint('password', { account: ' User@Example.com ' }), '/login/emailPasswordLogin')
  assert.equal(resolveLoginEndpoint('password', { account: ' TestUser ' }), '/login/userLogin')
  assert.equal(resolveLoginEndpoint('emailCode', { email: 'u@example.com' }), '/login/emailCodeLogin')
})

test('用户名规则：4-20 位英文字母、数字或下划线，且至少包含一个英文字母', () => {
  assert.equal(isValidUsername('wx_123'), true)
  assert.equal(isValidUsername('Test_User01'), true)
  assert.equal(isValidUsername('abcdefghijklmnopqrst'), true)

  assert.equal(isValidUsername('13800138000'), false, '纯数字应拒绝')
  assert.equal(isValidUsername('+8613800138000'), false, '手机号应拒绝')
  assert.equal(isValidUsername('name@example.com'), false, '邮箱应拒绝')
  assert.equal(isValidUsername('ab-cd'), false, '连字符应拒绝')
  assert.equal(isValidUsername('ab cd'), false, '空格应拒绝')
  assert.equal(isValidUsername('用户名abc'), false, '全角字符应拒绝')
  assert.equal(isValidUsername('____'), false, '缺少英文字母应拒绝')
  assert.equal(isValidUsername('abc'), false, '长度不足应拒绝')
  assert.equal(isValidUsername('abcdefghijklmnopqrstu'), false, '长度超限应拒绝')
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

test('账号密码登录：账号与密码必填，含 @ 时校验邮箱格式', () => {
  assert.equal(validateLoginForm('password', { account: '', password: '' }), '请输入账号。')
  assert.equal(validateLoginForm('password', { account: '   ', password: 'p' }), '请输入账号。')
  assert.equal(validateLoginForm('password', { account: ' TestUser ', password: '' }), '请输入密码。')
  assert.equal(validateLoginForm('password', { account: ' TestUser ', password: 'p' }), '')
  assert.equal(
    validateLoginForm('password', { account: 'bad@', password: 'p' }),
    '邮箱格式不正确，请检查后重试。',
  )
  assert.equal(validateLoginForm('password', { account: ' U@Example.com ', password: 'p' }), '')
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

test('账号密码登录请求体：用户名保留大小写，邮箱规范化，且携带 RSA 挑战密文', () => {
  const encrypted = { challengeId: 'c-1', encryptedPassword: 'cipher' }

  assert.deepEqual(
    createLoginPayload('password', { account: ' TestUser ', password: 'plain' }, encrypted),
    { username: 'TestUser', challengeId: 'c-1', encryptedPassword: 'cipher' },
  )
  assert.deepEqual(
    createLoginPayload('password', { account: ' U@Example.com ', password: 'plain' }, encrypted),
    { email: 'u@example.com', challengeId: 'c-1', encryptedPassword: 'cipher' },
  )
  assert.equal(
    'email' in createLoginPayload('password', { account: 'TestUser', password: 'plain' }, encrypted),
    false,
  )
  assert.equal(
    'username' in createLoginPayload('password', { account: 'u@example.com', password: 'plain' }, encrypted),
    false,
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
