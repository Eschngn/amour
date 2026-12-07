import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'

/**
 * 编辑个人资料页的邮箱行为测试。
 *
 * 用最小的小程序运行时桩加载真实页面定义，覆盖：
 * 1. 展示邮箱当前状态（未绑定 / 已绑定）；
 * 2. 添加与更换邮箱必须先发验证码，验证码发往待绑定的新地址；
 * 3. 清除邮箱必须先验证当前已绑定地址，服务端不接受客户端指定邮箱；
 * 4. 提交成功后邮箱与后端一致，验证码不留在本地、页面状态或登录态；
 * 5. 服务端业务错误展示在页面，不误报成功。
 */

const storage = new Map()
const requests = []
const handlers = new Map()
const toasts = []
const keyboardHandlers = []
const windowResizeHandlers = []
let selectorRect = { height: 700 }
let pageOptions = null

const profileEditWxml = readFileSync(
  new URL('../miniprogram/pages/profile-edit/profile-edit.wxml', import.meta.url),
  'utf8',
)
const profileEditLess = readFileSync(
  new URL('../miniprogram/pages/profile-edit/profile-edit.less', import.meta.url),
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
    const path = normalizePath(options.url)
    requests.push({ path, data: options.data })
    const handler = handlers.get(path)
    if (!handler) {
      options.success({ statusCode: 200, data: { success: true, data: null } })
      return
    }
    handler(options)
  },
  showToast(options) {
    toasts.push(options && options.title)
  },
  showLoading() {},
  hideLoading() {},
  navigateBack() {},
  getWindowInfo: () => ({ windowHeight: 800, windowWidth: 375 }),
  createSelectorQuery() {
    return {
      select() { return this },
      boundingClientRect(callback) {
        callback(selectorRect)
        return this
      },
      exec() {},
    }
  },
  onKeyboardHeightChange(handler) {
    keyboardHandlers.push(handler)
  },
  offKeyboardHeightChange(handler) {
    const index = keyboardHandlers.indexOf(handler)
    if (index !== -1) keyboardHandlers.splice(index, 1)
  },
  onWindowResize(handler) {
    windowResizeHandlers.push(handler)
  },
  offWindowResize(handler) {
    const index = windowResizeHandlers.indexOf(handler)
    if (index !== -1) windowResizeHandlers.splice(index, 1)
  },
}

globalThis.getApp = () => ({ globalData: {} })
globalThis.Page = (options) => {
  pageOptions = options
}

const auth = await import('../miniprogram/utils/auth.js')
await import('../miniprogram/pages/profile-edit/profile-edit.js')

function ok(data) {
  return { statusCode: 200, data: { success: true, data } }
}

function fail(errorCode, message) {
  return { statusCode: 200, data: { success: false, errorCode, message } }
}

function createPage() {
  const instance = Object.create(null)
  Object.keys(pageOptions).forEach((key) => {
    if (key === 'data') return
    instance[key] = pageOptions[key]
  })
  instance.data = JSON.parse(JSON.stringify(pageOptions.data))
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
    if (typeof callback === 'function') callback()
  }
  return instance
}

test.beforeEach(() => {
  storage.clear()
  requests.length = 0
  toasts.length = 0
  handlers.clear()
  keyboardHandlers.length = 0
  windowResizeHandlers.length = 0
  selectorRect = { height: 700 }
  storage.set('amour_token', 'token-a')
})

// ============================ 状态展示 ============================

test('未绑定邮箱时展示未绑定状态', () => {
  const page = createPage()
  page.applyProfile({ username: 'u', displayName: 'd', avatar: '', email: null })

  assert.equal(page.data.boundEmail, '')
  assert.match(profileEditWxml, /还没有绑定邮箱，绑定后可用邮箱登录/)
})

test('已绑定邮箱时展示当前地址并提供更换与清除入口', () => {
  const page = createPage()
  page.applyProfile({ username: 'u', displayName: 'd', avatar: '', email: 'User@Example.com' })

  // 展示值统一规范化，与后端存储一致。
  assert.equal(page.data.boundEmail, 'user@example.com')
  assert.match(profileEditWxml, /\{\{boundEmail \? '更换邮箱' : '添加邮箱'\}\}/)
  assert.match(profileEditWxml, /wx:if="\{\{boundEmail\}\}"[\s\S]{0,80}?清除邮箱/)
})

test('资料响应没有 email 字段时保留本地已知邮箱', () => {
  storage.set('amour_email', 'kept@example.com')
  const page = createPage()
  page.applyProfile({ username: 'u', displayName: 'd', avatar: '' })

  assert.equal(page.data.boundEmail, 'kept@example.com')
})

// ============================ 发送验证码 ============================

test('添加邮箱：先校验格式，再向新地址发验证码并开始倒计时', async () => {
  handlers.set('/user/email/code/send', options => options.success(ok(null)))
  const page = createPage()
  page.openBindEmail()

  page.onEmailInput({ currentTarget: { dataset: { field: 'email' } }, detail: { value: 'bad' } })
  await page.onSendEmailCode()
  assert.equal(page.data.emailError, '邮箱格式不正确，请检查后重试')
  assert.equal(requests.length, 0, '格式非法时不应发请求')

  page.onEmailInput({ currentTarget: { dataset: { field: 'email' } }, detail: { value: ' New@Example.COM ' } })
  await page.onSendEmailCode()

  assert.equal(requests.length, 1)
  assert.equal(requests[0].path, '/user/email/code/send')
  assert.deepEqual(requests[0].data, { scene: 'BIND', email: 'new@example.com' })
  assert.equal(page.data.emailCountdown, 60)
  assert.equal(page.data.emailError, '')
  page.stopEmailCountdown()
})

test('清除邮箱：只提交用途，不接受客户端指定邮箱', async () => {
  handlers.set('/user/email/code/send', options => options.success(ok(null)))
  const page = createPage()
  page.applyProfile({ username: 'u', displayName: 'd', avatar: '', email: 'bound@example.com' })
  page.openClearEmail()

  assert.equal(page.data.emailScene, 'CLEAR')
  await page.onSendEmailCode()

  assert.equal(requests.length, 1)
  assert.deepEqual(requests[0].data, { scene: 'CLEAR' })
  page.stopEmailCountdown()
})

test('倒计时期间重复点击不会再次发请求', async () => {
  handlers.set('/user/email/code/send', options => options.success(ok(null)))
  const page = createPage()
  page.openBindEmail()
  page.onEmailInput({ currentTarget: { dataset: { field: 'email' } }, detail: { value: 'a@example.com' } })
  await page.onSendEmailCode()
  await page.onSendEmailCode()

  assert.equal(requests.length, 1, '倒计时中不应重复发送')
  page.stopEmailCountdown()
})

// ============================ 确认提交 ============================

test('验证码位数非法时不提交', async () => {
  const page = createPage()
  page.openBindEmail()
  page.onEmailInput({ currentTarget: { dataset: { field: 'email' } }, detail: { value: 'a@example.com' } })
  page.onEmailInput({ currentTarget: { dataset: { field: 'code' } }, detail: { value: '123' } })

  await page.onConfirmEmail()

  assert.equal(requests.length, 0)
  assert.equal(page.data.emailError, '验证码为 6 位数字')
})

test('绑定成功后邮箱与后端一致，且验证码不留在任何状态里', async () => {
  handlers.set('/user/email/bind', options => options.success(ok({
    username: 'u', displayName: 'd', avatar: '', email: 'new@example.com', passwordSet: false,
  })))
  const page = createPage()
  page.openBindEmail()
  page.onEmailInput({ currentTarget: { dataset: { field: 'email' } }, detail: { value: 'new@example.com' } })
  page.onEmailInput({ currentTarget: { dataset: { field: 'code' } }, detail: { value: '123456' } })

  await page.onConfirmEmail()

  assert.equal(requests.length, 1)
  assert.deepEqual(requests[0].data, { email: 'new@example.com', code: '123456' })
  assert.equal(page.data.boundEmail, 'new@example.com')
  assert.equal(page.data.emailEditing, false)
  assert.equal(page.data.emailForm.code, '', '提交后必须清空验证码')
  // 登录态与本地存储只保存资料邮箱，绝不保存验证码。
  assert.equal(storage.get('amour_email'), 'new@example.com')
  assert.equal(JSON.stringify([...storage.entries()]).includes('123456'), false)
  page.stopEmailCountdown()
})

test('清除成功后邮箱回到未绑定状态', async () => {
  handlers.set('/user/email/clear', options => options.success(ok({
    username: 'u', displayName: 'd', avatar: '', email: null, passwordSet: false,
  })))
  const page = createPage()
  page.applyProfile({ username: 'u', displayName: 'd', avatar: '', email: 'bound@example.com' })
  page.openClearEmail()
  page.onEmailInput({ currentTarget: { dataset: { field: 'code' } }, detail: { value: '654321' } })

  await page.onConfirmEmail()

  assert.equal(requests.length, 1)
  assert.equal(requests[0].path, '/user/email/clear')
  assert.deepEqual(requests[0].data, { code: '654321' })
  assert.equal(page.data.boundEmail, '')
  assert.equal(storage.get('amour_email'), '')
  assert.equal(page.data.emailForm.code, '')
})

test('服务端业务错误展示在页面且不误报成功', async () => {
  handlers.set('/user/email/bind', options => options.success(
    fail('20107', '验证码不正确或已失效，请重新获取'),
  ))
  const page = createPage()
  page.openBindEmail()
  page.onEmailInput({ currentTarget: { dataset: { field: 'email' } }, detail: { value: 'new@example.com' } })
  page.onEmailInput({ currentTarget: { dataset: { field: 'code' } }, detail: { value: '000000' } })

  await page.onConfirmEmail()

  assert.equal(page.data.emailError, '验证码不正确或已失效，请重新获取')
  assert.equal(page.data.emailEditing, true, '失败后保留编辑态便于重试')
  assert.equal(page.data.boundEmail, '')
  assert.equal(toasts.includes('邮箱已更新'), false)
})

test('页面卸载时清空验证码、停止倒计时并移除键盘监听', () => {
  const page = createPage()
  page.initKeyboardSupport()
  page.openBindEmail()
  page.onEmailInput({ currentTarget: { dataset: { field: 'code' } }, detail: { value: '123456' } })
  assert.equal(keyboardHandlers.length, 1, '页面加载后应注册键盘监听')

  page.onUnload()

  assert.equal(page.data.emailForm.code, '')
  assert.equal(keyboardHandlers.length, 0, '离开页面必须移除键盘监听')
  assert.equal(windowResizeHandlers.length, 0, '离开页面必须移除窗口尺寸监听')
})

// ============================ 用户名规则 ============================

test('修改用户名时拒绝纯数字、手机号、邮箱和连字符', async () => {
  const page = createPage()
  page.applyProfile({ username: 'old_name', displayName: '旧昵称', avatar: '', email: null })

  for (const invalid of ['13800138000', '+8613800138000', 'name@example.com', 'ab-cd']) {
    await page.onSave({ detail: { value: { username: invalid, displayName: '新昵称' } } })
    assert.equal(requests.length, 0, `非法用户名不应发请求: ${invalid}`)
  }
  assert.match(toasts.join(' '), /至少包含一个英文字母/)
})

test('修改为 wx_123 可通过并在提交前保留原大小写', async () => {
  handlers.set('/user/profile/update', options => options.success(ok({
    username: 'Wx_123', displayName: '新昵称', avatar: '', email: null, passwordSet: false,
  })))
  const page = createPage()
  page.applyProfile({ username: 'old_name', displayName: '旧昵称', avatar: '', email: null })

  await page.onSave({ detail: { value: { username: 'Wx_123', displayName: '新昵称' } } })

  assert.equal(requests.length, 1)
  assert.equal(requests[0].path, '/user/profile/update')
  assert.deepEqual(requests[0].data, { username: 'Wx_123', displayName: '新昵称' })
})

test('保留旧用户名仅修改昵称时不再套用新用户名规则', async () => {
  handlers.set('/user/profile/update', options => options.success(ok({
    username: 'ab-cd', displayName: '旧名字新昵称', avatar: '', email: null, passwordSet: false,
  })))
  const page = createPage()
  page.applyProfile({ username: 'ab-cd', displayName: '旧昵称', avatar: '', email: null })

  await page.onSave({ detail: { value: { username: 'ab-cd', displayName: '旧名字新昵称' } } })

  assert.equal(requests.length, 1)
  assert.deepEqual(requests[0].data, { username: 'ab-cd', displayName: '旧名字新昵称' })
  assert.equal(toasts.includes('用户名需为 4-20 位英文字母、数字或下划线，且至少包含一个英文字母'), false)
})

// ============================ 键盘遮挡 ============================

test('键盘弹出时按实际高度收缩内部滚动区域，关闭后恢复原高度', () => {
  const page = createPage()
  page.initKeyboardSupport()
  page.measureScrollViewport()
  page.openBindEmail()

  keyboardHandlers.forEach(handler => handler({ height: 300 }))
  assert.equal(page.data.keyboardHeight, 300)
  assert.equal(page.data.scrollHeight, 400, '700px 可视高度减去 300px 键盘高度')
  assert.equal(page.data.scrollIntoView, 'email-editor')

  keyboardHandlers.forEach(handler => handler({ height: 0 }))
  assert.equal(page.data.keyboardHeight, 0)
  assert.equal(page.data.scrollHeight, 0, '键盘关闭后应恢复 flex 高度')
  assert.equal(page.data.scrollIntoView, '')
})

test('验证码框聚焦时滚动到验证码与获取验证码按钮所在行', () => {
  const page = createPage()
  page.initKeyboardSupport()
  page.measureScrollViewport()
  page.openBindEmail()
  page.onEmailFieldFocus({ currentTarget: { dataset: { field: 'code' } } })

  keyboardHandlers.forEach(handler => handler({ height: 320 }))

  assert.equal(page.data.scrollIntoView, 'email-code-row')
  assert.match(profileEditWxml, /id="email-code-row"/)
  assert.match(profileEditWxml, /id="email-confirm-actions"/)
  assert.match(profileEditWxml, /scroll-into-view="\{\{scrollIntoView\}\}"/)
  assert.match(profileEditWxml, /style="\{\{scrollHeight > 0 \? 'height:' \+ scrollHeight \+ 'px;flex:0 0 auto;' : ''\}\}"/)
})

test('邮箱输入框与验证码框关闭原生 adjust-position，避免与手动补偿叠加', () => {
  assert.match(profileEditWxml, /data-field="email"[\s\S]*?adjust-position="\{\{false\}\}"/)
  assert.match(profileEditWxml, /data-field="code"[\s\S]*?adjust-position="\{\{false\}\}"/)
  assert.match(profileEditWxml, /type="number"[\s\S]*?maxlength="6"/)
})

test('键盘打开时仍能发送验证码并开始冷却', async () => {
  handlers.set('/user/email/code/send', options => options.success(ok(null)))
  const page = createPage()
  page.initKeyboardSupport()
  page.measureScrollViewport()
  page.openBindEmail()
  page.onEmailInput({ currentTarget: { dataset: { field: 'email' } }, detail: { value: 'a@example.com' } })
  page.onEmailFieldFocus({ currentTarget: { dataset: { field: 'code' } } })
  keyboardHandlers.forEach(handler => handler({ height: 300 }))

  await page.onSendEmailCode()

  assert.equal(requests.length, 1)
  assert.deepEqual(requests[0].data, { scene: 'BIND', email: 'a@example.com' })
  assert.equal(page.data.emailCountdown, 60)
  assert.equal(page.data.scrollHeight, 400)
  page.stopEmailCountdown()
})

// ============================ 窄屏与样式 ============================

test('验证码行在窄屏下可收缩，发送按钮不换行', () => {
  assert.match(profileEditLess, /\.code-row\s*\{[^}]*display:\s*flex/s)
  assert.match(profileEditLess, /\.code-input\s*\{[^}]*flex:\s*1[^}]*min-width:\s*0/s)
  assert.match(profileEditLess, /\.code-button\s*\{[^}]*width:\s*216rpx\s*!important[^}]*flex-shrink:\s*0/s)
})

test('邮箱编辑复用资料表单的输入样式，不新增页面', () => {
  assert.match(profileEditWxml, /class="field-input code-input"/)
  assert.match(profileEditWxml, /class="field-label">邮箱</)
  assert.match(profileEditLess, /\.field-input\s*\{/)
  assert.match(profileEditWxml, /maxlength="6"/)
})

// ============================ 登录态同步 ============================

test('updateStoredProfile 在后端返回 email 为 null 时清空本地邮箱', () => {
  auth.updateStoredProfile({ username: 'u', displayName: 'd', avatar: '', email: 'a@example.com' })
  assert.equal(storage.get('amour_email'), 'a@example.com')

  auth.updateStoredProfile({ username: 'u', displayName: 'd', avatar: '', email: null })
  assert.equal(storage.get('amour_email'), '')
})

test('退出登录时清理邮箱缓存', () => {
  auth.updateStoredProfile({ username: 'u', displayName: 'd', avatar: '', email: 'a@example.com' })
  auth.clearAuth()

  assert.equal(storage.has('amour_email'), false)
})
