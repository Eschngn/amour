import test from 'node:test'
import assert from 'node:assert/strict'

/**
 * 恋爱相册列表页（pages/photo/photo）多图笔记适配测试。
 *
 * 用最小运行时桩加载真实页面定义，覆盖：
 * - 列表统一消费 images 数组，空则回退 [url]，封面取首图；
 * - 旧单图数据仍能正常展示（回退 [url]），没有图片的记录被过滤掉；
 * - number 序号按整个列表的真实位置生成，分页追加不会从 01 重来；
 * - 打开详情时写入缓存的集合与 eventChannel 载荷都带 images。
 */

const storage = new Map()
const requests = []
const handlers = new Map()
const navigations = []
const emits = []
let componentOptions = null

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
    requests.push({ method: options.method || 'GET', path, data: options.data })
    const handler = handlers.get(path)
    if (!handler) {
      options.success({ statusCode: 200, data: { success: true, data: null } })
      return
    }
    handler(options)
  },
  login(options) {
    if (options && options.success) options.success({ code: 'mock-code' })
  },
  reLaunch(options) {
    navigations.push({ type: 'reLaunch', url: options && options.url })
  },
  navigateTo(options) {
    navigations.push({ type: 'navigateTo', url: options && options.url })
    if (options && options.success) {
      options.success({ eventChannel: { emit: (name, payload) => emits.push({ name, payload }) } })
    }
  },
  showToast(options) {
    navigations.push({ type: 'toast', url: options && options.title })
  },
}

let currentPages = [{ route: 'pages/photo/photo' }]
globalThis.getCurrentPages = () => currentPages
globalThis.getApp = () => ({ globalData: {} })
globalThis.Component = (options) => {
  componentOptions = options
}

const sessionState = await import('../miniprogram/utils/session-state.js')
await import('../miniprogram/pages/photo/photo.ts')

function ok(data) {
  return { statusCode: 200, data: { success: true, data } }
}

const PERMISSIONS = ['frontend:photo:query']

function prepareSession() {
  storage.clear()
  storage.set('amour_token', 'token-a')
  storage.set('amour_permissions', PERMISSIONS)
  handlers.set('/user/profile', options => options.success(ok({
    username: 'u',
    displayName: '测试用户',
    avatar: '',
    passwordSet: false,
    permissions: PERMISSIONS,
  })))
  handlers.set('/space/status', options => options.success(ok({
    spaceId: 202,
    status: 1,
    spaceName: '两个人的空间',
    memberCount: 2,
    currentUserRole: 1,
    creator: true,
  })))
  handlers.set('/photo/categories', options => options.success(ok([{ id: 22, categoryName: '旅行' }])))
}

function createInstance() {
  const instance = Object.create(null)
  const options = componentOptions
  Object.keys(options.methods || {}).forEach((key) => {
    instance[key] = options.methods[key]
  })
  instance.data = JSON.parse(JSON.stringify(options.data || {}))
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
    if (callback) callback()
  }
  return instance
}

async function settle() {
  for (let i = 0; i < 16; i += 1) await new Promise(resolve => setTimeout(resolve, 0))
}

async function attachAndLoad(pageResult) {
  prepareSession()
  handlers.set('/photo/page', options => options.success(ok(pageResult)))
  const instance = createInstance()
  await componentOptions.lifetimes.attached.call(instance)
  await settle()
  return instance
}

test.beforeEach(() => {
  storage.clear()
  requests.length = 0
  handlers.clear()
  navigations.length = 0
  emits.length = 0
  sessionState.resetForTests()
})

test('列表：images 数组按顺序消费，封面取首图，序号按真实位置生成', async () => {
  const page = await attachAndLoad({
    current: 1,
    size: 6,
    total: 2,
    records: [
      {
        id: 9,
        title: '春游',
        description: '樱花',
        categoryName: '旅行',
        url: 'https://cdn.example.com/a.jpg',
        images: ['https://cdn.example.com/a.jpg', 'https://cdn.example.com/b.jpg', 'https://cdn.example.com/c.jpg'],
        takenTime: '2024-04-01 10:30:00',
        location: '公园',
      },
      {
        id: 10,
        title: '海边',
        url: 'https://cdn.example.com/d.jpg',
        images: ['https://cdn.example.com/d.jpg'],
        takenTime: '2024-05-01 11:00:00',
      },
    ],
  })

  assert.equal(page.data.photos.length, 2)
  const first = page.data.photos[0]
  assert.deepEqual(first.images, [
    'https://cdn.example.com/a.jpg',
    'https://cdn.example.com/b.jpg',
    'https://cdn.example.com/c.jpg',
  ])
  assert.equal(first.coverUrl, 'https://cdn.example.com/a.jpg', '封面取首图')
  assert.equal(first.url, 'https://cdn.example.com/a.jpg', 'url 与首图保持一致')
  assert.equal(first.imageCount, 3)
  assert.equal(first.number, '01', '序号保留既有补零格式')

  const second = page.data.photos[1]
  assert.equal(second.coverUrl, 'https://cdn.example.com/d.jpg')
  assert.equal(second.imageCount, 1)
  assert.equal(second.number, '02')
})

test('列表：旧单图数据回退为 [url]，无图记录被过滤', async () => {
  const page = await attachAndLoad({
    current: 1,
    size: 6,
    total: 2,
    records: [
      { id: 11, title: '旧数据', url: '/upload/legacy.jpg', takenTime: '2024-06-01 09:00:00' },
      { id: 12, title: '没有图', url: '', images: [], takenTime: '2024-06-02 09:00:00' },
    ],
  })
  assert.equal(page.data.photos.length, 1, '没有可用图片的记录不进入列表')
  const legacy = page.data.photos[0]
  assert.deepEqual(legacy.images, ['/upload/legacy.jpg'], '空 images 回退 [url]')
  assert.equal(legacy.coverUrl, '/upload/legacy.jpg')
  assert.equal(legacy.number, '01')
})

test('列表：分页追加时序号接着全局位置继续', async () => {
  const page = await attachAndLoad({
    current: 1,
    size: 6,
    total: 8,
    records: Array.from({ length: 6 }, (_, i) => ({
      id: 100 + i,
      title: `第 ${i + 1} 条`,
      images: [`/upload/p1-${i}.jpg`],
      takenTime: '2024-06-01 09:00:00',
    })),
  })
  assert.equal(page.data.photos.length, 6)
  assert.equal(page.data.photos[5].number, '06')
  assert.equal(page.data.hasMore, true)

  handlers.set('/photo/page', options => options.success(ok({
    current: 2,
    size: 6,
    total: 8,
    records: [
      { id: 200, title: '第 7 条', images: ['/upload/p2-0.jpg'], takenTime: '2024-06-01 09:00:00' },
      { id: 201, title: '第 8 条', images: ['/upload/p2-1.jpg'], takenTime: '2024-06-01 09:00:00' },
    ],
  })))
  page.loadMore()
  await settle()

  assert.equal(page.data.photos.length, 8)
  assert.equal(page.data.photos[6].number, '07', '追加项延续全局序号')
  assert.equal(page.data.photos[7].number, '08')
  assert.equal(page.data.hasMore, false)
})

test('打开详情：缓存与 eventChannel 载荷都带 images 数组', async () => {
  const page = await attachAndLoad({
    current: 1,
    size: 6,
    total: 1,
    records: [
      {
        id: 9,
        title: '春游',
        images: ['https://cdn.example.com/a.jpg', 'https://cdn.example.com/b.jpg'],
        url: 'https://cdn.example.com/a.jpg',
        takenTime: '2024-04-01 10:30:00',
      },
    ],
  })

  page.openPhotoDetail({ currentTarget: { dataset: { index: 0 } } })

  const stored = storage.get('photoDetailCollection')
  assert.ok(Array.isArray(stored))
  assert.deepEqual(stored[0].images, ['https://cdn.example.com/a.jpg', 'https://cdn.example.com/b.jpg'])
  assert.equal(stored[0].coverUrl, 'https://cdn.example.com/a.jpg')

  assert.equal(emits.length, 1)
  assert.equal(emits[0].name, 'photoData')
  assert.equal(emits[0].payload.index, 0)
  assert.equal(emits[0].payload.photos.length, 1)
  assert.deepEqual(
    emits[0].payload.photos[0].images,
    ['https://cdn.example.com/a.jpg', 'https://cdn.example.com/b.jpg'],
    'eventChannel 载荷同样携带 images',
  )
  assert.ok(navigations.some(item => /photo-detail\/photo-detail\?id=9/.test(String(item.url))), '跳转到详情页')
})
