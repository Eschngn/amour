import assert from 'node:assert/strict'
import test from 'node:test'

/**
 * 运行：npm test（或 node --import ./tests/support/resolve-hooks.mjs --test tests/request-client-type.test.mjs）
 *
 * 操作日志依赖请求层的 X-Client-Type。这里通过模拟 wx.request / wx.uploadFile
 * 检查最终发出的参数，不接触真实网络或真实登录态。
 */

const CLIENT_TYPE = 'X-Client-Type'
const storage = new Map()
let envVersion = 'develop'
const requests = []
const uploads = []

globalThis.wx = {
  getAccountInfoSync: () => ({ miniProgram: { envVersion } }),
  getStorageSync: key => (storage.has(key) ? storage.get(key) : ''),
  setStorageSync: (key, value) => storage.set(key, value),
  removeStorageSync: key => storage.delete(key),
  request(options) {
    requests.push(options)
    if (String(options.url).endsWith('/health')) {
      options.success({ statusCode: 200, data: {} })
      return
    }
    options.success({
      statusCode: 200,
      data: { success: true, data: { ok: options.method } },
    })
  },
  uploadFile(options) {
    uploads.push(options)
    options.success({ statusCode: 200, data: JSON.stringify({ success: true, data: { url: '/media/test.png' } }) })
  },
}

const { post, get, uploadFile, resetProbedBaseUrl } = await import('../miniprogram/utils/request.js')

const realRequests = () => requests.filter(item => !item.url.endsWith('/health'))
const probeRequests = () => requests.filter(item => item.url.endsWith('/health'))

test.beforeEach(() => {
  storage.clear()
  envVersion = 'develop'
  requests.length = 0
  uploads.length = 0
  resetProbedBaseUrl()
})

test('develop 探活和真实 GET / POST 请求都携带 X-Client-Type: miniprogram', async () => {
  await post('/analytics/page-view', { path: '/pages/index/index' })
  await get('/space/review/status')
  await post('/admin/login/challenge', {})
  await post('/admin/audit/query', {})

  // 默认 develop 首次会探活；探活命中后缓存，后续请求不再探活。
  assert.equal(uploads.length, 0)
  assert.equal(requests.length, 5)
  assert.equal(probeRequests().length, 1)
  for (const options of requests) {
    assert.equal(options.header[CLIENT_TYPE], 'miniprogram')
    assert.equal(Object.keys(options.header).filter(key => key.toLowerCase() === CLIENT_TYPE.toLowerCase()).length, 1)
  }
  assert.equal(probeRequests()[0].method, 'GET')
  assert.equal(realRequests()[0].header['content-type'], 'application/json')
  assert.equal(realRequests()[1].header['content-type'], undefined)
  assert.equal(realRequests()[0].header.Authorization, undefined)
})

test('已有登录态时保留 Bearer，不把额外标识传给业务数据', async () => {
  storage.set('amour_token', 'test-token')
  await post('/space/home/query', { flag: true })

  assert.equal(requests.length, 2)
  const [request] = realRequests()
  assert.equal(request.header[CLIENT_TYPE], 'miniprogram')
  assert.equal(request.header.Authorization, 'Bearer test-token')
  assert.equal(request.header['content-type'], 'application/json')
  assert.deepEqual(request.data, { flag: true })
})

test('release 环境无需探活，直接发送带标识的请求', async () => {
  envVersion = 'release'
  await get('/public/info')

  assert.equal(requests.length, 1)
  assert.equal(requests[0].url, 'https://www.chengliuxiang.top/api/public/info')
  assert.equal(requests[0].header[CLIENT_TYPE], 'miniprogram')
  assert.equal(Object.keys(requests[0].header).length, 1)
})

test('上传头像 / 空间媒体携带 X-Client-Type: miniprogram，并兼容已有鉴权头', async () => {
  const result = await uploadFile('/user/profile/avatar', '/tmp/avatar.png', 'file')
  storage.set('amour_token', 'test-token')
  await uploadFile('/space/media/upload', '/tmp/photo.png')

  assert.deepEqual(result, { url: '/media/test.png' })
  assert.equal(uploads.length, 2)
  assert.equal(uploads[0].header[CLIENT_TYPE], 'miniprogram')
  assert.equal(uploads[0].header.Authorization, undefined)
  assert.equal(uploads[1].header[CLIENT_TYPE], 'miniprogram')
  assert.equal(uploads[1].header.Authorization, 'Bearer test-token')
  assert.equal(requests.length, 0)
})

test('post 失败并回退候选时，每次真实请求仍携带标识', async () => {
  storage.set('__devApiHost', '')
  let realAttempts = 0
  const originalRequest = wx.request
  wx.request = (options) => {
    requests.push(options)
    if (options.url.includes('/health')) {
      options.success({ statusCode: 200, data: {} })
      return
    }
    realAttempts += 1
    if (realAttempts === 1) {
      options.fail({ errMsg: 'request:fail timeout' })
      return
    }
    options.success({ statusCode: 200, data: { success: true, data: 'ok' } })
  }
  try {
    const result = await post('/message/page', { page: 1 })
    assert.equal(result, 'ok')
  } finally {
    wx.request = originalRequest
  }
  assert.equal(realRequests().length, 2)
  assert.equal(probeRequests().length, 1)
  for (const options of realRequests()) {
    assert.equal(options.header[CLIENT_TYPE], 'miniprogram')
    assert.equal(options.header['content-type'], 'application/json')
  }
})
