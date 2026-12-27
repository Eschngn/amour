import test from 'node:test'
import assert from 'node:assert/strict'
import plazaSwitchModule from '../miniprogram/utils/plaza-switch.js'

/**
 * 恋爱广场开关工具（utils/plaza-switch）单元测试。
 *
 * 覆盖：
 * - normalizePlazaSwitchEnabled 的默认开启语义与非法输入兜底；
 * - 60 秒 TTL 缓存、force 强制刷新与 invalidate 清空；
 * - in-flight 请求复用；
 * - 请求失败保留上次值且不抛出。
 */

const {
  PLAZA_SWITCH_CACHE_MS,
  ensurePlazaSwitch,
  getPlazaSwitchEnabled,
  invalidatePlazaSwitchCache,
  isPlazaSwitchLoaded,
  normalizePlazaSwitchEnabled,
  resolvePublicFallbackRoute,
  setPlazaSwitchEnabledForTests,
} = plazaSwitchModule

test('未拉取过时默认开启，缓存有效期为 60 秒', () => {
  assert.equal(getPlazaSwitchEnabled(), true)
  assert.equal(PLAZA_SWITCH_CACHE_MS, 60 * 1000)
})

test('normalizePlazaSwitchEnabled 仅在明确 enabled=false 时返回关闭', () => {
  assert.equal(normalizePlazaSwitchEnabled({ enabled: false }), false)
  assert.equal(normalizePlazaSwitchEnabled({ enabled: true }), true)
})

test('normalizePlazaSwitchEnabled 对缺失与非法负载默认开启', () => {
  const illegalInputs = [
    null,
    undefined,
    {},
    false,
    true,
    'false',
    0,
    [],
    { enabled: '0' },
    { enabled: 0 },
    { enabled: null },
  ]
  illegalInputs.forEach((value) => {
    assert.equal(normalizePlazaSwitchEnabled(value), true, `输入 ${String(value)} 应按开启处理`)
  })
})

test('TTL 内命中缓存，force 与 invalidate 后重新查询 fetcher', async () => {
  invalidatePlazaSwitchCache()
  let calls = 0
  const fetcher = async () => {
    calls += 1
    return { enabled: false }
  }

  assert.equal(await ensurePlazaSwitch({ fetcher }), false)
  assert.equal(calls, 1)
  assert.equal(getPlazaSwitchEnabled(), false)

  // TTL 内复用缓存，不再调用 fetcher。
  assert.equal(await ensurePlazaSwitch({ fetcher }), false)
  assert.equal(calls, 1)

  // force 强制重新查询。
  assert.equal(await ensurePlazaSwitch({ force: true, fetcher }), false)
  assert.equal(calls, 2)

  // invalidate 清空缓存后重新查询。
  invalidatePlazaSwitchCache()
  assert.equal(await ensurePlazaSwitch({ fetcher }), false)
  assert.equal(calls, 3)
})

test('并发调用复用同一个 in-flight Promise，fetcher 只执行一次', async () => {
  invalidatePlazaSwitchCache()
  let calls = 0
  let resolveFetch = null
  const fetcher = () => {
    calls += 1
    return new Promise((resolve) => { resolveFetch = resolve })
  }

  const first = ensurePlazaSwitch({ fetcher })
  const second = ensurePlazaSwitch({ fetcher })
  assert.equal(first, second)
  // fetcher 在下一个微任务才开始执行，并发调用在它执行前已复用在途 Promise。
  await Promise.resolve()
  assert.equal(calls, 1)

  resolveFetch({ enabled: true })
  assert.equal(await first, true)
  assert.equal(getPlazaSwitchEnabled(), true)
})

test('请求失败保留上次值并静默返回，不清空、不抛出', async () => {
  invalidatePlazaSwitchCache()
  assert.equal(await ensurePlazaSwitch({ fetcher: async () => ({ enabled: false }) }), false)
  assert.equal(getPlazaSwitchEnabled(), false)

  invalidatePlazaSwitchCache()
  const retainedClosed = await ensurePlazaSwitch({
    fetcher: async () => { throw new Error('network down') },
  })
  assert.equal(retainedClosed, false, '失败时应保留上次确认的关闭状态')
  assert.equal(getPlazaSwitchEnabled(), false)

  invalidatePlazaSwitchCache()
  assert.equal(await ensurePlazaSwitch({ fetcher: async () => ({ enabled: true }) }), true)
  invalidatePlazaSwitchCache()
  const retainedOpen = await ensurePlazaSwitch({
    fetcher: async () => { throw new Error('timeout') },
  })
  assert.equal(retainedOpen, true)
})

test('默认值语义：非法负载按开启兜底并更新缓存值', async () => {
  invalidatePlazaSwitchCache()
  assert.equal(await ensurePlazaSwitch({ fetcher: async () => null }), true)
  assert.equal(getPlazaSwitchEnabled(), true)

  invalidatePlazaSwitchCache()
  assert.equal(await ensurePlazaSwitch({ fetcher: async () => ({ enabled: '0' }) }), true)
  assert.equal(getPlazaSwitchEnabled(), true)
})

test('resolvePublicFallbackRoute：开关开启落恋爱广场，关闭落「我的」', () => {
  setPlazaSwitchEnabledForTests(true)
  assert.equal(resolvePublicFallbackRoute(), '/pages/plaza/index')

  setPlazaSwitchEnabledForTests(false)
  assert.equal(resolvePublicFallbackRoute(), '/pages/profile/profile')

  // 用例结束后恢复默认开启，避免影响后续协作用例。
  setPlazaSwitchEnabledForTests(true)
  assert.equal(resolvePublicFallbackRoute(), '/pages/plaza/index')
})

test('isPlazaSwitchLoaded：查询前为 false，完成后为 true（失败兜底也算已加载）', async () => {
  invalidatePlazaSwitchCache()
  assert.equal(isPlazaSwitchLoaded(), false)
  await ensurePlazaSwitch({ fetcher: async () => ({ enabled: true }) })
  assert.equal(isPlazaSwitchLoaded(), true)

  invalidatePlazaSwitchCache()
  assert.equal(isPlazaSwitchLoaded(), false)
  await ensurePlazaSwitch({ fetcher: async () => { throw new Error('network down') } })
  assert.equal(isPlazaSwitchLoaded(), true)
})
