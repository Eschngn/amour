import test from 'node:test'
import assert from 'node:assert/strict'

/**
 * 公开空间详情页分页测试（小程序端）。
 *
 * 校验：
 * - 分页工具：少于一页不产生分页、多页正确截取、越界页码收敛、筛选后页码修正；
 * - 详情页：故事 / 照片 / 纪念日各有超过每页数量（8）的数据时按页展示，
 *   切换页码后内容正确更新，回到上一页恢复；
 * - 列表数据少时没有多余分页操作，分类筛选时页码重置，边界翻页不越界。
 */

const requests = []
let responseHandler = null
let pageOptions = null

globalThis.wx = {
  getAccountInfoSync: () => ({ miniProgram: { envVersion: 'release' } }),
  getStorageSync: () => '',
  removeStorageSync() {},
  request(options) {
    requests.push(options)
    if (responseHandler) responseHandler(options, requests.length)
  },
  showToast() {},
  navigateTo(options) {
    if (options && options.complete) options.complete({})
  },
  navigateBack() {},
  reLaunch() {},
}

globalThis.getCurrentPages = () => [{ route: 'pages/plaza-detail/index' }]
globalThis.getApp = () => ({ globalData: {} })
globalThis.Page = (options) => {
  pageOptions = options
}

await import('../miniprogram/pages/plaza-detail/index.ts')
const {
  PLAZA_DETAIL_PAGE_SIZE,
  getPlazaContentPageCount,
  slicePlazaContentPage,
  stepPlazaContentPage,
} = await import('../miniprogram/utils/plaza-content-pager.ts')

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
    // 与真实 Page.setData 一致：渲染完成后回调
    if (typeof callback === 'function') callback()
  }
  instance.onLoad(query)
  return instance
}

const manyItems = Array.from({ length: 19 }, (_, index) => index + 1)

test.beforeEach(() => {
  requests.length = 0
  responseHandler = null
})

// ------------------------ 分页工具 ------------------------

test('分页工具：每页数量与广场列表规范一致，少数据不分页', () => {
  assert.equal(PLAZA_DETAIL_PAGE_SIZE, 8)
  assert.equal(getPlazaContentPageCount(0), 1)
  assert.equal(getPlazaContentPageCount(1), 1)
  assert.equal(getPlazaContentPageCount(8), 1)
  assert.equal(getPlazaContentPageCount(9), 2)
  assert.equal(getPlazaContentPageCount(19), 3)
  assert.equal(stepPlazaContentPage(1, 1, 1), 0)
})

test('分页工具：多数据按页截取，内容随页码变化', () => {
  const first = slicePlazaContentPage(manyItems, 1)
  const second = slicePlazaContentPage(manyItems, 2)
  const third = slicePlazaContentPage(manyItems, 3)
  assert.deepEqual(first.items, manyItems.slice(0, 8))
  assert.deepEqual(second.items, manyItems.slice(8, 16))
  assert.deepEqual(third.items, manyItems.slice(16))
  assert.equal(first.hasNext, true)
  assert.equal(first.hasPrev, false)
  assert.equal(third.hasNext, false)

  // 越界页码收敛到末页，不会出现空白页
  assert.deepEqual(slicePlazaContentPage(manyItems, 99).items, third.items)
  assert.deepEqual(slicePlazaContentPage(null, 1).items, [])
})

test('分页工具：筛选后页码夹取与边界翻页', () => {
  assert.equal(stepPlazaContentPage(3, 1, 3), 0)
  assert.equal(stepPlazaContentPage(1, -1, 3), 0)
  assert.equal(stepPlazaContentPage(2, 1, 3), 3)
  const shortList = manyItems.slice(0, 10)
  assert.equal(slicePlazaContentPage(shortList, 3).page, 2)
})

// ------------------------ 详情页真实分页 ------------------------

/** 带 19 篇故事 / 19 张照片 / 19 个纪念日的公开空间（3 页）。 */
const manyBody = {
  spaceId: 2001,
  spaceName: '很多回忆的空间',
  description: '记录很多很多回忆。',
  coverImage: '',
  loveStartTime: '2024-05-20 19:30:00',
  members: [],
  publicStoryCount: 19,
  publicPhotoCount: 19,
  publicAnniversaryCount: 19,
  // 适配器要求图片地址可用、ID 为数字字符串，否则会丢弃该条记录。
  stories: manyItems.map(id => ({ storyId: String(8000 + id), title: `故事${id}`, summary: '' })),
  photos: manyItems.map(id => ({ photoId: String(11000 + id), title: `照片${id}`, url: 'https://cdn.example.com/p.jpg' })),
  anniversaries: manyItems.map(id => ({ anniversaryId: String(12000 + id), title: `纪念日${id}`, anniversaryDate: '2024-05-20' })),
}

function respondWithMany() {
  return (options) => options.success({
    statusCode: 200,
    data: { success: true, data: manyBody },
  })
}

test('故事很多时按页展示：首页 8 篇，下一页更新内容，上一页可返回', async () => {
  responseHandler = respondWithMany()
  const page = createPage({ spaceId: '2001' })
  await flush()

  assert.equal(page.data.storyPageCount, 3)
  assert.equal(page.data.storyPage, 1)
  assert.equal(page.data.pagedStories.length, 8)
  assert.equal(page.data.visibleStories.length, 19, '原始列表保持完整，翻页只截取展示')
  assert.deepEqual(page.data.pagedStories.map(item => item.title), manyItems.slice(0, 8).map(id => `故事${id}`))

  page.onChangePage({ currentTarget: { dataset: { kind: 'story', step: 1 } } })
  assert.equal(page.data.storyPage, 2)
  assert.deepEqual(page.data.pagedStories.map(item => item.title), manyItems.slice(8, 16).map(id => `故事${id}`))

  page.onChangePage({ currentTarget: { dataset: { kind: 'story', step: 1 } } })
  assert.equal(page.data.storyPage, 3)
  assert.equal(page.data.pagedStories.length, 3, '末页只展示剩余条目')
  assert.deepEqual(page.data.pagedStories.map(item => item.title), manyItems.slice(16).map(id => `故事${id}`))

  page.onChangePage({ currentTarget: { dataset: { kind: 'story', step: -1 } } })
  assert.equal(page.data.storyPage, 2)
  assert.equal(page.data.pagedStories[0].title, '故事9')
})

test('照片很多时按页展示：下一页内容正确更新且不影响故事分页', async () => {
  responseHandler = respondWithMany()
  const page = createPage({ spaceId: '2001' })
  await flush()

  assert.equal(page.data.photoPageCount, 3)
  assert.equal(page.data.pagedPhotos.length, 8)
  assert.equal(page.data.pagedPhotos[0].title, '照片1')

  page.onChangePage({ currentTarget: { dataset: { kind: 'photo', step: 1 } } })
  assert.equal(page.data.photoPage, 2)
  assert.deepEqual(page.data.pagedPhotos.map(item => item.title), manyItems.slice(8, 16).map(id => `照片${id}`))
  assert.equal(page.data.storyPage, 1, '照片翻页不影响故事页码')
  assert.deepEqual(page.data.pagedStories.map(item => item.title), manyItems.slice(0, 8).map(id => `故事${id}`))
})

test('纪念日很多时按页展示：末页与边界不越界', async () => {
  responseHandler = respondWithMany()
  const page = createPage({ spaceId: '2001' })
  await flush()

  assert.equal(page.data.anniversaryPageCount, 3)
  assert.equal(page.data.pagedAnniversaries.length, 8)
  page.onChangePage({ currentTarget: { dataset: { kind: 'anniversary', step: 1 } } })
  page.onChangePage({ currentTarget: { dataset: { kind: 'anniversary', step: 1 } } })
  assert.equal(page.data.anniversaryPage, 3)
  assert.equal(page.data.pagedAnniversaries.length, 3)
  page.onChangePage({ currentTarget: { dataset: { kind: 'anniversary', step: 1 } } })
  assert.equal(page.data.anniversaryPage, 3, '已在末页继续下一页不越界')
})

test('列表数据少时没有多余分页：单页列表页码恒为 1、翻页无效', async () => {
  responseHandler = (options) => options.success({
    statusCode: 200,
    data: {
      success: true,
      data: Object.assign({}, manyBody, {
        stories: manyBody.stories.slice(0, 3),
        photos: manyBody.photos.slice(0, 2),
        anniversaries: manyBody.anniversaries.slice(0, 1),
        publicStoryCount: 3,
        publicPhotoCount: 2,
        publicAnniversaryCount: 1,
      }),
    },
  })
  const page = createPage({ spaceId: '2001' })
  await flush()

  assert.equal(page.data.storyPageCount, 1)
  assert.equal(page.data.photoPageCount, 1)
  assert.equal(page.data.anniversaryPageCount, 1)
  assert.equal(page.data.pagedStories.length, 3)
  assert.equal(page.data.pagedPhotos.length, 2)
  assert.equal(page.data.pagedAnniversaries.length, 1)
  page.onChangePage({ currentTarget: { dataset: { kind: 'story', step: 1 } } })
  page.onChangePage({ currentTarget: { dataset: { kind: 'photo', step: 1 } } })
  assert.equal(page.data.storyPage, 1)
  assert.equal(page.data.photoPage, 1)
})

test('分类筛选后页码回到第 1 页，列表按筛选结果重新截取', async () => {
  const categorized = Object.assign({}, manyBody, {
    stories: manyItems.map(id => ({
      storyId: String(8000 + id),
      title: `故事${id}`,
      summary: '',
      chapterId: id <= 10 ? 301 : 302,
      chapterName: id <= 10 ? '相遇' : '日常',
    })),
  })
  responseHandler = (options) => options.success({
    statusCode: 200,
    data: { success: true, data: categorized },
  })
  const page = createPage({ spaceId: '2001' })
  await flush()

  page.onChangePage({ currentTarget: { dataset: { kind: 'story', step: 1 } } })
  assert.equal(page.data.storyPage, 2)
  page.onSelectStoryCategory({ currentTarget: { dataset: { key: '302' } } })
  assert.equal(page.data.storyPage, 1, '切换分类后回到第 1 页')
  assert.equal(page.data.storyPageCount, 2, '筛选后剩 9 篇，共 2 页')
  assert.equal(page.data.pagedStories.length, 8)
  assert.deepEqual(page.data.pagedStories.map(item => item.title), manyItems.slice(10, 18).map(id => `故事${id}`))
})

test('非法分页参数不产生任何变化', async () => {
  responseHandler = respondWithMany()
  const page = createPage({ spaceId: '2001' })
  await flush()
  const snapshot = JSON.parse(JSON.stringify(page.data))

  page.onChangePage({ currentTarget: { dataset: {} } })
  page.onChangePage({ currentTarget: { dataset: { kind: 'unknown', step: 1 } } })
  page.onChangePage({ currentTarget: { dataset: { kind: 'story', step: 5 } } })
  page.onChangePage({})
  assert.deepEqual(page.data, snapshot)
})
