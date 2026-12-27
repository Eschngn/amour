import test from 'node:test'
import assert from 'node:assert/strict'

/**
 * 公开空间详情承接页测试。
 *
 * 校验：
 * - 合法 spaceId 调用公开详情接口，并把结构转换成展示模型；
 * - 非法 / 缺失 spaceId 不发起请求，直接给出可返回的错误态；
 * - 空间未公开（20046）与网络失败走不同文案；
 * - 卸载后忽略在途响应；
 * - 返回按钮优先 navigateBack，栈底时 reLaunch 回广场；
 * - 公开照片加载失败只回退对应一张。
 */

const requests = []
let responseHandler = null
const navigations = []
const toasts = []
const pendingCompletes = []
const failedNavigations = []
let pageOptions = null

globalThis.wx = {
  getAccountInfoSync: () => ({ miniProgram: { envVersion: 'release' } }),
  getStorageSync: () => '',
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
  navigateTo(options) {
    navigations.push({ type: 'navigateTo', url: options && options.url })
    if (options && options.fail) failedNavigations.push(options.fail)
    // 真实小程序里 complete 在导航结束时才回调；测试通过 pendingCompletes 控制时机。
    if (options && options.complete) pendingCompletes.push(options.complete)
  },
  navigateBack(options) {
    navigations.push({ type: 'back', delta: options && options.delta })
  },
  reLaunch(options) {
    navigations.push({ type: 'reLaunch', url: options && options.url })
  },
}

let pageStack = [{ route: 'pages/plaza/index' }, { route: 'pages/plaza-detail/index' }]
globalThis.getCurrentPages = () => pageStack
globalThis.getApp = () => ({ globalData: {} })
globalThis.Page = (options) => {
  pageOptions = options
}

await import('../miniprogram/pages/plaza-detail/index.ts')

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

const detailBody = {
  spaceId: 2001,
  spaceName: '橙子与子怡的四季',
  description: '记录我们认真生活的每一天。',
  coverImage: 'https://cdn.example.com/cover.jpg',
  loveStartTime: '2024-05-20 19:30:00',
  members: [
    { displayName: '橙留香', avatar: 'https://cdn.example.com/a1.jpg', memberRole: 1 },
    { displayName: '子怡', avatar: '', memberRole: 2 },
  ],
  publicStoryCount: 1,
  publicPhotoCount: 1,
  publicAnniversaryCount: 1,
  stories: [{
    storyId: 8001,
    title: '第一次见面',
    summary: '那天在咖啡馆坐了很久。',
    happenedTime: '2024-05-20 19:30:00',
    tagLabel: '初见',
  }],
  photos: [{
    photoId: 11001,
    title: '周末早餐',
    description: '一起做的第一顿早餐。',
    url: 'https://cdn.example.com/p1.jpg',
  }],
  anniversaries: [{
    anniversaryId: 12001,
    title: '在一起的第一天',
    anniversaryDate: '2024-05-20',
  }],
}

test.beforeEach(() => {
  requests.length = 0
  navigations.length = 0
  toasts.length = 0
  pendingCompletes.length = 0
  failedNavigations.length = 0
  responseHandler = null
  pageStack = [{ route: 'pages/plaza/index' }, { route: 'pages/plaza-detail/index' }]
})

test('合法空间标识：请求公开详情并渲染真实内容', async () => {
  responseHandler = (options) => options.success({
    statusCode: 200,
    data: { success: true, data: detailBody },
  })
  const page = createPage({ spaceId: '2001' })
  assert.equal(page.data.loading, true)
  await flush()

  assert.equal(requests.length, 1)
  assert.equal(requests[0].url.endsWith('/gallery/space/detail'), true)
  assert.deepEqual(requests[0].data, { spaceId: 2001 })
  assert.equal(page.data.loading, false)
  assert.equal(page.data.loadError, '')
  const space = page.data.space
  assert.equal(space.spaceId, '2001')
  assert.equal(space.spaceName, '橙子与子怡的四季')
  assert.equal(space.stories.length, 1)
  assert.equal(space.stories[0].title, '第一次见面')
  assert.equal(space.photos.length, 1)
  assert.equal(space.anniversaries.length, 1)
  // 只有一方头像时另一方仍展示首字占位
  assert.equal(space.members[0].avatarUrl, 'https://cdn.example.com/a1.jpg')
  assert.equal(space.members[1].avatarUrl, '')
  assert.equal(space.members[1].initial, '子')
})

test('缺失或非法空间标识：不请求接口，给出可返回的不可用状态', async () => {
  const missing = createPage({})
  const invalid = createPage({ spaceId: '2001abc' })
  await flush()
  assert.equal(missing.data.loading, false)
  assert.equal(missing.data.unavailable, true)
  assert.match(missing.data.loadError, /空间编号无效/)

  assert.equal(invalid.data.loading, false)
  assert.equal(invalid.data.unavailable, true)
  assert.equal(requests.length, 0)
})

test('空间未公开：展示后端文案并标记不可重试', async () => {
  responseHandler = (options) => options.success({
    statusCode: 200,
    data: { success: false, message: '该情侣空间未公开', errorCode: '20046' },
  })
  const page = createPage({ spaceId: '2001' })
  await flush()

  assert.equal(page.data.loading, false)
  assert.equal(page.data.space, null)
  assert.equal(page.data.unavailable, true)
  assert.equal(page.data.loadError, '该情侣空间未公开')
})

test('网络失败：展示可重试错误，重新加载成功后恢复', async () => {
  responseHandler = (options, index) => {
    if (index === 1) {
      options.fail({ errMsg: 'request:fail' })
      return
    }
    options.success({ statusCode: 200, data: { success: true, data: detailBody } })
  }
  const page = createPage({ spaceId: '2001' })
  await flush()
  assert.equal(page.data.unavailable, false)
  assert.match(page.data.loadError, /网络连接不太稳定/)

  page.onPrimaryAction()
  await flush()
  assert.equal(requests.length, 2)
  assert.equal(page.data.loadError, '')
  assert.equal(page.data.space.spaceName, '橙子与子怡的四季')
})

test('不可用状态下主按钮直接返回广场', async () => {
  responseHandler = (options) => options.success({
    statusCode: 200,
    data: { success: false, message: '情侣空间不存在', errorCode: '20032' },
  })
  const page = createPage({ spaceId: '9999' })
  await flush()
  page.onPrimaryAction()
  assert.deepEqual(navigations, [{ type: 'back', delta: 1 }])
})

test('返回：有上级页面用 navigateBack，栈底用 reLaunch', async () => {
  responseHandler = (options) => options.success({
    statusCode: 200,
    data: { success: true, data: detailBody },
  })
  const page = createPage({ spaceId: '2001' })
  await flush()

  page.goBackToPlaza()
  assert.deepEqual(navigations, [{ type: 'back', delta: 1 }])

  navigations.length = 0
  pageStack = [{ route: 'pages/plaza-detail/index' }]
  page.goBackToPlaza()
  assert.deepEqual(navigations, [{ type: 'reLaunch', url: '/pages/plaza/index' }])
})

test('卸载后忽略在途响应', async () => {
  let release = null
  responseHandler = (options) => {
    release = () => options.success({ statusCode: 200, data: { success: true, data: detailBody } })
  }
  const page = createPage({ spaceId: '2001' })
  await flush()
  page.onUnload()
  const snapshot = JSON.parse(JSON.stringify(page.data))
  release()
  await flush()
  assert.deepEqual(page.data, snapshot)
  assert.equal(page.data.space, null)
})

test('公开照片加载失败只回退对应一张', async () => {
  responseHandler = (options) => options.success({
    statusCode: 200,
    data: {
      success: true,
      data: Object.assign({}, detailBody, {
        photos: [
          detailBody.photos[0],
          { photoId: 11002, title: '夏日散步', url: 'https://cdn.example.com/p2.jpg' },
        ],
      }),
    },
  })
  const page = createPage({ spaceId: '2001' })
  await flush()

  page.onPhotoError({ currentTarget: { dataset: { index: 0 } } })
  assert.equal(page.data.space.photos[0].failed, true)
  assert.equal(page.data.space.photos[1].failed, undefined)

  // 越界索引不影响任何状态
  page.onPhotoError({ currentTarget: { dataset: { index: 9 } } })
  assert.equal(page.data.space.photos[1].failed, undefined)
})

// ============================ 公开故事 / 照片点击导航 ============================

const listDetailBody = Object.assign({}, detailBody, {
  stories: [
    { storyId: 8001, title: '第一次见面', summary: '', contentPreview: '预览一', contentLength: 12, hasContent: true },
    { storyId: 8002, title: '第一次一起看电影', summary: '散场后还在讨论剧情。', contentLength: 0, hasContent: false },
  ],
  photos: [
    { photoId: 11001, title: '周末早餐', url: 'https://cdn.example.com/p1.jpg' },
    { photoId: 11002, title: '夏日散步', url: 'https://cdn.example.com/p2.jpg' },
  ],
})

test('公开故事列表项点击：带 spaceId + storyId 进入公开故事详情（不使用列表下标）', async () => {
  responseHandler = (options) => options.success({
    statusCode: 200,
    data: { success: true, data: listDetailBody },
  })
  const page = createPage({ spaceId: '2001' })
  await flush()

  page.onOpenStory({ currentTarget: { dataset: { storyId: '8002' } } })
  assert.deepEqual(navigations, [{
    type: 'navigateTo',
    url: '/pages/plaza-story/plaza-story?spaceId=2001&storyId=8002',
  }])
  // 列表顺序变化后再点同一篇，URL 里的内容标识不变，仍然打开同一篇。
  pendingCompletes.forEach(complete => complete({}))
  pendingCompletes.length = 0
  page.data.space.stories.reverse()
  navigations.length = 0
  page.onOpenStory({ currentTarget: { dataset: { storyId: '8002' } } })
  assert.deepEqual(navigations, [{
    type: 'navigateTo',
    url: '/pages/plaza-story/plaza-story?spaceId=2001&storyId=8002',
  }])
})

test('公开故事列表项点击：非法或缺失标识不导航并提示', async () => {
  responseHandler = (options) => options.success({
    statusCode: 200,
    data: { success: true, data: listDetailBody },
  })
  const page = createPage({ spaceId: '2001' })
  await flush()

  page.onOpenStory({ currentTarget: { dataset: {} } })
  page.onOpenStory({ currentTarget: { dataset: { storyId: '../../etc/passwd' } } })
  page.onOpenStory({ currentTarget: {} })
  assert.deepEqual(navigations, [])
  assert.equal(toasts.length, 3)
})

test('公开照片列表项点击：带 spaceId + photoId 进入公开照片详情', async () => {
  responseHandler = (options) => options.success({
    statusCode: 200,
    data: { success: true, data: listDetailBody },
  })
  const page = createPage({ spaceId: '2001' })
  await flush()

  page.onOpenPhoto({ currentTarget: { dataset: { photoId: '11002' } } })
  assert.deepEqual(navigations, [{
    type: 'navigateTo',
    url: '/pages/plaza-photo/plaza-photo?spaceId=2001&photoId=11002',
  }])

  // 列表排序变化不影响定位：仍然按 photoId 传参
  pendingCompletes.forEach(complete => complete({}))
  pendingCompletes.length = 0
  page.data.space.photos.reverse()
  navigations.length = 0
  page.onOpenPhoto({ currentTarget: { dataset: { photoId: '11002' } } })
  assert.deepEqual(navigations, [{
    type: 'navigateTo',
    url: '/pages/plaza-photo/plaza-photo?spaceId=2001&photoId=11002',
  }])
})

test('公开照片列表项点击：非法标识不导航并提示', async () => {
  responseHandler = (options) => options.success({
    statusCode: 200,
    data: { success: true, data: listDetailBody },
  })
  const page = createPage({ spaceId: '2001' })
  await flush()

  page.onOpenPhoto({ currentTarget: { dataset: { photoId: 'abc' } } })
  page.onOpenPhoto({ currentTarget: { dataset: {} } })
  assert.deepEqual(navigations, [])
  assert.equal(toasts.length, 2)
})

test('快速连续点击只导航一次，导航结束后可再次点击', async () => {
  responseHandler = (options) => options.success({
    statusCode: 200,
    data: { success: true, data: listDetailBody },
  })
  const page = createPage({ spaceId: '2001' })
  await flush()

  const event = { currentTarget: { dataset: { storyId: '8001' } } }
  page.onOpenStory(event)
  // 导航尚未 complete 时的连击被导航锁挡住，不会叠加多个详情页。
  page.onOpenStory(event)
  page.onOpenPhoto({ currentTarget: { dataset: { photoId: '11001' } } })
  assert.equal(navigations.length, 1)

  pendingCompletes.forEach(complete => complete({}))
  pendingCompletes.length = 0
  page.onOpenStory(event)
  assert.equal(navigations.length, 2)
})

test('导航失败时提示并解锁，用户可以再次点击', async () => {
  responseHandler = (options) => options.success({
    statusCode: 200,
    data: { success: true, data: listDetailBody },
  })
  const page = createPage({ spaceId: '2001' })
  await flush()

  page.onOpenPhoto({ currentTarget: { dataset: { photoId: '11001' } } })
  assert.equal(failedNavigations.length, 1)
  // 小程序里 fail 之后仍会回调 complete，两者都要能安全释放导航锁。
  failedNavigations.forEach(fail => fail({ errMsg: 'navigateTo:fail' }))
  pendingCompletes.forEach(complete => complete({}))
  pendingCompletes.length = 0
  assert.equal(toasts.length, 1)
  assert.match(String(toasts[0]), /无法打开详情/)

  page.onOpenPhoto({ currentTarget: { dataset: { photoId: '11001' } } })
  assert.equal(navigations.length, 2)
})

test('故事列表项渲染出 hasContent 与正文预览字段，供整行可点击入口使用', async () => {
  responseHandler = (options) => options.success({
    statusCode: 200,
    data: { success: true, data: listDetailBody },
  })
  const page = createPage({ spaceId: '2001' })
  await flush()

  const [withContent, withoutContent] = page.data.space.stories
  assert.equal(withContent.hasContent, true)
  assert.equal(withContent.contentPreview, '预览一')
  assert.equal(withoutContent.hasContent, false)
  // 摘要为空时回退到正文预览，与后端 contentPreview 语义一致
  assert.equal(withContent.summary, '预览一')
})

// ============================ 故事章节 / 相册分类筛选 ============================

/** 带章节与相册分类的公开空间：故事 3 篇（相遇 2 / 日常 1），照片 3 张（居家 2 / 未分类 1）。 */
const categorizedBody = Object.assign({}, detailBody, {
  stories: [
    { storyId: 8001, title: '第一次见面', summary: '', chapterId: 301, chapterName: '相遇' },
    { storyId: 8002, title: '第一次一起看电影', summary: '', chapterId: 302, chapterName: '日常' },
    { storyId: 8003, title: '第二次见面', summary: '', chapterId: 301, chapterName: '相遇' },
  ],
  photos: [
    { photoId: 11001, title: '周末早餐', url: 'https://cdn.example.com/p1.jpg', photoCategoryId: 401, categoryName: '居家' },
    { photoId: 11002, title: '一起做饭', url: 'https://cdn.example.com/p2.jpg', photoCategoryId: 401, categoryName: '居家' },
    { photoId: 11003, title: '没有分类的照片', url: 'https://cdn.example.com/p3.jpg' },
  ],
})

function respondWithCategorized() {
  return (options) => options.success({
    statusCode: 200,
    data: { success: true, data: categorizedBody },
  })
}

test('分类筛选：默认选中「全部」，可见列表与后端列表一致', async () => {
  responseHandler = respondWithCategorized()
  const page = createPage({ spaceId: '2001' })
  await flush()

  assert.equal(page.data.activeStoryCategory, 'all')
  assert.equal(page.data.activePhotoCategory, 'all')
  assert.deepEqual(page.data.visibleStories.map(item => item.storyId), ['8001', '8002', '8003'])
  assert.deepEqual(page.data.visiblePhotos.map(item => item.photoId), ['11001', '11002', '11003'])
  assert.equal(page.data.storySummary, '3 篇')
  assert.equal(page.data.photoSummary, '3 张')

  // 分类项：「全部」+ 去重分类（按后端顺序）+ 末尾「未分类」
  assert.deepEqual(page.data.space.storyCategories, [
    { key: 'all', label: '全部', count: 3 },
    { key: '301', label: '相遇', count: 2 },
    { key: '302', label: '日常', count: 1 },
  ])
  assert.deepEqual(page.data.space.photoCategories, [
    { key: 'all', label: '全部', count: 3 },
    { key: '401', label: '居家', count: 2 },
    { key: 'uncategorized', label: '未分类', count: 1 },
  ])
})

test('故事章节筛选：切换后列表项与计数同步变化，可再切回「全部」', async () => {
  responseHandler = respondWithCategorized()
  const page = createPage({ spaceId: '2001' })
  await flush()

  page.onSelectStoryCategory({ currentTarget: { dataset: { key: '301' } } })
  assert.equal(page.data.activeStoryCategory, '301')
  assert.deepEqual(page.data.visibleStories.map(item => item.storyId), ['8001', '8003'])
  assert.equal(page.data.storySummary, '已筛选 2/3')
  // 照片区块不受故事筛选影响
  assert.deepEqual(page.data.visiblePhotos.map(item => item.photoId), ['11001', '11002', '11003'])
  assert.equal(page.data.photoSummary, '3 张')
  // 原始列表保持完整，切换分类不丢数据
  assert.equal(page.data.space.stories.length, 3)

  page.onSelectStoryCategory({ currentTarget: { dataset: { key: '302' } } })
  assert.deepEqual(page.data.visibleStories.map(item => item.storyId), ['8002'])
  assert.equal(page.data.storySummary, '已筛选 1/3')

  page.onSelectStoryCategory({ currentTarget: { dataset: { key: 'all' } } })
  assert.equal(page.data.activeStoryCategory, 'all')
  assert.deepEqual(page.data.visibleStories.map(item => item.storyId), ['8001', '8002', '8003'])
  assert.equal(page.data.storySummary, '3 篇')
})

test('相册分类筛选：切换后照片列表项变化，「未分类」只包含缺失分类的照片', async () => {
  responseHandler = respondWithCategorized()
  const page = createPage({ spaceId: '2001' })
  await flush()

  page.onSelectPhotoCategory({ currentTarget: { dataset: { key: '401' } } })
  assert.deepEqual(page.data.visiblePhotos.map(item => item.photoId), ['11001', '11002'])
  assert.equal(page.data.photoSummary, '已筛选 2/3')

  page.onSelectPhotoCategory({ currentTarget: { dataset: { key: 'uncategorized' } } })
  assert.deepEqual(page.data.visiblePhotos.map(item => item.photoId), ['11003'])
  assert.equal(page.data.photoSummary, '已筛选 1/3')
  assert.equal(page.data.space.photos.length, 3)
})

test('分类筛选：非法或不存在的 key 不改变状态，重复点击同一项不重复渲染', async () => {
  responseHandler = respondWithCategorized()
  const page = createPage({ spaceId: '2001' })
  await flush()

  page.onSelectStoryCategory({ currentTarget: { dataset: { key: '999' } } })
  assert.equal(page.data.activeStoryCategory, 'all')
  assert.equal(page.data.visibleStories.length, 3)

  page.onSelectStoryCategory({ currentTarget: { dataset: {} } })
  page.onSelectStoryCategory({ currentTarget: {} })
  page.onSelectPhotoCategory({ currentTarget: { dataset: { key: '' } } })
  assert.equal(page.data.activeStoryCategory, 'all')
  assert.equal(page.data.activePhotoCategory, 'all')

  page.onSelectStoryCategory({ currentTarget: { dataset: { key: '301' } } })
  const snapshot = page.data.visibleStories
  page.onSelectStoryCategory({ currentTarget: { dataset: { key: '301' } } })
  assert.equal(page.data.visibleStories, snapshot, '同一分类重复点击不重新计算')
})

test('分类筛选：切换分类后点击列表项仍用内容 ID 导航（不受筛选下标影响）', async () => {
  responseHandler = respondWithCategorized()
  const page = createPage({ spaceId: '2001' })
  await flush()

  page.onSelectStoryCategory({ currentTarget: { dataset: { key: '301' } } })
  page.onSelectPhotoCategory({ currentTarget: { dataset: { key: '401' } } })

  page.onOpenStory({ currentTarget: { dataset: { storyId: page.data.visibleStories[1].storyId } } })
  assert.deepEqual(navigations, [{
    type: 'navigateTo',
    url: '/pages/plaza-story/plaza-story?spaceId=2001&storyId=8003',
  }])

  pendingCompletes.forEach(complete => complete({}))
  pendingCompletes.length = 0
  navigations.length = 0
  page.onOpenPhoto({ currentTarget: { dataset: { photoId: page.data.visiblePhotos[0].photoId } } })
  assert.deepEqual(navigations, [{
    type: 'navigateTo',
    url: '/pages/plaza-photo/plaza-photo?spaceId=2001&photoId=11001',
  }])
})

test('照片占位：筛选下标的失败状态按 photoId 写回原始列表', async () => {
  responseHandler = respondWithCategorized()
  const page = createPage({ spaceId: '2001' })
  await flush()

  page.onSelectPhotoCategory({ currentTarget: { dataset: { key: '401' } } })
  // 可见列表下标 1 对应原始列表下标 1（11002）
  page.onPhotoError({ currentTarget: { dataset: { index: 1 } } })
  assert.equal(page.data.space.photos[1].failed, true)
  assert.equal(page.data.visiblePhotos[1].failed, true)
  assert.equal(page.data.space.photos[0].failed, undefined)
  assert.equal(page.data.space.photos[2].failed, undefined)

  // 切到「未分类」：可见下标 0 对应原始下标 2（11003），失败状态不能串到别的照片
  page.onSelectPhotoCategory({ currentTarget: { dataset: { key: 'uncategorized' } } })
  page.onSelectPhotoCategory({ currentTarget: { dataset: { key: '401' } } })
  assert.equal(page.data.space.photos[1].failed, true, '切回分类后失败状态仍跟着同一张照片')
  assert.equal(page.data.space.photos[2].failed, undefined)

  page.onPhotoError({ currentTarget: { dataset: { index: 0 } } })
  assert.equal(page.data.space.photos[0].failed, true)
  // 越界索引不影响任何状态
  page.onPhotoError({ currentTarget: { dataset: { index: 9 } } })
  assert.equal(page.data.space.photos[2].failed, undefined)
})

test('分类筛选：没有分类的空间只显示「全部」，chip 区不渲染', async () => {
  responseHandler = (options) => options.success({
    statusCode: 200,
    data: { success: true, data: listDetailBody },
  })
  const page = createPage({ spaceId: '2001' })
  await flush()

  assert.deepEqual(page.data.space.storyCategories, [{ key: 'all', label: '全部', count: 2 }])
  assert.deepEqual(page.data.space.photoCategories, [{ key: 'all', label: '全部', count: 2 }])
  assert.equal(page.data.visibleStories.length, 2)
  assert.equal(page.data.visiblePhotos.length, 2)
})

test('分类筛选：静默刷新后选中项仍然存在时保留筛选，分类消失时回到「全部」', async () => {
  responseHandler = respondWithCategorized()
  const page = createPage({ spaceId: '2001' })
  await flush()
  page.onSelectStoryCategory({ currentTarget: { dataset: { key: '301' } } })
  assert.equal(page.data.activeStoryCategory, '301')

  // 返回详情页触发静默刷新：章节仍在，筛选保留
  page.setData({ spaceId: '2001' })
  const reload = page.loadDetail({ silent: true })
  await reload
  await flush()
  assert.equal(page.data.activeStoryCategory, '301')
  assert.deepEqual(page.data.visibleStories.map(item => item.storyId), ['8001', '8003'])

  // 章节被删除：新数据里没有 301，自动回到「全部」，避免出现空列表
  responseHandler = (options) => options.success({
    statusCode: 200,
    data: { success: true, data: Object.assign({}, categorizedBody, {
      stories: [{ storyId: 8002, title: '第一次一起看电影', chapterId: 302, chapterName: '日常' }],
    }) },
  })
  await page.loadDetail({ silent: true })
  await flush()
  assert.equal(page.data.activeStoryCategory, 'all')
  assert.deepEqual(page.data.visibleStories.map(item => item.storyId), ['8002'])
  assert.equal(page.data.storySummary, '1 篇')
})

test('恋爱广场开关关闭时：详情页直接改道「我的」且不请求详情接口', async () => {
  const plazaSwitch = (await import('../miniprogram/utils/plaza-switch.js')).default
  plazaSwitch.setPlazaSwitchEnabledForTests(false)
  try {
    createPage({ spaceId: '2001' })
    await flush()
    assert.equal(requests.length, 0)
    assert.equal(navigations[navigations.length - 1].type, 'reLaunch')
    assert.equal(navigations[navigations.length - 1].url, '/pages/profile/profile')
  } finally {
    plazaSwitch.setPlazaSwitchEnabledForTests(true)
  }
})
