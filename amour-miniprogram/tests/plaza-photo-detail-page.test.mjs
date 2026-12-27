import test from 'node:test'
import assert from 'node:assert/strict'

/**
 * 恋爱广场 · 公开照片详情页测试。
 *
 * 覆盖缺陷涉及的关键行为：
 * - 用路由里的 spaceId + photoId 拉取公开空间详情，并按 photoId 精确匹配照片；
 * - 列表顺序 / 分页变化后仍打开正确照片，不会因下标错位而展示别的照片；
 * - 匿名访客可读：只调用 `/gallery/space/detail`，不触发登录、不读私有相册缓存；
 * - 照片不在公开列表（已删除、改为私密、属于其它空间）时展示不可见状态；
 * - 网络失败可重试；非法参数不请求接口；
 * - 左右滑动切换；返回公开空间；卸载后忽略在途响应。
 */

const requests = []
let responseHandler = null
const navigations = []
const toasts = []
const previewCalls = []
const storageReads = []
let pageOptions = null

globalThis.wx = {
  getAccountInfoSync: () => ({ miniProgram: { envVersion: 'release' } }),
  getStorageSync(key) {
    storageReads.push(key)
    return ''
  },
  removeStorageSync() {},
  request(options) {
    // 开关预取不占用详情请求的计数与序号断言。
    if (String(options && options.url || '').indexOf('/gallery/switch') !== -1) {
      options.success({ statusCode: 200, data: { success: true, data: { enabled: true } } })
      return
    }
    requests.push(options)
    if (responseHandler) responseHandler(options, requests.length)
  },
  showToast(options) {
    toasts.push(options && options.title)
  },
  navigateBack(options) {
    navigations.push({ type: 'back', delta: options && options.delta })
  },
  reLaunch(options) {
    navigations.push({ type: 'reLaunch', url: options && options.url })
  },
  previewImage(options) {
    previewCalls.push(options)
  },
}

let pageStack = [{ route: 'pages/plaza/index' }, { route: 'pages/plaza-detail/index' }, { route: 'pages/plaza-photo/plaza-photo' }]
globalThis.getCurrentPages = () => pageStack
globalThis.getApp = () => ({ globalData: {} })
globalThis.Page = (options) => {
  pageOptions = options
}

await import('../miniprogram/pages/plaza-photo/plaza-photo.ts')

const flush = () => new Promise(resolve => setTimeout(resolve, 0))

function createPage(query) {
  const instance = Object.create(null)
  Object.assign(instance, pageOptions)
  instance.data = JSON.parse(JSON.stringify(pageOptions.data))
  instance.setData = (patch, callback) => {
    Object.keys(patch).forEach((key) => {
      if (key.indexOf('.') === -1 && key.indexOf('[') === -1) {
        instance.data[key] = patch[key]
        return
      }
      const parts = key.replace(/\[(\d+)\]/g, '.$1').split('.')
      let target = instance.data
      parts.slice(0, -1).forEach((part) => {
        if (!target[part] || typeof target[part] !== 'object') target[part] = {}
        target = target[part]
      })
      target[parts[parts.length - 1]] = patch[key]
    })
    if (callback) callback()
  }
  instance.onLoad(query)
  return instance
}

function okBody(data) {
  return { statusCode: 200, data: { success: true, data } }
}

function failBody(message, errorCode) {
  return { statusCode: 200, data: { success: false, message, errorCode } }
}

/** 与后端 GallerySpaceDetailVO 一致：照片按后端返回顺序排列。 */
function spaceDetail(overrides = {}) {
  return Object.assign({
    spaceId: 2001,
    spaceName: '橙子与子怡的四季',
    stories: [{ storyId: 8001, title: '第一次见面' }],
    photos: [
      {
        photoId: 11001,
        title: '周末早餐',
        description: '一起做的第一顿早餐。',
        url: 'https://cdn.example.com/p1.jpg',
        takenTime: '2024-05-20 09:00:00',
        location: '杭州',
      },
      {
        photoId: 11002,
        title: '夏日散步',
        description: '傍晚的风很轻。',
        url: 'https://cdn.example.com/p2.jpg',
        takenTime: '2024-07-01 18:00:00',
        location: '杭州',
      },
    ],
    anniversaries: [],
  }, overrides)
}

test.beforeEach(() => {
  requests.length = 0
  navigations.length = 0
  toasts.length = 0
  previewCalls.length = 0
  storageReads.length = 0
  responseHandler = null
  pageStack = [
    { route: 'pages/plaza/index' },
    { route: 'pages/plaza-detail/index' },
    { route: 'pages/plaza-photo/plaza-photo' },
  ]
})

// ============================ 正常打开 ============================

test('匿名访客按 spaceId + photoId 打开公开照片，展示的照片与点击项一致', async () => {
  responseHandler = (options) => options.success(okBody(spaceDetail()))
  const page = createPage({ spaceId: '2001', photoId: '11002' })

  assert.equal(page.data.loading, true, '首帧展示骨架')
  await flush()

  assert.equal(requests.length, 1)
  assert.equal(requests[0].url.endsWith('/gallery/space/detail'), true, '复用公开空间详情接口')
  assert.deepEqual(requests[0].data, { spaceId: 2001 })
  // 只读公开接口：不读私有相册缓存（photoDetailCollection），也不注入 token
  assert.equal(storageReads.indexOf('photoDetailCollection'), -1)
  assert.equal(requests[0].header.Authorization, undefined)

  assert.equal(page.data.loading, false)
  assert.equal(page.data.error, '')
  assert.equal(page.data.photo.photoId, '11002')
  assert.equal(page.data.photo.title, '夏日散步')
  assert.equal(page.data.photo.description, '傍晚的风很轻。')
  assert.equal(page.data.photo.url, 'https://cdn.example.com/p2.jpg')
  assert.equal(page.data.photoId, '11002')
  assert.equal(page.data.formattedDateTime, '2024年07月01日 18:00')
  assert.equal(page.data.photos.length, 2)
  assert.equal(page.data.index, 1)
})

test('列表顺序变化后仍按 photoId 打开对应照片，而不是错误的下标内容', async () => {
  // 第一次返回顺序 A、B；第二次同一 photoId 11002 落在下标 0。
  const reordered = spaceDetail({ photos: [spaceDetail().photos[1], spaceDetail().photos[0]] })
  responseHandler = (options) => options.success(okBody(reordered))
  const page = createPage({ spaceId: '2001', photoId: '11002' })
  await flush()

  assert.equal(page.data.photo.title, '夏日散步')
  assert.equal(page.data.photo.url, 'https://cdn.example.com/p2.jpg')
  assert.equal(page.data.index, 0, '下标随接口顺序变化，但照片本身不变')

  // 再打开 11001：即使它现在在下标 1，也必须展示它自己的内容。
  responseHandler = (options) => options.success(okBody(reordered))
  const other = createPage({ spaceId: '2001', photoId: '11001' })
  await flush()
  assert.equal(other.data.photo.title, '周末早餐')
  assert.equal(other.data.photo.url, 'https://cdn.example.com/p1.jpg')
  assert.equal(other.data.index, 1)
})

test('空间详情多页 / 照片增删：只要 photoId 仍在公开列表就能定位', async () => {
  const detail = spaceDetail()
  // 模拟后方新增更多照片后重排：目标照片仍是同一张
  const grown = {
    photos: [
      { photoId: 11003, title: '新照片', url: 'https://cdn.example.com/p3.jpg' },
    ].concat(detail.photos),
  }
  const firstResponse = okBody(detail)
  const secondResponse = okBody(grown)
  let call = 0
  responseHandler = (options) => options.success(call++ === 0 ? firstResponse : secondResponse)

  const page = createPage({ spaceId: '2001', photoId: '11002' })
  await flush()
  assert.equal(page.data.photo.title, '夏日散步')
  assert.equal(page.data.index, 1)

  await page.loadPhoto()
  await flush()
  assert.equal(page.data.photo.title, '夏日散步')
  assert.equal(page.data.index, 2)
})

// ============================ 私密 / 不存在 ============================

test('照片不在公开列表（已删除 / 改为私密）：展示不可见状态且不展示任何照片内容', async () => {
  // 私密照片 11003 不会出现在公开快照里
  responseHandler = (options) => options.success(okBody(spaceDetail()))
  const page = createPage({ spaceId: '2001', photoId: '11003' })
  await flush()

  assert.equal(page.data.loading, false)
  assert.equal(page.data.photo, null)
  assert.deepEqual(page.data.photos, [])
  assert.match(page.data.error, /照片暂时无法查看/)
  page.onPrimaryAction()
  assert.deepEqual(navigations, [{ type: 'back', delta: 1 }])
})

test('空间已不公开 / 已解绑：不可重试并可直接返回', async () => {
  responseHandler = (options) => options.success(failBody('该情侣空间未公开', '20046'))
  const page = createPage({ spaceId: '2001', photoId: '11001' })
  await flush()

  assert.equal(page.data.unavailable, true)
  assert.equal(page.data.error, '该情侣空间未公开')
  assert.equal(page.data.photo, null)
  page.onPrimaryAction()
  assert.deepEqual(navigations, [{ type: 'back', delta: 1 }])
})

test('公开列表里没有可加载地址的照片（相对路径）按不存在处理', async () => {
  responseHandler = (options) => options.success(okBody(spaceDetail({
    photos: [{ photoId: 11001, title: '相对路径', url: '/assets/album/1.jpg' }],
  })))
  const page = createPage({ spaceId: '2001', photoId: '11001' })
  await flush()
  assert.equal(page.data.photo, null)
  assert.match(page.data.error, /照片暂时无法查看/)
})

test('网络失败：可重试，成功后展示照片', async () => {
  responseHandler = (options, index) => {
    if (index === 1) {
      options.fail({ errMsg: 'request:fail' })
      return
    }
    options.success(okBody(spaceDetail()))
  }
  const page = createPage({ spaceId: '2001', photoId: '11001' })
  await flush()
  assert.match(page.data.error, /网络连接不太稳定/)

  page.onPrimaryAction()
  await flush()
  assert.equal(requests.length, 2)
  assert.equal(page.data.error, '')
  assert.equal(page.data.photo.photoId, '11001')
})

// ============================ 参数校验 ============================

test('缺失或非法参数：不请求接口，直接给出可返回的错误态', async () => {
  const missing = createPage({})
  const badSpace = createPage({ spaceId: 'x', photoId: '11001' })
  const badPhoto = createPage({ spaceId: '2001', photoId: '../1' })
  await flush()
  assert.equal(missing.data.unavailable, true)
  assert.match(missing.data.error, /照片编号无效/)

  assert.equal(badSpace.data.unavailable, true)
  assert.equal(badPhoto.data.unavailable, true)

  assert.equal(requests.length, 0)
})

// ============================ 交互：照片区域横滑 ============================

test('单图笔记：横滑被夹在 0，不换图也不切到相邻笔记', async () => {
  responseHandler = (options) => options.success(okBody(spaceDetail()))
  const page = createPage({ spaceId: '2001', photoId: '11001' })
  await flush()
  assert.equal(page.data.photo.photoId, '11001')
  assert.equal(page.data.imageIndex, 0)
  assert.deepEqual(page.data.imageUrls, ['https://cdn.example.com/p1.jpg'])

  // 单图笔记没有可翻的下一页：越界被夹回 0，笔记不变
  page.onSwiperChange({ detail: { current: 1 } })
  assert.equal(page.data.imageIndex, 0)
  assert.equal(page.data.photo.photoId, '11001', '不跨到相邻笔记')
  assert.deepEqual(page.data.imageUrls, ['https://cdn.example.com/p1.jpg'])
})

test('越界 / 非法 current 被夹取，不崩也不换笔记', async () => {
  responseHandler = (options) => options.success(okBody(spaceDetail()))
  const page = createPage({ spaceId: '2001', photoId: '11001' })
  await flush()

  page.onSwiperChange({ detail: { current: 99 } })
  assert.equal(page.data.imageIndex, 0)
  page.onSwiperChange({ detail: { current: -3 } })
  assert.equal(page.data.imageIndex, 0)
  page.onSwiperChange({})
  assert.equal(page.data.imageIndex, 0)
  page.onSwiperChange(undefined)
  assert.equal(page.data.imageIndex, 0)
  assert.equal(page.data.photo.photoId, '11001')
})

// ============================ 多图笔记 ============================

/** 一条 3 图笔记 + 一条单图笔记，用来验证「笔记内翻图」与「笔记间隔离」。 */
function multiImageSpaceDetail() {
  return spaceDetail({
    photos: [
      {
        photoId: 11001,
        title: '周末早餐',
        description: '一起做的第一顿早餐。',
        url: 'https://cdn.example.com/p1a.jpg',
        images: [
          'https://cdn.example.com/p1a.jpg',
          'https://cdn.example.com/p1b.jpg',
          'https://cdn.example.com/p1c.jpg',
        ],
        takenTime: '2024-05-20 09:00:00',
        location: '杭州',
      },
      {
        photoId: 11002,
        title: '夏日散步',
        description: '傍晚的风很轻。',
        url: 'https://cdn.example.com/p2a.jpg',
        images: ['https://cdn.example.com/p2a.jpg'],
        takenTime: '2024-07-01 18:00:00',
        location: '杭州',
      },
    ],
  })
}

test('多图笔记：打开时按 images 展开，封面取首图且展示图片级计数', async () => {
  responseHandler = (options) => options.success(okBody(multiImageSpaceDetail()))
  const page = createPage({ spaceId: '2001', photoId: '11001' })
  await flush()

  assert.equal(page.data.photo.photoId, '11001')
  assert.equal(page.data.photo.url, 'https://cdn.example.com/p1a.jpg', '封面 = images[0]')
  assert.deepEqual(page.data.imageUrls, [
    'https://cdn.example.com/p1a.jpg',
    'https://cdn.example.com/p1b.jpg',
    'https://cdn.example.com/p1c.jpg',
  ])
  assert.equal(page.data.imageIndex, 0)
  // 列表仍按笔记计数：一条 3 图笔记算一条
  assert.equal(page.data.photos.length, 2)
  assert.equal(page.data.index, 0)
})

test('多图笔记：在同一笔记内翻图，不跨到相邻笔记', async () => {
  responseHandler = (options) => options.success(okBody(multiImageSpaceDetail()))
  const page = createPage({ spaceId: '2001', photoId: '11001' })
  await flush()

  // 左滑 → 第 2 张
  page.onSwiperChange({ detail: { current: 1 } })
  assert.equal(page.data.imageIndex, 1)
  assert.equal(page.data.photo.photoId, '11001')
  assert.equal(page.data.photoId, '11001', '翻图不改 photoId')

  // 再左滑 → 第 3 张
  page.onSwiperChange({ detail: { current: 2 } })
  assert.equal(page.data.imageIndex, 2)
  assert.equal(page.data.photo.photoId, '11001')

  // 已到末图，再左滑不越界、也不切到别的笔记
  page.onSwiperChange({ detail: { current: 3 } })
  assert.equal(page.data.imageIndex, 2)
  assert.equal(page.data.photo.photoId, '11001')
  assert.deepEqual(page.data.imageUrls, [
    'https://cdn.example.com/p1a.jpg',
    'https://cdn.example.com/p1b.jpg',
    'https://cdn.example.com/p1c.jpg',
  ], '翻图不重设 imageUrls')

  // 右滑逐张回看，首图再右滑不越界
  page.onSwiperChange({ detail: { current: 1 } })
  page.onSwiperChange({ detail: { current: 0 } })
  page.onSwiperChange({ detail: { current: -1 } })
  assert.equal(page.data.imageIndex, 0)
  assert.equal(page.data.photo.photoId, '11001')
})

test('多图笔记：翻图只更新轻量标量，不整份重设 photos / photo', async () => {
  responseHandler = (options) => options.success(okBody(multiImageSpaceDetail()))
  const page = createPage({ spaceId: '2001', photoId: '11001' })
  await flush()

  const patches = []
  const originalSetData = page.setData
  page.setData = (patch, callback) => {
    patches.push(Object.keys(patch))
    originalSetData(patch, callback)
  }

  page.onSwiperChange({ detail: { current: 1 } })
  assert.equal(patches.length, 1)
  assert.deepEqual(patches[0], ['imageIndex'])

  // 同一页重复 change 不重复 setData
  page.onSwiperChange({ detail: { current: 1 } })
  assert.equal(patches.length, 1)
})

test('多图笔记：图片加载失败逐张标记，其它图片照常浏览', async () => {
  responseHandler = (options) => options.success(okBody(multiImageSpaceDetail()))
  const page = createPage({ spaceId: '2001', photoId: '11001' })
  await flush()

  page.onPhotoError({ currentTarget: { dataset: { index: 0 } } })
  assert.equal(page.data.failedMap[0], true)
  assert.equal(page.data.failedMap[1], undefined)
  assert.equal(page.data.photo.title, '周末早餐', '文字信息照常展示')

  // 其它图片仍可正常浏览，失败标记独立保留
  page.onSwiperChange({ detail: { current: 1 } })
  assert.equal(page.data.imageIndex, 1)
  assert.equal(page.data.failedMap[0], true)
  assert.equal(page.data.failedMap[1], undefined)

  // 重复 error 只 setData 一次
  const patches = []
  const originalSetData = page.setData
  page.setData = (patch, callback) => {
    patches.push(Object.keys(patch))
    originalSetData(patch, callback)
  }
  page.onPhotoError({ currentTarget: { dataset: { index: 1 } } })
  page.onPhotoError({ currentTarget: { dataset: { index: 1 } } })
  assert.equal(patches.length, 1)
})

test('多图笔记：预览原图先列本笔记全部图片，再补其它笔记封面', async () => {
  responseHandler = (options) => options.success(okBody(multiImageSpaceDetail()))
  const page = createPage({ spaceId: '2001', photoId: '11001' })
  await flush()

  page.onPreviewImage()
  assert.equal(previewCalls.length, 1)
  assert.equal(previewCalls[0].current, 'https://cdn.example.com/p1a.jpg')
  assert.deepEqual(previewCalls[0].urls, [
    'https://cdn.example.com/p1a.jpg',
    'https://cdn.example.com/p1b.jpg',
    'https://cdn.example.com/p1c.jpg',
    'https://cdn.example.com/p2a.jpg',
  ])

  // 翻到第 2 张后预览，current 跟着当前图片走
  page.onSwiperChange({ detail: { current: 1 } })
  page.onPreviewImage()
  assert.equal(previewCalls[1].current, 'https://cdn.example.com/p1b.jpg')
})

test('多图笔记：卸载后忽略在途 swiper change，且不残留上次的图片下标', async () => {
  responseHandler = (options) => options.success(okBody(multiImageSpaceDetail()))
  const page = createPage({ spaceId: '2001', photoId: '11001' })
  await flush()
  page.onSwiperChange({ detail: { current: 2 } })
  assert.equal(page.data.imageIndex, 2)

  page.onUnload()
  // 卸载后再触发手势不会改数据
  const snapshot = JSON.parse(JSON.stringify(page.data))
  page.onSwiperChange({ detail: { current: 0 } })
  assert.deepEqual(page.data, snapshot)
})

test('模板：只有照片区域可滑动，图片周围只保留 1/9 式计数', async () => {
  const { readFileSync } = await import('node:fs')
  const wxml = readFileSync(new URL('../miniprogram/pages/plaza-photo/plaza-photo.wxml', import.meta.url), 'utf8')
  assert.ok(/<swiper[\s\S]*class="photo-swiper"[\s\S]*bindchange="onSwiperChange"/.test(wxml), '照片区域由 swiper 承载')
  assert.match(wxml, /\{\{imageIndex \+ 1\}\}\/\{\{imageUrls\.length\}\}/, '计数为「当前/总数」')
  assert.equal(/bindtouchstart|bindtouchmove|bindtouchend/.test(wxml), false, '页面级手势已移除')
  assert.equal(/左右滑动换图|左右轻扫|点击查看原图/.test(wxml), false, '图片周围不再有文字提示')
})

test('预览原图使用公开照片地址，不包含私有相册数据', async () => {
  responseHandler = (options) => options.success(okBody(spaceDetail()))
  const page = createPage({ spaceId: '2001', photoId: '11002' })
  await flush()

  page.onPreviewImage()
  assert.equal(previewCalls.length, 1)
  assert.equal(previewCalls[0].current, 'https://cdn.example.com/p2.jpg')
  // 当前笔记的图片排在前面，其余笔记只补封面：仍是公开数据，不读私有相册。
  assert.deepEqual(previewCalls[0].urls, [
    'https://cdn.example.com/p2.jpg',
    'https://cdn.example.com/p1.jpg',
  ])
})

test('照片加载失败标记当前照片但仍展示文字信息', async () => {
  responseHandler = (options) => options.success(okBody(spaceDetail()))
  const page = createPage({ spaceId: '2001', photoId: '11001' })
  await flush()

  page.onPhotoError({ currentTarget: { dataset: { index: 0 } } })
  assert.equal(page.data.failedMap[0], true)
  assert.equal(page.data.photo.title, '周末早餐')
})

// ============================ 返回与生命周期 ============================

test('返回公开空间：有上级页面用 navigateBack，栈底按 spaceId 重建公开空间页', async () => {
  responseHandler = (options) => options.success(okBody(spaceDetail()))
  const page = createPage({ spaceId: '2001', photoId: '11001' })
  await flush()

  page.backToSpace()
  assert.deepEqual(navigations, [{ type: 'back', delta: 1 }])

  navigations.length = 0
  pageStack = [{ route: 'pages/plaza-photo/plaza-photo' }]
  page.backToSpace()
  assert.deepEqual(navigations, [{ type: 'reLaunch', url: '/pages/plaza-detail/index?spaceId=2001' }])
})

test('卸载后忽略在途响应', async () => {
  let release = null
  responseHandler = (options) => {
    release = () => options.success(okBody(spaceDetail()))
  }
  const page = createPage({ spaceId: '2001', photoId: '11001' })
  await flush()
  page.onUnload()
  const snapshot = JSON.parse(JSON.stringify(page.data))
  release()
  await flush()
  assert.deepEqual(page.data, snapshot)
  assert.equal(page.data.photo, null)
})

// ============================ 访问级别 ============================

test('公开照片详情页属于 public：匿名 / 无空间用户都能直接进入', async () => {
  const { resolvePageAccess, canAccessPage } = await import('../miniprogram/utils/session-rules.js')
  const { SESSION_STATUS, PAGE_ACCESS } = await import('../miniprogram/utils/session-constants.js')
  assert.equal(resolvePageAccess('pages/plaza-photo/plaza-photo'), PAGE_ACCESS.PUBLIC)
  for (const status of [
    SESSION_STATUS.LOADING,
    SESSION_STATUS.UNAUTHENTICATED,
    SESSION_STATUS.AUTHENTICATED_WITHOUT_SPACE,
    SESSION_STATUS.ERROR,
    SESSION_STATUS.AUTHENTICATED_WITH_SPACE,
  ]) {
    assert.equal(canAccessPage(PAGE_ACCESS.PUBLIC, status), true, status)
  }
  // 私有相册详情仍然是 space 级别，未被这次修复放宽
  assert.equal(resolvePageAccess('pages/photo-detail/photo-detail'), PAGE_ACCESS.SPACE)
})

// ============================ 导航栏返回兜底 ============================

test('导航栏返回：从公开空间进入时交给 navigateBack，栈底时按 spaceId 重建公开空间页', async () => {
  responseHandler = (options) => options.success(okBody(spaceDetail()))
  const page = createPage({ spaceId: '2001', photoId: '11001' })
  await flush()

  pageStack = [{ route: 'pages/plaza/index' }, { route: 'pages/plaza-detail/index' }, { route: 'pages/plaza-photo/plaza-photo' }]
  page.onShow()
  navigations.length = 0
  page.onNavBack()
  assert.deepEqual(navigations, [])

  pageStack = [{ route: 'pages/plaza-photo/plaza-photo' }]
  page.onShow()
  navigations.length = 0
  page.onNavBack()
  assert.deepEqual(navigations, [{ type: 'reLaunch', url: '/pages/plaza-detail/index?spaceId=2001' }])
})

test('恋爱广场开关关闭时：照片详情直接改道「我的」且不请求详情接口', async () => {
  const plazaSwitch = (await import('../miniprogram/utils/plaza-switch.js')).default
  plazaSwitch.setPlazaSwitchEnabledForTests(false)
  try {
    createPage({ spaceId: '2001', photoId: '11001' })
    await flush()
    assert.equal(requests.length, 0)
    assert.equal(navigations[navigations.length - 1].type, 'reLaunch')
    assert.equal(navigations[navigations.length - 1].url, '/pages/profile/profile')
  } finally {
    plazaSwitch.setPlazaSwitchEnabledForTests(true)
  }
})
