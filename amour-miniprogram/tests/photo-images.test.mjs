import test from 'node:test'
import assert from 'node:assert/strict'
import { createRequire } from 'node:module'

/**
 * 相册多图笔记契约测试（小程序侧）。
 *
 * 统一契约：字段名 images（有序字符串数组，images[0] 即封面），上限 9 张，
 * 读取侧 images 为空时回退 [url]，保存时 url 由 images[0] 派生。
 * 覆盖：规则层（normalize / validate / build payload）与接口层（savePhoto 请求体、
 * 列表 / 详情 VO 读取回退）。
 */

const require = createRequire(import.meta.url)

const storage = new Map()
const requests = []
let responseHandler = null

globalThis.wx = {
  getAccountInfoSync: () => ({ miniProgram: { envVersion: 'release' } }),
  getStorageSync: key => (storage.has(key) ? storage.get(key) : ''),
  setStorageSync: (key, value) => storage.set(key, value),
  removeStorageSync: key => storage.delete(key),
  request(options) {
    requests.push(options)
    if (responseHandler) responseHandler(options, requests.length)
  },
}

const rules = require('../miniprogram/utils/space-content-rules.js')
const api = require('../miniprogram/utils/space-content-api.js')

const IMAGES = [
  'https://cdn.example.com/a.jpg',
  'https://cdn.example.com/b.jpg',
  '/upload/c.jpg',
]

test.beforeEach(() => {
  requests.length = 0
  responseHandler = null
  storage.clear()
})

function okBody(data) {
  return { statusCode: 200, data: { success: true, data } }
}

/** 请求体在 request 层既可能已序列化，也可能是原始对象，两种都接受。 */
function requestBody(options) {
  const data = options && options.data
  return typeof data === 'string' ? JSON.parse(data) : data
}

/* -------------------- 规则层 -------------------- */

test('相册笔记图片上限为 9 张', () => {
  assert.equal(rules.MAX_PHOTO_IMAGES, 9)
})

test('normalizePhotoImages 保序去空白，空数组回退 url，无图返回空数组', () => {
  assert.deepEqual(rules.normalizePhotoImages({ images: IMAGES }), IMAGES)
  assert.deepEqual(
    rules.normalizePhotoImages({ images: ['  https://cdn.example.com/a.jpg  ', '', '   ', '/upload/b.jpg'] }),
    ['https://cdn.example.com/a.jpg', '/upload/b.jpg'],
    '空白项被丢弃、顺序保持不变',
  )
  assert.deepEqual(
    rules.normalizePhotoImages({ images: [], url: 'https://cdn.example.com/legacy.jpg' }),
    ['https://cdn.example.com/legacy.jpg'],
    '旧单图数据回退 [url]',
  )
  assert.deepEqual(rules.normalizePhotoImages({ url: '/upload/only.jpg' }), ['/upload/only.jpg'])
  assert.deepEqual(rules.normalizePhotoImages({}), [], '完全没有图片时返回空数组')
  assert.deepEqual(rules.normalizePhotoImages(null), [], '空记录不抛错')
  assert.deepEqual(rules.normalizePhotoImages(IMAGES), IMAGES, '裸数组同样可用')
  const source = { images: ['https://cdn.example.com/a.jpg'] }
  const normalized = rules.normalizePhotoImages(source)
  normalized.push('https://cdn.example.com/mutated.jpg')
  assert.deepEqual(source.images, ['https://cdn.example.com/a.jpg'], '返回新数组，不污染入参')
})

test('normalizePhotoImages 对重复地址保序去重，保留首次出现', () => {
  assert.deepEqual(
    rules.normalizePhotoImages({
      images: [
        'https://cdn.example.com/a.jpg',
        'https://cdn.example.com/b.jpg',
        'https://cdn.example.com/a.jpg',
        ' /upload/c.jpg ',
        'https://cdn.example.com/b.jpg',
        '/upload/c.jpg',
      ],
    }),
    ['https://cdn.example.com/a.jpg', 'https://cdn.example.com/b.jpg', '/upload/c.jpg'],
    '重复项保留首次出现，顺序与后端 LinkedHashSet 插入序一致',
  )
  assert.deepEqual(
    rules.normalizePhotoImages(['/upload/same.jpg', '/upload/same.jpg', '/upload/same.jpg']),
    ['/upload/same.jpg'],
    '裸数组同样去重',
  )
  assert.deepEqual(
    rules.normalizePhotoImages({
      images: ['/upload/dup.jpg', '/upload/dup.jpg'],
      url: '/upload/dup.jpg',
    }),
    ['/upload/dup.jpg'],
    '去重后非空时不回退 url，重复的 url 也不会被重复追加',
  )
  assert.deepEqual(
    rules.normalizePhotoImages({ images: ['__proto__', 'constructor', '__proto__', 'constructor'] }),
    ['__proto__', 'constructor'],
    '去重表不继承 Object.prototype，特殊键名不会被误判为已存在',
  )
})

test('normalizePhotoImages 最多返回 MAX_PHOTO_IMAGES 张，超出截断', () => {
  const eleven = Array.from({ length: 11 }, (_, i) => `/upload/${i}.jpg`)
  assert.equal(rules.MAX_PHOTO_IMAGES, 9)
  assert.deepEqual(
    rules.normalizePhotoImages({ images: eleven }),
    eleven.slice(0, 9),
    '超出部分被截断，保留前 9 张且顺序不变',
  )
  assert.equal(rules.normalizePhotoImages({ images: eleven }).length, rules.MAX_PHOTO_IMAGES)
  assert.deepEqual(
    rules.normalizePhotoImages({ images: ['/upload/a.jpg', '/upload/a.jpg', ...eleven] }),
    ['/upload/a.jpg', ...eleven.slice(0, 8)],
    '先去重再截断，重复项不会占用名额',
  )
  assert.deepEqual(
    rules.normalizePhotoImages({ images: Array.from({ length: 9 }, (_, i) => `/upload/${i}.jpg`) }),
    Array.from({ length: 9 }, (_, i) => `/upload/${i}.jpg`),
    '正好 9 张时原样返回',
  )
})

test('normalizePhotoImages 空输入与全非法输入仍回退 url', () => {
  assert.deepEqual(
    rules.normalizePhotoImages({
      images: ['', '   ', null, undefined],
      url: '  https://cdn.example.com/legacy.jpg  ',
    }),
    ['https://cdn.example.com/legacy.jpg'],
    '全部空白项时回退 url，且 url 被 trim',
  )
  assert.deepEqual(
    rules.normalizePhotoImages({ images: [], url: '   ' }),
    [],
    'url 也是空白时返回空数组',
  )
  assert.deepEqual(rules.normalizePhotoImages({ images: ['  ', ''] }), [], '无 url 且全空白时返回空数组')
})

test('validatePhotoImages 校验 1..9 张、长度与地址格式', () => {
  assert.match(rules.validatePhotoImages({ images: [] }), /请先上传照片/)
  assert.equal(rules.validatePhotoImages({ images: IMAGES }), '')
  assert.equal(
    rules.validatePhotoImages({ images: Array.from({ length: 9 }, (_, i) => `/upload/${i}.jpg`) }),
    '',
    '9 张属于合法范围',
  )
  assert.match(
    rules.validatePhotoImages({ images: Array.from({ length: 10 }, (_, i) => `/upload/${i}.jpg`) }),
    /最多上传 9 张照片/,
  )
  assert.match(rules.validatePhotoImages({ images: [`/upload/${'a'.repeat(500)}.jpg`] }), /不能超过 500/)
  assert.match(rules.validatePhotoImages({ images: ['ftp://cdn.example.com/a.jpg'] }), /格式不正确/)
  assert.match(rules.validatePhotoImages({ images: ['https://cdn.example.com/a b.jpg'] }), /格式不正确/)
  assert.match(rules.validatePhotoImages({ images: ['javascript:alert(1)'] }), /格式不正确/)
  assert.equal(rules.validatePhotoImages({ url: 'https://cdn.example.com/legacy.jpg' }), '')
})

test('validatePhotoForm 接受 images 数组，也兼容只有 url 的旧表单', () => {
  const base = { photoCategoryId: 7 }
  assert.equal(rules.validatePhotoForm({ ...base, images: IMAGES }), '')
  assert.equal(rules.validatePhotoForm({ ...base, url: 'https://cdn.example.com/legacy.jpg' }), '')
  assert.match(rules.validatePhotoForm({ ...base, images: [] }), /请先上传照片/)
  assert.match(rules.validatePhotoForm({ images: IMAGES }), /请选择照片所属分类/)
})

test('buildPhotoPayload 保留 images 顺序并用首图派生 url', () => {
  const payload = rules.buildPhotoPayload({
    id: 12,
    photoCategoryId: 3,
    title: '  春游  ',
    description: '一起看的樱花',
    images: IMAGES,
    takenDate: '2024-04-01',
    takenTime: '10:30',
    location: '公园',
    isCover: true,
    visibility: 1,
  })
  assert.deepEqual(payload.images, IMAGES)
  assert.equal(payload.url, IMAGES[0], 'url 必须等于 images[0]')
  assert.equal(payload.title, '春游')
  assert.equal(payload.id, 12)
  assert.equal(payload.takenTime, '2024-04-01 10:30:00', '既有 takenTime 字段保持')
})

test('buildPhotoPayload 旧单图表单回退为单元素 images', () => {
  const payload = rules.buildPhotoPayload({
    photoCategoryId: 3,
    url: '/upload/legacy.jpg',
    takenDate: '2024-04-01',
    takenTime: '10:30',
  })
  assert.deepEqual(payload.images, ['/upload/legacy.jpg'])
  assert.equal(payload.url, '/upload/legacy.jpg')
})

/* -------------------- 接口层 -------------------- */

test('savePhoto 请求体携带 images 并以首图派生 url', async () => {
  responseHandler = options => options.success(okBody({ id: 1 }))
  await api.savePhoto({ photoCategoryId: 2, images: IMAGES, title: '春游' })
  const body = requestBody(requests[0])
  assert.deepEqual(body.images, IMAGES)
  assert.equal(body.url, IMAGES[0])
  assert.equal(body.photoCategoryId, 2)
})

test('savePhoto 兼容旧调用：只有 url 时补出 images', async () => {
  responseHandler = options => options.success(okBody({ id: 2 }))
  await api.savePhoto({ photoCategoryId: 2, url: '/upload/legacy.jpg' })
  const body = requestBody(requests[0])
  assert.deepEqual(body.images, ['/upload/legacy.jpg'])
  assert.equal(body.url, '/upload/legacy.jpg')
})

test('savePhoto 无图时发送空 images，不伪造 url', async () => {
  responseHandler = options => options.success(okBody({ id: 3 }))
  await api.savePhoto({ photoCategoryId: 2 })
  const body = requestBody(requests[0])
  assert.deepEqual(body.images, [])
  assert.equal(body.url, undefined)
})

test('normalizePhotoRecord / normalizePhotoList 读取侧回退 [url]', () => {
  assert.deepEqual(api.normalizePhotoRecord({ id: 1, images: IMAGES }).images, IMAGES)
  assert.deepEqual(api.normalizePhotoRecord({ id: 2, url: '/upload/legacy.jpg' }).images, ['/upload/legacy.jpg'])
  assert.deepEqual(api.normalizePhotoRecord({ id: 3, images: [] }).images, [], '没有 url 时保持空数组')
  assert.equal(api.normalizePhotoRecord({ id: 4, url: '/upload/a.jpg' }).url, '/upload/a.jpg', '其余字段透传')

  const list = api.normalizePhotoList([
    { id: 1, images: IMAGES },
    { id: 2, url: '/upload/legacy.jpg' },
  ])
  assert.deepEqual(list.map(item => item.images), [IMAGES, ['/upload/legacy.jpg']])
  assert.deepEqual(api.normalizePhotoList(null), [], '非数组安全降级')
})

test('fetchPhotoManagePage 对每条记录做 images 归一化', async () => {
  responseHandler = options =>
    options.success(okBody({ current: 1, size: 10, total: 2, records: [{ id: 1, url: '/upload/a.jpg' }] }))
  const page = await api.fetchPhotoManagePage(1, 10)
  assert.deepEqual(page.records[0].images, ['/upload/a.jpg'])
  assert.equal(page.total, 2)
})
