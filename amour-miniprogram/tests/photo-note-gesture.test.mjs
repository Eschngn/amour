import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'

/**
 * 相册笔记多图编辑（space-content-editor kind=photo）与详情手势分层的页面级测试。
 *
 * 用最小运行时桩加载真实页面定义，覆盖：
 * - 多选上传：一次补满剩余额度（上限 9），逐张上传、逐项失败提示、已成功的不丢失；
 * - 编辑回填 images；旧数据只有 url 时回退为 [url]；
 * - 长按拖动换序、拖到下方垃圾桶删除、桶外松手只保留排序；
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

test('拖动松手按落点换序，封面跟随新的首图', async () => {
  const page = await openPhotoEditor(photoRecord())
  page.setData({ 'form.images': ['/upload/a.jpg', '/upload/b.jpg', '/upload/c.jpg'], 'form.url': '/upload/a.jpg' })
  page.onImageLongPress({ currentTarget: { dataset: { index: 0 } } })
  // 桩里没有 createSelectorQuery，量矩形这步手动注入：每格 100×100，纵向排开。
  page.imageDragRects = [
    { left: 0, top: 0, width: 100, height: 100 },
    { left: 0, top: 100, width: 100, height: 100 },
    { left: 0, top: 200, width: 100, height: 100 },
  ]
  page.onImageDragMove({ touches: [{ clientX: 50, clientY: 250 }] })
  assert.deepEqual(page.data.form.images, ['/upload/b.jpg', '/upload/c.jpg', '/upload/a.jpg'], '拖动中实时换序')
  assert.equal(page.data.imageDragTo, 2)
  page.onImageDragEnd({ changedTouches: [{ clientX: 50, clientY: 250 }] })
  assert.equal(page.data.imageDragging, false, '松手后退出拖动态')
  assert.deepEqual(page.data.form.images, ['/upload/b.jpg', '/upload/c.jpg', '/upload/a.jpg'], '松手后顺序落定')
  assert.equal(page.data.form.url, '/upload/b.jpg', '排序后 url 跟随首图')
})

test('拖到垃圾桶上松手删除这张，桶外松手只保留排序结果', async () => {
  const page = await openPhotoEditor(photoRecord())
  page.onImageLongPress({ currentTarget: { dataset: { index: 1 } } })
  page.imageDragRects = [
    { left: 0, top: 0, width: 100, height: 100 },
    { left: 0, top: 100, width: 100, height: 100 },
  ]
  page.imageTrashRect = { left: 0, top: 600, width: 300, height: 120 }
  page.onImageDragMove({ touches: [{ clientX: 150, clientY: 650 }] })
  assert.equal(page.data.imageDragOverTrash, true, '进入垃圾桶区域时高亮')
  page.onImageDragEnd({ changedTouches: [{ clientX: 150, clientY: 650 }] })
  assert.deepEqual(page.data.form.images, ['https://cdn.example.com/a.jpg'], '拖进垃圾桶的那张被删除')
  assert.equal(page.data.form.url, 'https://cdn.example.com/a.jpg')
  assert.equal(page.data.photoImageCount, 1)
  assert.ok(toasts.some(title => /已删除 1 张照片/.test(String(title))))

  // 桶外松手：照片必须保留，只落定排序（这里拖动没换位，顺序不变）。
  const kept = await openPhotoEditor(photoRecord())
  kept.onImageLongPress({ currentTarget: { dataset: { index: 0 } } })
  kept.imageDragRects = [
    { left: 0, top: 0, width: 100, height: 100 },
    { left: 0, top: 100, width: 100, height: 100 },
  ]
  kept.imageTrashRect = { left: 0, top: 600, width: 300, height: 120 }
  kept.onImageDragMove({ touches: [{ clientX: 50, clientY: 40 }] })
  assert.equal(kept.data.imageDragOverTrash, false)
  kept.onImageDragEnd({ changedTouches: [{ clientX: 50, clientY: 40 }] })
  assert.deepEqual(kept.data.form.images, ['https://cdn.example.com/a.jpg', 'https://cdn.example.com/b.jpg'], '桶外松手不删除')
  assert.equal(kept.data.imageDragging, false)
})

test('拖动结束后短时间内不误触发预览', async () => {
  const page = await openPhotoEditor(photoRecord())
  page.onImageLongPress({ currentTarget: { dataset: { index: 0 } } })
  page.onImageDragEnd({ changedTouches: [{ clientX: 10, clientY: 10 }] })
  const before = previews.length
  page.onPreviewImage({ currentTarget: { dataset: { index: 0 } } })
  assert.equal(previews.length, before, '松手后补发的 tap 不应打开预览')
})

test('照片下方的上移 / 下移与删除按钮已从模板移除', () => {
  const wxml = readFileSync(new URL('../miniprogram/pages/space-content-editor/index.wxml', import.meta.url), 'utf8')
  const source = readFileSync(new URL('../miniprogram/pages/space-content-editor/index.js', import.meta.url), 'utf8')
  assert.doesNotMatch(wxml, /image-cell-actions/, '图片下方按钮容器应删除')
  assert.doesNotMatch(wxml, /image-mini-button/, '图标按钮应删除')
  assert.doesNotMatch(wxml, /onMoveImage|onRemoveImage/, '按钮上的点击事件应删除')
  assert.doesNotMatch(source, /onMoveImage|onRemoveImage/)
  assert.doesNotMatch(readFileSync(new URL('../miniprogram/pages/space-content-editor/index.less', import.meta.url), 'utf8'), /image-mini-button|image-cell-actions/)
  // 拖动态必须渲染屏幕下方的垃圾桶节点，JS 靠它的矩形判断是否删除。
  assert.match(wxml, /class="image-trash \{\{imageDragOverTrash \? 'is-active' : ''\}\}"/)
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

/* -------------------- 详情：照片区域横滑（swiper） -------------------- */

function createDetailPage(storedPhotos, index = 0) {
  currentPages = [{ route: 'pages/photo/photo' }, { route: 'pages/photo-detail/photo-detail' }]
  storage.set('photoDetailCollection', storedPhotos)
  const page = createInstance(detailOptions)
  page.pageUnloaded = false
  page.applyCollection(storedPhotos, index)
  return page
}

function swipeEvent(current) {
  return { detail: { current } }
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
  assert.equal(page.data.imageIndex, 0)
  assert.equal(page.data.photo.title, '春游')
  assert.equal(page.data.photos.length, 1, '仍是「多条笔记」集合结构')
})

test('详情：旧单图记录回退为 [url]', () => {
  const legacy = { ...NOTE, images: undefined, imagesAbsent: true }
  const page = createDetailPage([legacy], 0)
  assert.deepEqual(page.data.images, ['https://cdn.example.com/a.jpg'])
})

test('详情：swiper 翻图只回写下标，照片列表与笔记不变', () => {
  const page = createDetailPage([NOTE], 0)
  const photosBefore = page.data.photos
  const photoBefore = page.data.photo
  page.onImageChange(swipeEvent(1))
  assert.equal(page.data.imageIndex, 1)
  assert.equal(page.data.photos, photosBefore, '翻图不重设 photos')
  assert.equal(page.data.photo, photoBefore, '翻图不重设 photo')
  page.onImageChange(swipeEvent(2))
  assert.equal(page.data.imageIndex, 2)
})

test('详情：越界 / 非法 current 被夹取，不崩也不串页', () => {
  const page = createDetailPage([NOTE], 0)
  page.onImageChange(swipeEvent(99))
  assert.equal(page.data.imageIndex, 2)
  page.onImageChange(swipeEvent(-5))
  assert.equal(page.data.imageIndex, 0)
  page.onImageChange({})
  assert.equal(page.data.imageIndex, 0)
  page.onImageChange(undefined)
  assert.equal(page.data.imageIndex, 0)
  assert.equal(page.data.photos.length, 1, '始终停留在同一笔记')
})

test('详情：同一页重复 change 不重复 setData', () => {
  const page = createDetailPage([NOTE], 0)
  const patches = []
  const original = page.setData
  page.setData = (patch, callback) => {
    patches.push(Object.keys(patch))
    original.call(page, patch, callback)
  }
  page.onImageChange(swipeEvent(1))
  page.onImageChange(swipeEvent(1))
  assert.equal(patches.length, 1)
})

test('详情：切页只更新轻量标量，不重设 photo / photos / images', () => {
  const page = createDetailPage([NOTE], 0)
  const patches = []
  const original = page.setData
  page.setData = (patch, callback) => {
    patches.push(Object.keys(patch))
    original.call(page, patch, callback)
  }
  page.onImageChange(swipeEvent(1))
  assert.equal(patches.length, 1)
  assert.equal(patches[0].includes('photo'), false)
  assert.equal(patches[0].includes('photos'), false)
  assert.equal(patches[0].includes('images'), false)
  assert.equal(patches[0].includes('imageIndex'), true)
})

test('详情：卸载后忽略在途 swiper change', () => {
  const page = createDetailPage([NOTE], 0)
  page.onImageChange(swipeEvent(1))
  assert.equal(page.data.imageIndex, 1)
  page.onUnload()
  page.onImageChange(swipeEvent(2))
  assert.equal(page.data.imageIndex, 1, '卸载后不再提交翻图')
})

test('详情：图片加载失败逐张标记，其它图片照常浏览', () => {
  const page = createDetailPage([NOTE], 0)
  page.onImageError({ currentTarget: { dataset: { index: 1 } } })
  assert.equal(page.data.failedMap[1], true)
  assert.equal(page.data.failedMap[0], undefined)
  assert.equal(page.data.imageError, false, '失败的不是当前这张')
  page.onImageChange(swipeEvent(1))
  assert.equal(page.data.imageError, true, '切到失败的那张才置占位')
  page.onImageChange(swipeEvent(2))
  assert.equal(page.data.imageError, false, '切走后复位')
  assert.equal(page.data.failedMap[1], true, '失败标记保留')
})

test('详情：重复的 error 事件只 setData 一次', () => {
  const page = createDetailPage([NOTE], 0)
  const patches = []
  const original = page.setData
  page.setData = (patch, callback) => {
    patches.push(Object.keys(patch))
    original.call(page, patch, callback)
  }
  page.onImageError({ currentTarget: { dataset: { index: 0 } } })
  page.onImageError({ currentTarget: { dataset: { index: 0 } } })
  assert.equal(patches.length, 1)
})

test('详情：预览原图从当前笔记的 images 列表开始', () => {
  const page = createDetailPage([NOTE], 0)
  page.onImageChange(swipeEvent(1))
  page.previewImage({ currentTarget: { dataset: { index: 1 } } })
  assert.equal(previews.length, 1)
  assert.deepEqual(previews[0].urls, NOTE.images)
  assert.equal(previews[0].current, NOTE.images[1])

  page.previewImage({})
  assert.equal(previews[1].current, NOTE.images[1], '无 dataset 时用当前下标')
})

test('详情：模板只有照片区域可滑动，且只保留 1/9 式计数', async () => {
  const { readFileSync } = await import('node:fs')
  const wxml = readFileSync(new URL('../miniprogram/pages/photo-detail/photo-detail.wxml', import.meta.url), 'utf8')
  assert.ok(/<swiper[\s\S]*class="photo-swiper"[\s\S]*bindchange="onImageChange"/.test(wxml), '照片区域由 swiper 承载')
  assert.match(wxml, /\{\{imageIndex \+ 1\}\}\/\{\{images\.length\}\}/, '计数为「当前/总数」')
  assert.equal(/bindtouchstart|bindtouchmove|bindtouchend/.test(wxml), false, '页面级手势已移除')
  assert.equal(/scroll-top="\{\{scrollTop\}\}"/.test(wxml), false, '页面级位移动画已移除')
  assert.equal(/左右滑动换图|点击查看原图|照片\s*\{\{/.test(wxml), false, '图片周围不再有文字提示')
})

/* -------------------- 详情：返回与卸载 -------------------- */

test('详情：返回相册优先 navigateBack，栈底按相册页重建', () => {
  const page = createDetailPage([NOTE], 0)
  navigations.length = 0
  page.backToAlbum()
  assert.ok(navigations.some(item => item.type === 'navigateBack'))

  currentPages = [{ route: 'pages/photo-detail/photo-detail' }]
  page.backToAlbum()
  assert.ok(navigations.some(item => item.type === 'reLaunch' && item.url === '/pages/photo/photo'))
})
