import assert from 'node:assert/strict'
import test from 'node:test'
import { createServer } from 'vite'

/**
 * 运行：node --test src/utils/requestClientType.test.mjs
 *
 * 操作日志依赖请求层的 X-Client-Type。这里加载真实的 axios 实例和业务 API 封装，
 * 只替换 adapter 来记录最终发出的请求头，不接触真实网络。
 */

const CLIENT_TYPE = 'X-Client-Type'
const server = await createServer({
  configFile: new URL('../../vite.config.js', import.meta.url).pathname,
  server: { middlewareMode: true },
  appType: 'custom',
  logLevel: 'error',
})
const { default: instance } = await server.ssrLoadModule('/src/axios.js')
const { adminFetch, adminRequest } = await server.ssrLoadModule('/src/utils/adminApi.js')
const { querySpaceHome, uploadSpaceImage } = await server.ssrLoadModule('/src/api/spaceContent.js')
const axiosAuth = await server.ssrLoadModule('/src/utils/adminAuth.js')

const originalAdapter = instance.defaults.adapter
const previousSessionStorage = globalThis.sessionStorage
const sessionStorage = new Map()
globalThis.sessionStorage = {
  getItem: key => (sessionStorage.has(key) ? sessionStorage.get(key) : null),
  setItem: (key, value) => sessionStorage.set(key, String(value)),
  removeItem: key => sessionStorage.delete(key),
}

const requests = []
instance.defaults.adapter = async (config) => {
  requests.push(config)
  return { data: { success: true, data: null }, status: 200, statusText: 'OK', headers: {}, config }
}

function headerValues(headers, name) {
  const entries = typeof headers.toJSON === 'function' ? headers.toJSON() : headers
  return Object.entries(entries)
    .filter(([key]) => key.toLowerCase() === name.toLowerCase())
    .map(([, value]) => value)
}

function assertWebHeader(config) {
  assert.deepEqual(headerValues(config.headers, CLIENT_TYPE), ['web'])
}

test.beforeEach(() => {
  requests.length = 0
  sessionStorage.clear()
})

test.after(async () => {
  instance.defaults.adapter = originalAdapter
  if (previousSessionStorage === undefined) delete globalThis.sessionStorage
  else globalThis.sessionStorage = previousSessionStorage
  await server.close()
})

test('前台业务 JSON POST 与上传都携带 X-Client-Type: web', async () => {
  await querySpaceHome()
  await instance.post('/frontend/ping', { trace: 'test' })
  await uploadSpaceImage(new Blob(['test'], { type: 'image/png' }))

  assert.equal(requests.length, 3)
  requests.forEach(assertWebHeader)
  assert.equal(requests[0].method, 'post')
  assert.equal(requests[1].data, '{"trace":"test"}')
  assert.equal(headerValues(requests[2].headers, 'Content-Type')[0], 'multipart/form-data')
})

test('后台 adminFetch / adminRequest 的自定义头不会丢失或覆盖请求端标识', async () => {
  const token = 'test-admin-token'
  axiosAuth.setAdminToken(token)

  await adminFetch('/admin/dashboard', {
    method: 'POST',
    headers: { 'Content-Type': 'multipart/form-data', 'x-client-type': 'miniprogram' },
    body: JSON.stringify({ page: 1 }),
  })
  await adminRequest({
    url: '/admin/audit/query',
    method: 'POST',
    headers: { Authorization: 'Bearer caller-token', 'Content-Type': 'multipart/form-data' },
  })

  assert.equal(requests.length, 2)
  requests.forEach(assertWebHeader)
  assert.equal(headerValues(requests[0].headers, 'Authorization')[0], `Bearer ${token}`)
  // 现有拦截器会统一用已存的后台 token 覆盖调用方鉴权头；这里只验证标识不被覆盖。
  assert.equal(headerValues(requests[1].headers, 'Authorization')[0], `Bearer ${token}`)
  requests.forEach((request) => {
    assert.equal(headerValues(request.headers, 'Content-Type')[0], 'multipart/form-data')
  })
})
