import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'

/**
 * 空间编辑工作台 · 相册 tab 多图笔记适配测试。
 *
 * 覆盖：
 * - 列表卡片按笔记展示，封面取 images[0]，空则回退 url（旧单图数据）；
 * - 多图笔记展示「N 张」角标，单图不展示；
 * - 分页仍按笔记行（后端已按 photo 行返回），total / totalPages 语义不变；
 * - photoPageSeq 竞态守卫保持有效：过期响应不覆盖新结果。
 */

const storage = new Map()
const requests = []
const handlers = new Map()
const navigations = []
const toasts = []
let pageOptions = null

const studioWxml = readFileSync(
  new URL('../miniprogram/pages/space-studio/index.wxml', import.meta.url),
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
  },
  navigateBack() {
    navigations.push({ type: 'navigateBack', url: 'back' })
  },
  showToast(options) {
    toasts.push(options && options.title)
  },
  showModal(options) {
    if (typeof options.success === 'function') {
      queueMicrotask(() => options.success({ confirm: true }))
    }
  },
}

let currentPages = [{ route: 'pages/space-studio/index', options: {} }]
globalThis.getCurrentPages = () => currentPages
globalThis.getApp = () => ({ globalData: {} })
globalThis.Page = (options) => {
  pageOptions = options
}

const sessionState = await import('../miniprogram/utils/session-state.js')
await import('../miniprogram/pages/space-studio/index.js')

function ok(data) {
  return { statusCode: 200, data: { success: true, data } }
}

const NORMAL_SPACE = {
  spaceId: 202,
  status: 1,
  spaceName: '两个人的空间',
  memberCount: 2,
  currentUserRole: 1,
  creator: true,
}

function prepareSession() {
  storage.clear()
  storage.set('amour_token', 'token-a')
  storage.set('amour_permissions', ['frontend:photo:query', 'frontend:photo:manage'])
  handlers.set('/user/profile', options => options.success(ok({
    username: 'u',
    displayName: '测试用户',
    avatar: '',
    passwordSet: false,
    permissions: ['frontend:photo:query', 'frontend:photo:manage'],
  })))
  handlers.set('/space/status', options => options.success(ok(NORMAL_SPACE)))
}

function createPage() {
  if (!pageOptions) throw new Error('页面未注册')
  const instance = Object.create(null)
  Object.keys(pageOptions).forEach((key) => {
    if (key === 'data') return
    if (typeof pageOptions[key] === 'function') instance[key] = pageOptions[key]
  })
  instance.data = JSON.parse(JSON.stringify(pageOptions.data || {}))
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
  instance.destroy = () => {
    if (typeof instance.onUnload === 'function') instance.onUnload()
  }
  return instance
}

async function settle() {
  for (let i = 0; i < 12; i += 1) await new Promise(resolve => setTimeout(resolve, 0))
}

test.beforeEach(() => {
  storage.clear()
  requests.length = 0
  handlers.clear()
  navigations.length = 0
  toasts.length = 0
  sessionState.resetForTests()
  currentPages = [{ route: 'pages/space-studio/index', options: {} }]
})

test('相册列表按笔记消费 images：封面取首图、多图显示张数角标', async () => {
  prepareSession()
  handlers.set('/photo/manage/page', options => options.success(ok({
    current: 1,
    size: 10,
    total: 3,
    records: [
      {
        id: 9,
        title: '春游',
        photoCategoryId: 22,
        categoryName: '旅行',
        url: 'https://cdn.example.com/a.jpg',
        images: ['https://cdn.example.com/a.jpg', 'https://cdn.example.com/b.jpg', 'https://cdn.example.com/c.jpg'],
        takenTime: '2024-04-01 10:30:00',
        visibility: 0,
        reviewStatus: 1,
        isCover: false,
      },
      {
        id: 10,
        title: '旧单图',
        url: '/upload/legacy.jpg',
        takenTime: '2024-05-01 11:00:00',
        visibility: 0,
        reviewStatus: 1,
        isCover: true,
      },
    ],
  })))

  const page = createPage()
  page.photoPageSeq = 0
  try {
    await page.loadPhotoPage(1)

    const [note, legacy] = page.data.photos
    assert.deepEqual(note.images, [
      'https://cdn.example.com/a.jpg',
      'https://cdn.example.com/b.jpg',
      'https://cdn.example.com/c.jpg',
    ])
    assert.equal(note.coverUrl, 'https://cdn.example.com/a.jpg', '列表封面取 images[0]')
    assert.equal(note.imageCountText, '3 张')

    assert.deepEqual(legacy.images, ['/upload/legacy.jpg'], '旧单图数据回退 [url]')
    assert.equal(legacy.coverUrl, '/upload/legacy.jpg', '无 images 时回退 url，卡片不会空白')
    assert.equal(legacy.imageCountText, '', '单图不显示张数角标')

    assert.equal(page.data.photoTotal, 3, '分页按笔记行统计')
    assert.equal(page.data.photoTotalPages, 1)
    assert.equal(page.data.photoCurrent, 1)
  } finally {
    page.destroy()
  }
})

test('相册列表卡片模板消费 coverUrl 与张数角标', () => {
  assert.match(studioWxml, /src="\{\{item\.coverUrl \|\| item\.url\}\}"/, '卡片封面优先首图、回退 url')
  assert.match(studioWxml, /item\.imageCountText/, '多图笔记展示张数角标')
})

test('相册分页：过期响应被 photoPageSeq 丢弃，不覆盖新结果', async () => {
  prepareSession()
  let firstOptions = null
  handlers.set('/photo/manage/page', (options) => {
    if (!firstOptions) {
      firstOptions = options
      return
    }
    options.success(ok({
      current: 1,
      size: 10,
      total: 1,
      records: [{ id: 21, title: '新结果', images: ['/upload/new.jpg'] }],
    }))
  })

  const page = createPage()
  page.photoPageSeq = 0
  try {
    const stale = page.loadPhotoPage(1)
    await settle()
    await page.loadPhotoPage(1)
    assert.deepEqual(page.data.photos.map(item => item.id), [21])

    // 第一个请求此时才返回：requestId 已过期，必须被忽略
    firstOptions.success(ok({
      current: 1,
      size: 10,
      total: 1,
      records: [{ id: 20, title: '过期结果', images: ['/upload/old.jpg'] }],
    }))
    await stale
    assert.deepEqual(page.data.photos.map(item => item.id), [21], '过期响应不能覆盖新结果')
  } finally {
    page.destroy()
  }
})
