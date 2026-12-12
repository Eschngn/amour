import test from 'node:test'
import assert from 'node:assert/strict'

/**
 * 接口地址与请求回退测试。
 *
 * 背景：微信小程序不允许请求本机 IP（127.0.0.1），且开发者工具默认走系统代理，
 * 代理软件会把 127.0.0.1 再转发一次形成回环，表现为 10s 后 request:fail timeout。
 * 真机调试还会遇到「电脑连手机热点 / 电脑连 Wi-Fi」两种网段，单一 IP 必然有一半连不上。
 * 这里锁定修复后的行为：
 * - develop 使用候选地址列表（热点网段 + Wi-Fi 网段 + 回环 + 模拟器别名）；
 * - 首次请求前逐个短超时探活，命中后缓存复用，避免每个请求都先打一个必然失败的地址；
 * - 全部不可达时回退默认项，真实请求仍带候选回退，错误里带上尝试过的地址；
 * - 显式覆盖地址（__devApiHost / apiBaseUrl）时只认覆盖值；
 * - trial / release 固定走正式域名；连接层失败才切换候选地址。
 *
 * 探活请求（/health）与真实请求分开统计：requestLog 只记真实请求，probeLog 记探活。
 */

const storage = new Map()
let envVersion = 'develop'
let requestHandler = null
let probeHandler = null
const requestLog = []
const probeLog = []

const PROBE_SUFFIX = '/health'

globalThis.wx = {
  getAccountInfoSync: () => ({ miniProgram: { envVersion } }),
  getStorageSync: key => (storage.has(key) ? storage.get(key) : ''),
  setStorageSync: (key, value) => storage.set(key, value),
  removeStorageSync: key => storage.delete(key),
  request(options) {
    const url = String(options.url || '')
    if (url.endsWith(PROBE_SUFFIX)) {
      probeLog.push({ url, timeout: options.timeout })
      // 默认探活失败：大多数用例只关心真实请求如何回退，不希望被探活干扰。
      if (probeHandler) probeHandler(options, probeLog.length)
      else options.fail({ errMsg: 'request:fail timeout' })
      return
    }
    requestLog.push({ url, timeout: options.timeout })
    if (requestHandler) requestHandler(options, requestLog.length)
  },
}

const config = await import('../miniprogram/utils/api-config.js')
const request = await import('../miniprogram/utils/request.js')

const { resolveBaseUrlCandidates, resolveRequestTimeout, resolveProbeTimeout, normalizeBaseUrl } = config
const { post, getApiBaseUrl, getApiBaseUrlCandidates, resetProbedBaseUrl, ApiError } = request

test.beforeEach(() => {
  storage.clear()
  requestLog.length = 0
  probeLog.length = 0
  requestHandler = null
  probeHandler = null
  envVersion = 'develop'
  // 探活缓存是模块级状态，用例之间必须互相隔离。
  resetProbedBaseUrl()
})

test('normalizeBaseUrl 去掉尾部斜杠，空值返回空串', () => {
  assert.equal(normalizeBaseUrl('http://192.168.1.2:8080/'), 'http://192.168.1.2:8080')
  assert.equal(normalizeBaseUrl('  http://a.com//  '), 'http://a.com')
  assert.equal(normalizeBaseUrl(''), '')
  assert.equal(normalizeBaseUrl(null), '')
  assert.equal(normalizeBaseUrl(undefined), '')
})

test('develop 环境：热点网段与 Wi-Fi 网段都在候选列表里，且不重复', () => {
  const candidates = resolveBaseUrlCandidates({ envVersion: 'develop' })
  // 两种网络各给一个候选，换网络时不需要改代码就能连上。
  assert.ok(candidates.length >= 2, '候选列表至少要有两个地址')
  assert.ok(candidates.every(item => /^http:\/\/[^/]+:8080$/.test(item)), '候选地址必须带端口')
  assert.equal(new Set(candidates).size, candidates.length, '候选地址不能重复')
  // 回环地址保留为兜底（开发者工具关闭代理时可用）。
  assert.ok(candidates.indexOf('http://127.0.0.1:8080') >= 0, '缺少 127.0.0.1 兜底候选')
  // 真实局域网地址不应该写 127 / localhost，否则真机必然连不上。
  const lan = candidates.filter(item => !/\/(127\.0\.0\.1|localhost|10\.0\.2\.2):/.test(item))
  assert.ok(lan.length >= 2, '需要同时覆盖热点与 Wi-Fi 两种网段的局域网地址')
  assert.ok(lan.every(item => /^http:\/\/(172\.|192\.168\.|10\.)/.test(item)), '局域网地址必须是私网网段')
})

test('显式覆盖地址时只请求覆盖的那个后端', () => {
  assert.deepEqual(
    resolveBaseUrlCandidates({ envVersion: 'develop', override: 'http://10.0.0.9:8080/' }),
    ['http://10.0.0.9:8080'],
  )
})

test('trial / release 固定正式域名，忽略覆盖地址', () => {
  const url = 'https://www.chengliuxiang.top/api'
  assert.deepEqual(resolveBaseUrlCandidates({ envVersion: 'trial', override: 'http://127.0.0.1:8080' }), [url])
  assert.deepEqual(resolveBaseUrlCandidates({ envVersion: 'release', override: 'http://127.0.0.1:8080' }), [url])
  assert.deepEqual(resolveBaseUrlCandidates({ envVersion: 'unknown' }), [url])
  assert.deepEqual(resolveBaseUrlCandidates({}), [url])
})

test('开发版超时更短，正式版保持 10s', () => {
  assert.equal(resolveRequestTimeout('develop'), 5000)
  assert.equal(resolveRequestTimeout('release'), 10000)
  assert.equal(resolveRequestTimeout('trial'), 10000)
})

test('getApiBaseUrl 在开发版返回候选列表首项，并尊重缓存覆盖', () => {
  assert.equal(getApiBaseUrl(), getApiBaseUrlCandidates()[0])
  storage.set('apiBaseUrl', 'http://10.1.2.3:9000')
  assert.equal(getApiBaseUrl(), 'http://10.1.2.3:9000')
  assert.deepEqual(getApiBaseUrlCandidates(), ['http://10.1.2.3:9000'])
})

test('__devApiHost 覆盖优先级高于旧的 apiBaseUrl，且不需要重新编译', async () => {
  storage.set('apiBaseUrl', 'http://10.1.2.3:9000')
  storage.set('__devApiHost', 'http://172.20.10.2:8080')
  assert.deepEqual(getApiBaseUrlCandidates(), ['http://172.20.10.2:8080'])

  requestHandler = options => options.success({ statusCode: 200, data: { success: true, data: { ok: true } } })
  await post('/gallery/spaces', {})
  assert.equal(requestLog.length, 1)
  assert.equal(requestLog[0].url, 'http://172.20.10.2:8080/gallery/spaces')
  // 显式覆盖时不做探活：只认用户指定的地址，避免切到别的后端。
  assert.equal(probeLog.length, 0)
})

test('探活命中后缓存复用：后续请求不再重复探测', async () => {
  const candidates = getApiBaseUrlCandidates()
  // 只让第二个候选可达，模拟「电脑连手机热点」时热点网段地址生效。
  probeHandler = (options) => {
    if (options.url.startsWith(candidates[1])) {
      options.success({ statusCode: 200, data: { success: true, data: null } })
      return
    }
    options.fail({ errMsg: 'request:fail timeout' })
  }
  requestHandler = options => options.success({ statusCode: 200, data: { success: true, data: { ok: true } } })

  await post('/gallery/spaces', {})
  assert.equal(probeLog.length, 2, '第一个候选探活失败后才探第二个')
  assert.equal(probeLog[0].timeout, resolveProbeTimeout('develop'), '探活使用短超时')
  assert.ok(probeLog[0].timeout < resolveRequestTimeout('develop'), '探活必须比正常请求更快')
  // 真实请求直接打到探活命中的地址，不会先打一个必然失败的地址。
  assert.equal(requestLog.length, 1)
  assert.equal(requestLog[0].url, `${candidates[1]}/gallery/spaces`)
  assert.equal(getApiBaseUrl(), candidates[1])

  // 第二次请求复用缓存，不再探测。
  probeLog.length = 0
  await post('/space/status', {})
  assert.equal(probeLog.length, 0, '命中结果必须缓存复用')
  assert.equal(requestLog.length, 2)
})

test('探活地址失效后自动重新探测（换网络场景）', async () => {
  const candidates = getApiBaseUrlCandidates()
  probeHandler = options => options.success({ statusCode: 200, data: { success: true, data: null } })
  requestHandler = (options, index) => {
    if (index === 1) {
      options.fail({ errMsg: 'request:fail timeout' })
      return
    }
    options.success({ statusCode: 200, data: { success: true, data: { ok: true } } })
  }

  await post('/gallery/spaces', {})
  assert.equal(getApiBaseUrl(), candidates[0])
  // 该地址随后失效（例如热点断开）：清缓存，下一次请求重新探活。
  assert.equal(probeLog.length, 1)
  probeLog.length = 0
  await post('/gallery/spaces', {})
  assert.ok(probeLog.length >= 1, '缓存地址失败后必须重新探活')
})

test('探活全部失败时回退默认项，真实请求仍按候选顺序回退', async () => {
  const candidates = getApiBaseUrlCandidates()
  requestHandler = (options, index) => {
    if (index === 1) {
      options.fail({ errMsg: 'request:fail timeout' })
      return
    }
    options.success({ statusCode: 200, data: { success: true, data: { ok: true } } })
  }
  const data = await post('/gallery/spaces', { current: 1, size: 8 })
  assert.deepEqual(data, { ok: true })
  // 探活尝试了全部候选（默认都失败），真实请求从默认项开始回退到第二个候选。
  assert.equal(probeLog.length, candidates.length)
  assert.equal(requestLog.length, 2)
  assert.equal(requestLog[0].url, `${candidates[0]}/gallery/spaces`)
  assert.equal(requestLog[1].url, `${candidates[1]}/gallery/spaces`)
  // 开发版使用更短的超时，避免候选地址不可达时干等
  assert.equal(requestLog[0].timeout, 5000)
})

test('拿到 HTTP 响应后不再切换地址：4xx 直接作为业务错误返回', async () => {
  requestHandler = (options) => {
    options.success({
      statusCode: 400,
      data: { success: false, message: '空间ID格式不正确', errorCode: '10001' },
    })
  }
  await assert.rejects(
    () => post('/gallery/space/detail', { spaceId: 0 }),
    (error) => {
      assert.ok(error instanceof ApiError)
      assert.equal(error.statusCode, 400)
      assert.equal(error.errorCode, '10001')
      assert.equal(error.message, '空间ID格式不正确')
      return true
    },
  )
  assert.equal(requestLog.length, 1)
})

test('所有候选地址都失败时，错误里带上实际尝试过的地址', async () => {
  requestHandler = options => options.fail({ errMsg: 'request:fail timeout' })
  const candidates = getApiBaseUrlCandidates()
  await assert.rejects(
    () => post('/gallery/spaces', { current: 1, size: 8 }),
    (error) => {
      assert.equal(error.isNetworkError, true)
      // 不写死具体 IP：换 Wi-Fi 后本机地址会变，这里只校验「每个候选都被试过」。
      assert.deepEqual(error.attempts, candidates)
      return true
    },
  )
  assert.equal(requestLog.length, candidates.length)
})

test('缓存覆盖了错误地址时不会偷偷回退到别的后端', async () => {
  storage.set('apiBaseUrl', 'http://10.9.9.9:8080')
  requestHandler = options => options.fail({ errMsg: 'request:fail' })
  await assert.rejects(
    () => post('/gallery/spaces', {}),
    (error) => {
      assert.deepEqual(error.attempts, ['http://10.9.9.9:8080'])
      return true
    },
  )
  assert.equal(requestLog.length, 1)
})

test('正式环境只有一个地址：失败即失败，不做多余重试', async () => {
  envVersion = 'release'
  requestHandler = options => options.fail({ errMsg: 'request:fail' })
  await assert.rejects(() => post('/gallery/spaces', {}))
  assert.equal(requestLog.length, 1)
  assert.equal(requestLog[0].url, 'https://www.chengliuxiang.top/api/gallery/spaces')
})

// ============ 真机调试 503 回归 ============

test('真机调试 503：网关层 5xx 视为地址不可达，自动切到下一个候选', async () => {
  // 复现线上故障：开发者工具走系统代理，首选地址（换 Wi-Fi 后已失效的局域网 IP）
  // 被代理回 502/503，而不是连接失败。修复前会把这 503 直接当业务错误抛给页面。
  requestHandler = (options, index) => {
    if (index === 1) {
      options.success({ statusCode: 503, data: '' })
      return
    }
    options.success({ statusCode: 200, data: { success: true, data: { ok: true } } })
  }
  const data = await post('/gallery/spaces', { current: 1, size: 8 })
  assert.deepEqual(data, { ok: true })
  assert.equal(requestLog.length, 2, '503 之后必须继续尝试下一个候选地址')
})

test('真机调试 502：代理回 502 同样触发地址切换', async () => {
  requestHandler = (options, index) => {
    if (index === 1) {
      options.success({ statusCode: 502, data: '' })
      return
    }
    options.success({ statusCode: 200, data: { success: true, data: { ok: true } } })
  }
  const data = await post('/space/status', {})
  assert.deepEqual(data, { ok: true })
  assert.equal(requestLog.length, 2)
})

test('所有候选都只剩网关 5xx 时，按网络失败上报而不是裸 503', async () => {
  requestHandler = options => options.success({ statusCode: 503, data: '' })
  const candidates = getApiBaseUrlCandidates()
  await assert.rejects(
    () => post('/gallery/spaces', {}),
    (error) => {
      assert.equal(error.isNetworkError, true, '应归类为网络失败，页面才能展示「重试」')
      assert.deepEqual(error.attempts, candidates)
      return true
    },
  )
  assert.equal(requestLog.length, candidates.length)
})

test('后端真实业务 5xx（带 success 字段）不触发地址切换', async () => {
  requestHandler = options => options.success({
    statusCode: 500,
    data: { success: false, message: '服务异常', errorCode: '10000' },
  })
  await assert.rejects(
    () => post('/gallery/spaces', {}),
    (error) => {
      assert.ok(error instanceof ApiError)
      assert.equal(error.statusCode, 500)
      assert.equal(error.message, '服务异常')
      return true
    },
  )
  assert.equal(requestLog.length, 1, '业务错误不该被重试成多次请求')
})

test('正式环境的 503 只有一个候选，不产生额外请求', async () => {
  envVersion = 'release'
  requestHandler = options => options.success({ statusCode: 503, data: '' })
  await assert.rejects(
    () => post('/gallery/spaces', {}),
    (error) => {
      assert.equal(error.isNetworkError, true)
      return true
    },
  )
  assert.equal(requestLog.length, 1)
})
