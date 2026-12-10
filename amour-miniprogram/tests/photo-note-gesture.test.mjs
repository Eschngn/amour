import test from 'node:test'
import assert from 'node:assert/strict'

/**
 * 相册笔记多图编辑（space-content-editor kind=photo）与详情手势分层的页面级测试。
 *
 * 用最小运行时桩加载真实页面定义，覆盖：
 * - 多选上传：一次补满剩余额度（上限 9），逐张上传、逐项失败提示、已成功的不丢失；
 * - 编辑回填 images；旧数据只有 url 时回退为 [url]；
 * - 单张删除、上移 / 下移排序、长按拖动排序（复用既有拖动结构）；
 * - 保存提交 images 且 url 由首图派生；
 * - photo-detail：笔记内图片左右浏览（跟手位移 / 张数指示 / 边界回弹）、
 *   左边缘右滑返回优先、纵向滚动不误判、横向滑动时页面滚动锁定、
 *   快速连续滑动与 touchcancel / 卸载 / 隐藏的状态清理、touchmove 只更新标量。
 */

/* -------------------- 运行时桩 -------------------- */

const storage = new Map()
const requests = []
const handlers = new Map()
const navigations = []
const toasts = []
const previews = []
const uploads = []
let chooseMediaQueue = []
let uploadFailures = new Set()
let pageOptions = null
let currentPages = []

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
  uploadFile(options) {
    uploads.push(options.filePath)
    const filePath = String(options.filePath || '')
    if (uploadFailures.has(filePath)) {
      options.success({ statusCode: 200, data: { success: false, message: '上传被打断', errorCode: '20001' } })
      return
    }
    options.success({
      statusCode: 200,
      data: JSON.stringify({ success: true, data: { url: `https://cdn.example.com${filePath}` } }),
    })
  },
  chooseMedia(options) {
    // 微信选择器自身会按 count 截断，桩这里同样截断，保证「剩余额度」语义真实
    const files = (chooseMediaQueue.shift() || []).slice(0, Number(options.count) || 1)
    options.success({ tempFiles: files.map(tempFilePath => ({ tempFilePath })) })
  },
  getSystemInfoSync: () => ({ windowWidth: 375 }),
  getWindowInfo: () => ({ windowWidth: 375 }),
  login(options) {
    if (options && options.success) options.success({ code: 'mock-code' })
  },
  reLaunch(options) {
    navigations.push({ type: 'reLaunch', url: options && options.url })
  },
  redirectTo(options) {
    navigations.push({ type: 'redirectTo', url: options && options.url })
  },
  switchTab(options) {
    navigations.push({ type: 'switchTab', url: options && options.url })
  },
  navigateTo(options) {
    navigations.push({ type: 'navigateTo', url: options && options.url })
  },
  navigateBack(options) {
    navigations.push({ type: 'navigateBack', url: 'back' })
  },
  showToast(options) {
    toasts.push(options && options.title)
  },
  previewImage(options) {
    previews.push(options)
  },
  showModal(options) {
    if (typeof options.success === 'function') {
      queueMicrotask(() => options.success({ confirm: true }))
    }
  },
}

globalThis.getCurrentPages = () => currentPages
globalThis.getApp = () => ({ globalData: {} })

/** 记录每个模块注册的页面选项；两个页面共用同一个桩，用 route 区分。 */
const registeredPages = []
globalThis.Page = (options) => {
  pageOptions = options
  registeredPages.push(options)
}

const sessionState = await import('../miniprogram/utils/session-state.js')
const { SESSION_STATUS } = await import('../miniprogram/utils/session-constants.js')
await import('../miniprogram/pages/space-content-editor/index.js')
const editorOptions = registeredPages[0]
await import('../miniprogram/pages/photo-detail/photo-detail.js')
const detailOptions = registeredPages[1]
if (!editorOptions || !detailOptions) throw new Error('页面未注册')

function ok(data) {
  return { statusCode: 200, data: { success: true, data } }
}

function fail(code, message) {
  return { statusCode: 200, data: { success: false, errorCode: code, message } }
}

const NORMAL_SPACE = {
  spaceId: 202,
  status: 1,
  spaceName: '两个人的空间',
  memberCount: 2,
  currentUserRole: 1,
  creator: true,
}

function prepareSession(space = NORMAL_SPACE, permissions = ['frontend:photo:query', 'frontend:photo:manage']) {
  storage.clear()
  storage.set('amour_token', 'token-a')
  storage.set('amour_permissions', permissions)
  handlers.set('/user/profile', options => options.success(ok({
    username: 'u',
    displayName: '测试用户',
    avatar: '',
    passwordSet: false,
    permissions,
  })))
  handlers.set('/space/status', options => options.success(ok(space)))
}

function createInstance(options) {
  const instance = Object.create(null)
  Object.keys(options).forEach((key) => {
    if (key === 'data') return
    if (typeof options[key] === 'function') instance[key] = options[key]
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

function wait(ms) {
  return new Promise(resolve => setTimeout(resolve, ms))
}

function bodyOf(entry) {
  const data = entry && entry.data
  return typeof data === 'string' ? JSON.parse(data) : data
}

async function openPhotoEditor(item = null) {
  prepareSession()
  handlers.set('/photo/manage/categories', options => options.success(ok([{ id: 22, categoryName: '旅行' }])))
  handlers.set('/photo/manage/page', options => options.success(ok({
    current: 1,
    size: 100,
    total: item ? 1 : 0,
    records: item ? [item] : [],
  })))
  handlers.set('/photo/manage/photo/save', options => options.success(ok({ id: 5 })))

  currentPages = [{ route: 'pages/space-studio/index' }, { route: 'pages/space-content-editor/index' }]
  const page = createInstance(editorOptions)
  page.onLoad({ kind: 'photo', id: item ? String(item.id) : '', categoryId: '22' })
  await settle()
  return page
}

function photoRecord(overrides = {}) {
  return {
    id: 9,
    photoCategoryId: 22,
    title: '春游',
    description: '樱花',
    url: 'https://cdn.example.com/legacy-a.jpg',
    images: ['https://cdn.example.com/a.jpg', 'https://cdn.example.com/b.jpg'],
    takenTime: '2024-04-01 10:30:00',
    location: '公园',
    isCover: false,
    visibility: 0,
    ...overrides,
  }
}

test.beforeEach(() => {
  storage.clear()
  requests.length = 0
  handlers.clear()
  navigations.length = 0
  toasts.length = 0
  previews.length = 0
  uploads.length = 0
  chooseMediaQueue = []
  uploadFailures = new Set()
  sessionState.resetForTests()
  currentPages = []
})

/* -------------------- 编辑器：回填与上传 -------------------- */

test('编辑模式回填 images 与张数统计', async () => {
  const page = await openPhotoEditor(photoRecord())
  assert.deepEqual(page.data.form.images, [
    'https://cdn.example.com/a.jpg',
    'https://cdn.example.com/b.jpg',
  ])
  assert.equal(page.data.form.url, 'https://cdn.example.com/a.jpg', 'url 由首图派生')
  assert.equal(page.data.photoImageCount, 2)
  assert.equal(page.data.photoCanAdd, 7)
  assert.equal(page.data.photoMaxImages, 9)
})

test('旧单图数据回填为单元素 images', async () => {
  const page = await openPhotoEditor({ id: 9, photoCategoryId: 22, url: '/upload/only.jpg', takenTime: '2024-04-01 10:30:00' })
  assert.deepEqual(page.data.form.images, ['/upload/only.jpg'])
  assert.equal(page.data.photoImageCount, 1)
  assert.equal(page.data.photoCanAdd, 8)
})

test('多选上传：一次只补满剩余额度，逐张写入 images 并更新进度', async () => {
  const page = await openPhotoEditor()
  // 已选 7 张，剩余 2 张额度，即使选择了 5 个文件也只上传 2 张
  page.setData({ uploading: false, 'form.images': Array.from({ length: 7 }, (_, i) => `/upload/x${i}.jpg`) })
  chooseMediaQueue.push(['wxfile://tmp/1.jpg', 'wxfile://tmp/2.jpg', 'wxfile://tmp/3.jpg'])

  const pending = page.choosePhotoImages()
  await settle()
  await pending

  assert.deepEqual(uploads, ['wxfile://tmp/1.jpg', 'wxfile://tmp/2.jpg'], '只上传剩余额度内的图片')
  assert.equal(page.data.form.images.length, 9)
  assert.equal(page.data.form.url, '/upload/x0.jpg', '首图不变，封面仍是第一张')
  assert.equal(page.data.photoCanAdd, 0)
  assert.equal(page.data.uploading, false)
  assert.deepEqual(page.data.photoUploadFailed, [])
})

test('上传失败逐项提示，已成功的图片不丢失', async () => {
  const page = await openPhotoEditor()
  chooseMediaQueue.push(['wxfile://tmp/ok.jpg', 'wxfile://tmp/bad.jpg'])
  uploadFailures.add('wxfile://tmp/bad.jpg')

  const pending = page.choosePhotoImages()
  await settle()
  await pending

  assert.deepEqual(page.data.form.images, ['https://cdn.example.comwxfile://tmp/ok.jpg'])
  assert.equal(page.data.photoUploadFailed.length, 1)
  assert.match(page.data.photoUploadFailed[0], /第 2 张/)
  assert.equal(page.data.uploading, false)
  assert.match(page.data.formError, /1 张图片上传失败/)
})

test('已达 9 张时不再发起选择', async () => {
  const page = await openPhotoEditor()
  page.setData({ 'form.images': Array.from({ length: 9 }, (_, i) => `/upload/f${i}.jpg`) })
  chooseMediaQueue.push(['wxfile://tmp/extra.jpg'])
  await page.choosePhotoImages()
  assert.equal(uploads.length, 0)
  assert.ok(toasts.some(title => /最多上传 9 张/.test(String(title))))
})

test('单张删除与上移 / 下移排序保持首图为封面', async () => {
  const page = await openPhotoEditor(photoRecord())
  page.onRemoveImage({ currentTarget: { dataset: { index: 0 } } })
  assert.deepEqual(page.data.form.images, ['https://cdn.example.com/b.jpg'], '删除首图后次图成为封面')
  assert.equal(page.data.form.url, 'https://cdn.example.com/b.jpg')

  page.setData({ 'form.images': ['/upload/a.jpg', '/upload/b.jpg', '/upload/c.jpg'], 'form.url': '/upload/a.jpg' })
  page.onMoveImage({ currentTarget: { dataset: { index: 2, direction: 'up' } } })
  assert.deepEqual(page.data.form.images, ['/upload/a.jpg', '/upload/c.jpg', '/upload/b.jpg'])

  page.onMoveImage({ currentTarget: { dataset: { index: 0, direction: 'down' } } })
  assert.deepEqual(page.data.form.images, ['/upload/c.jpg', '/upload/a.jpg', '/upload/b.jpg'])
  assert.equal(page.data.form.url, '/upload/c.jpg', '排序后 url 跟随首图')
})

test('长按拖动排序复用既有结构，仅一张时拒绝进入拖动', async () => {
  const page = await openPhotoEditor(photoRecord())
  page.onImageLongPress({ currentTarget: { dataset: { index: 0 } } })
  assert.equal(page.data.imageDragging, true)
  assert.equal(page.data.imageDragFrom, 0)

  page.onImageDragEnd({ changedTouches: [{ clientX: 10, clientY: 10 }] })
  assert.equal(page.data.imageDragging, false)
  assert.deepEqual(page.data.form.images.length, 2)

  const single = await openPhotoEditor({ id: 9, photoCategoryId: 22, url: '/upload/only.jpg' })
  single.onImageLongPress({ currentTarget: { dataset: { index: 0 } } })
  assert.equal(single.data.imageDragging, false, '只剩一张时不进入拖动')
  assert.ok(toasts.some(title => /至少保留 1 张/.test(String(title))))
})

test('保存提交 images 数组并以首图派生 url', async () => {
  const page = await openPhotoEditor(photoRecord())
  await page.onSave()
  const save = requests.find(entry => entry.path === '/photo/manage/photo/save')
  assert.ok(save, '必须调用相册保存接口')
  const body = bodyOf(save)
  assert.deepEqual(body.images, ['https://cdn.example.com/a.jpg', 'https://cdn.example.com/b.jpg'])
  assert.equal(body.url, 'https://cdn.example.com/a.jpg')
  assert.equal(body.photoCategoryId, 22)
})

test('预览图片使用整条笔记的 images 列表', async () => {
  const page = await openPhotoEditor(photoRecord())
  page.onPreviewImage({ currentTarget: { dataset: { index: 1 } } })
  assert.equal(previews.length, 1)
  assert.deepEqual(previews[0].urls, ['https://cdn.example.com/a.jpg', 'https://cdn.example.com/b.jpg'])
  assert.equal(previews[0].current, 'https://cdn.example.com/b.jpg')
})

/* -------------------- 详情：手势分层 -------------------- */

function createDetailPage(storedPhotos, index = 0) {
  currentPages = [{ route: 'pages/photo/photo' }, { route: 'pages/photo-detail/photo-detail' }]
  storage.set('photoDetailCollection', storedPhotos)
  const page = createInstance(detailOptions)
  page.pageUnloaded = false
  page.scrollOffsetPx = 0
  page.applyCollection(storedPhotos, index)
  return page
}

function touchEvent(x, y) {
  return { touches: [{ clientX: x, clientY: y }], changedTouches: [{ clientX: x, clientY: y }] }
}

function endEvent(x, y) {
  return { touches: [], changedTouches: [{ clientX: x, clientY: y }] }
}

const NOTE = {
  id: 9,
  photoCategoryId: 22,
  title: '春游',
  description: '樱花',
  url: 'https://cdn.example.com/a.jpg',
  images: ['https://cdn.example.com/a.jpg', 'https://cdn.example.com/b.jpg', 'https://cdn.example.com/c.jpg'],
  takenTime: '2024-04-01 10:30:00',
  categoryName: '旅行',
}

test('详情：一条笔记展示 images 全部图片与文字信息', () => {
  const page = createDetailPage([NOTE], 0)
  assert.deepEqual(page.data.images, NOTE.images)
  assert.equal(page.data.currentImageUrl, NOTE.images[0])
  assert.equal(page.data.imageIndicator, '1 / 3')
  assert.equal(page.data.photo.title, '春游')
  assert.equal(page.data.photos.length, 1, '仍是「多条笔记」集合结构')
  assert.equal(page.data.preloadNextUrl, NOTE.images[1], '预加载笔记内相邻图片')
})

test('详情：旧单图记录回退为 [url]', () => {
  const legacy = { ...NOTE, images: undefined, imagesAbsent: true }
  const page = createDetailPage([legacy], 0)
  assert.deepEqual(page.data.images, ['https://cdn.example.com/a.jpg'])
  assert.equal(page.data.imageIndicator, '1 / 1')
})

test('详情：横向拖动跟手位移 + 相邻图片跟手 + 页面滚动锁定', () => {
  const page = createDetailPage([NOTE], 0)
  page.onDetailTouchStart(touchEvent(200, 400))
  page.onDetailTouchMove(touchEvent(200 - 10, 402))
  assert.equal(page.data.pageScrollEnabled, false, '判定为横向后锁定页面纵向滚动')

  page.onDetailTouchMove(touchEvent(140, 404))
  assert.equal(page.data.detailOffset, -60)
  assert.equal(page.data.adjacentImageUrl, NOTE.images[1])
  assert.equal(page.data.adjacentImageNumber, '2 / 3')
  assert.equal(page.data.adjacentOffset, -60 + 375)
  assert.equal(page.data.imageIndicator, '1 / 3', '未提交前张数指示不变')
})

test('详情：超过阈值切换下一张，settle 后更新张数指示并回顶', async () => {
  const page = createDetailPage([NOTE], 0)
  page.onDetailTouchStart(touchEvent(300, 400))
  page.onDetailTouchMove(touchEvent(280, 400))
  page.onDetailTouchMove(touchEvent(150, 400))
  page.onDetailTouchEnd(endEvent(150, 400))
  assert.equal(page.data.detailTransition, true)
  await wait(320)
  assert.equal(page.data.imageIndex, 1)
  assert.equal(page.data.imageIndicator, '2 / 3')
  assert.equal(page.data.currentImageUrl, NOTE.images[1])
  assert.equal(page.data.scrollTop, 0)
  assert.equal(page.data.detailOffset, 0)
  assert.equal(page.data.detailTransition, false)
})

test('详情：首尾边界按衰减位移回弹，不切到别的笔记', async () => {
  const page = createDetailPage([NOTE], 0)
  page.onDetailTouchStart(touchEvent(300, 400))
  page.onDetailTouchMove(touchEvent(290, 400))
  page.onDetailTouchMove(touchEvent(320, 400))
  assert.equal(page.data.detailOffset, 20 * 0.28, '第一张右滑按 0.28 衰减')
  assert.equal(page.data.adjacentImageUrl, '', '边界不预加载相邻笔记')
  page.onDetailTouchEnd(endEvent(320, 400))
  await wait(320)
  assert.equal(page.data.imageIndex, 0)
  assert.equal(page.data.detailOffset, 0)
  assert.equal(page.data.photo.id, 9, '始终停留在同一笔记')
})

test('详情：左边缘右滑优先返回，行为保持（阈值内回弹、超过则返回相册）', async () => {
  const page = createDetailPage([NOTE], 0)
  page.onDetailTouchStart(touchEvent(4, 400))
  page.onDetailTouchMove(touchEvent(40, 402))
  assert.equal(page.data.backReveal, true, '边缘右滑判定为返回手势')
  assert.equal(page.data.backDragging, true)
  assert.equal(page.data.detailOffset, 36)
  assert.equal(page.data.adjacentImageUrl, '', '返回手势不预加载下一张图片')
  page.onDetailTouchEnd(endEvent(40, 402))
  await wait(320)
  assert.equal(page.data.backReveal, false, '未过阈值回弹复位')
  assert.equal(page.data.detailOffset, 0)

  const page2 = createDetailPage([NOTE], 0)
  page2.onDetailTouchStart(touchEvent(4, 400))
  page2.onDetailTouchMove(touchEvent(200, 400))
  page2.onDetailTouchEnd(endEvent(200, 400))
  await wait(320)
  assert.ok(navigations.some(item => item.type === 'navigateBack'), '超过 30% 屏宽返回相册')
})

test('详情：纵向滚动阅读描述不触发横向切换', async () => {
  const page = createDetailPage([NOTE], 1)
  const before = { ...page.data }
  page.onDetailTouchStart(touchEvent(300, 400))
  page.onDetailTouchMove(touchEvent(304, 340))
  assert.equal(page.data.pageScrollEnabled, true, '纵向手势不锁定滚动')
  assert.equal(page.data.detailOffset, 0)
  page.onDetailTouchEnd(endEvent(304, 340))
  await wait(320)
  assert.equal(page.data.imageIndex, before.imageIndex)
  assert.equal(page.data.detailOffset, 0)
})

test('详情：touchcancel（无 changedTouches）只恢复滚动，不切换', () => {
  const page = createDetailPage([NOTE], 0)
  page.onDetailTouchStart(touchEvent(300, 400))
  page.onDetailTouchMove(touchEvent(150, 400))
  page.onDetailTouchEnd({ touches: [], changedTouches: [] })
  assert.equal(page.data.pageScrollEnabled, true, 'touchcancel 必须恢复滚动')
  assert.equal(page.data.currentIndex, 0, '不切到别的笔记')
  assert.equal(page.data.imageIndex, 0, '笔记内图片不切换')
  assert.equal(page.data.detailOffset, 0, '被打断的横向拖动必须复位，不能停在半滑状态')
  assert.equal(page.data.adjacentImageUrl, '', '被打断后不再保留相邻图片')
})

test('详情：快速连续滑动忽略过期手势，定时器只有一个', async () => {
  const page = createDetailPage([NOTE], 0)
  page.onDetailTouchStart(touchEvent(300, 400))
  page.onDetailTouchMove(touchEvent(150, 400))
  page.onDetailTouchEnd(endEvent(150, 400))
  const firstTimer = page.detailSwitchTimer
  assert.ok(firstTimer, '第一次切换已进入动画')

  // 动画期间的第二次手势必须被忽略
  page.onDetailTouchStart(touchEvent(300, 400))
  assert.equal(page.detailTouchStart, null, '未开始新手势，不覆盖进行中的切换')
  await wait(320)
  assert.equal(page.data.imageIndex, 1)
  assert.equal(page.detailSwitchTimer, null)

  // 复位未完成时的第三次手势同样被忽略
  page.onDetailTouchStart(touchEvent(200, 400))
  page.onDetailTouchMove(touchEvent(196, 400))
  page.onDetailTouchEnd(endEvent(196, 400))
  page.onDetailTouchStart(touchEvent(300, 400))
  page.onDetailTouchMove(touchEvent(150, 400))
  page.onDetailTouchEnd(endEvent(150, 400))
  assert.ok(page.detailResetTimer || page.detailTouchStart === null, '复位期间不叠加新手势')
})

test('详情：touchmove 只更新轻量标量，不重设 photo / photos', () => {
  const page = createDetailPage([NOTE], 0)
  const patches = []
  const original = page.setData
  page.setData = (patch, callback) => {
    patches.push(Object.keys(patch))
    original.call(page, patch, callback)
  }
  page.onDetailTouchStart(touchEvent(300, 400))
  page.onDetailTouchMove(touchEvent(285, 400))
  page.onDetailTouchMove(touchEvent(240, 401))

  assert.equal(patches.length >= 3, true)
  const movePatches = patches.slice(1)
  movePatches.forEach((keys, index) => {
    assert.equal(keys.includes('photo'), false, `第 ${index + 1} 次 touchmove 不应重设 photo`)
    assert.equal(keys.includes('photos'), false, `第 ${index + 1} 次 touchmove 不应重设 photos`)
    assert.equal(keys.includes('images'), false, `第 ${index + 1} 次 touchmove 不应重设 images`)
  })
  // 方向判定的那次只翻转滚动锁，位移更新只带位移与相邻面板字段
  assert.equal(movePatches[0].includes('pageScrollEnabled'), true, '方向判定那次只翻转滚动锁')
})

test('详情：页面隐藏 / 卸载清理定时器与手势残留', async () => {
  const page = createDetailPage([NOTE], 0)
  page.onDetailTouchStart(touchEvent(4, 400))
  page.onDetailTouchMove(touchEvent(200, 400))
  page.onHide()
  assert.equal(page.data.detailOffset, 0)
  assert.equal(page.data.backReveal, false)
  assert.equal(page.data.backDragging, false)
  assert.equal(page.data.pageScrollEnabled, true)
  assert.equal(page.data.detailTransition, false)
  assert.equal(page.detailTouchStart, null)

  page.onDetailTouchStart(touchEvent(300, 400))
  page.onDetailTouchMove(touchEvent(150, 400))
  page.onDetailTouchEnd(endEvent(150, 400))
  assert.ok(page.detailSwitchTimer)
  page.onUnload()
  assert.equal(page.pageUnloaded, true)
  assert.equal(page.detailSwitchTimer, null)
  assert.equal(page.detailResetTimer, null)
  await wait(320)
  assert.equal(page.data.imageIndex, 0, '卸载后不再提交过期的图片切换')
})

test('详情：返回手势提交后页面被隐藏，手势守卫不会残留锁死', async () => {
  const page = createDetailPage([NOTE], 0)
  page.onDetailTouchStart(touchEvent(4, 400))
  page.onDetailTouchMove(touchEvent(200, 400))
  page.onDetailTouchEnd(endEvent(200, 400))
  assert.equal(page.detailBackCommitting, true, '提交返回')
  // 模拟 navigateBack 失败 / 页面只是隐藏而没有销毁
  page.onHide()
  assert.equal(page.detailBackCommitting, false, 'onHide 必须清掉返回提交标记')
  page.onDetailTouchStart(touchEvent(300, 400))
  assert.deepEqual(page.detailTouchStart, { x: 300, y: 400 }, '隐藏后重新进入仍可正常开始手势')
})

test('详情：重新进入页面（onShow）复位残留位移并释放手势锁', async () => {
  const page = createDetailPage([NOTE], 0)
  // 模拟「隐藏时正处在回弹过渡中」的残影：位移非 0、过渡开启、返回遮罩露出
  page.detailOffsetCommitted = 999
  page.detailBackCommitting = true
  page.detailSwitchTimer = setTimeout(() => {}, 5000)
  page.setData({
    detailOffset: 88,
    adjacentOffset: 120,
    adjacentImageUrl: 'https://cdn.example.com/stale.jpg',
    adjacentImageNumber: '9 / 9',
    detailTransition: true,
    backReveal: true,
    backDragging: true,
    pageScrollEnabled: false,
  })
  const staleTimer = page.detailSwitchTimer
  page.onShow()

  assert.equal(page.data.detailOffset, 0, '位移必须归零')
  assert.equal(page.data.adjacentOffset, 0)
  assert.equal(page.data.adjacentImageUrl, '')
  assert.equal(page.data.adjacentImageNumber, '')
  assert.equal(page.data.detailTransition, false)
  assert.equal(page.data.backReveal, false)
  assert.equal(page.data.backDragging, false)
  assert.equal(page.data.pageScrollEnabled, true, '纵向滚动必须恢复')
  assert.equal(page.detailSwitchTimer, null, '过期定时器被清掉')
  assert.equal(page.detailBackCommitting, false)
  assert.equal(page.detailOffsetCommitted, 0)
  // 短定时器已被清除，不会再触发未清理的回调
  await wait(30)
  assert.equal(page.data.imageIndex, 0)
  clearTimeout(staleTimer)

  page.onDetailTouchStart(touchEvent(300, 400))
  assert.deepEqual(page.detailTouchStart, { x: 300, y: 400 }, '回来后仍能正常开始新手势')
})

test('详情：图片加载失败置占位标记，切换后自动复位', () => {
  const page = createDetailPage([NOTE], 0)
  page.onImageError()
  assert.equal(page.data.imageError, true)
  page.applyImage(1, false)
  assert.equal(page.data.imageError, false)
  assert.equal(page.data.currentImageUrl, NOTE.images[1])
})
