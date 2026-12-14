import test from 'node:test'
import assert from 'node:assert/strict'
import { existsSync, readFileSync } from 'node:fs'

/**
 * 公开空间详情页：故事分类切换 / 翻页后的滚动定位测试（小程序端）。
 *
 * 覆盖：
 * - 点击章节 chip：分类数据与 scroll-into-view 锚点在同一次 setData 下发（同帧换内容 + 定位）；
 * - 首篇已在视口内时不带锚点（避免切换瞬间跳动），不在视口内时锚点随数据一起下发；
 * - 分类为空时不滚动、不报错；
 * - 锚点未清空时先清空再下发，保证连续操作仍能重新定位；
 * - 故事翻页后页码与锚点同一次下发；照片 / 纪念日翻页不触发故事滚动；
 * - 左右滑动切换已移除：WXML 没有触摸绑定与面板结构，脚本没有滑动相关代码。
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
  navigateTo() {},
  navigateBack() {},
  reLaunch() {},
}
globalThis.getCurrentPages = () => [{ route: 'pages/plaza/index' }, { route: 'pages/plaza-detail/index' }]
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
  // 记录每次下发的字段，用来断言「换内容与定位是否同帧」
  instance.setDataCalls = []
  instance.setData = (patch, callback) => {
    instance.setDataCalls.push({ patch })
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
    if (typeof callback === 'function') callback()
  }
  instance.onLoad(query)
  return instance
}

/** 两个章节、每章一篇故事的空间详情响应。 */
function respondWithCategories() {
  const detail = {
    spaceId: 7,
    spaceName: '测试空间',
    status: 1,
    stories: [
      { storyId: 1, title: 'A', chapterId: 1, chapterName: '第一章', contentLength: 10 },
      { storyId: 2, title: 'B', chapterId: 2, chapterName: '第二章', contentLength: 10 },
    ],
    photos: [],
    anniversaries: [],
  }
  responseHandler = options => options.success({ statusCode: 200, data: { success: true, data: detail } })
}

/** 19 篇故事的空间详情响应：故事列表共 3 页。 */
function respondWithManyStories() {
  const ids = Array.from({ length: 19 }, (_, index) => index + 1)
  const detail = {
    spaceId: 2001,
    spaceName: '很多回忆的空间',
    status: 1,
    stories: ids.map(id => ({ storyId: String(8000 + id), title: `故事${id}`, summary: '' })),
    photos: [],
    anniversaries: [],
  }
  responseHandler = options => options.success({ statusCode: 200, data: { success: true, data: detail } })
}

async function loadPage(respond) {
  respond()
  const instance = createPage({ spaceId: '2001' })
  await flush()
  return instance
}

const patchesSince = (page, from) => page.setDataCalls.slice(from).map(call => call.patch)
const anchorPatches = (page, from = 0) => patchesSince(page, from).filter(patch => patch.storyScrollTarget === 'story-section')

/** 让页面拿到指定的几何信息：滚动容器 / 吸顶头 / 第一篇故事（单位 px）。 */
function stubStoryRects(rects) {
  globalThis.wx.createSelectorQuery = () => {
    const query = {
      select: () => query,
      boundingClientRect: () => query,
      exec: (callback) => {
        if (typeof callback === 'function') callback(rects)
      },
    }
    return query
  }
}

function restoreStoryRects() {
  delete globalThis.wx.createSelectorQuery
}

/* -------------------- 分类切换 -------------------- */

test('点击章节 chip：分类数据与定位锚点在同一次 setData（同帧生效）', async () => {
  const page = await loadPage(respondWithCategories)
  assert.equal(page.data.storyScrollTarget, '', '初始不滚动')
  const from = page.setDataCalls.length

  page.onSelectStoryCategory({ currentTarget: { dataset: { key: '2' } } })

  assert.equal(page.data.activeStoryCategory, '2')
  assert.equal(page.data.pagedStories[0].title, 'B', '列表已换成新分类内容')
  const patches = patchesSince(page, from)
  assert.equal(patches.length, 1, '只下发一次，避免「先渲染再滚动」的中间帧')
  assert.equal(patches[0].activeStoryCategory, '2')
  assert.equal(patches[0].storyScrollTarget, 'story-section', '定位锚点与分类数据同帧下发')
})

test('首篇已在视口内时切换分类不滚动（不闪动）', async () => {
  const page = await loadPage(respondWithCategories)
  // 吸顶头吸在顶部（0~88），第一篇故事紧贴其下方
  stubStoryRects([
    { top: 0, bottom: 600, height: 600 },
    { top: 0, bottom: 88, height: 88 },
    { top: 88, bottom: 200, height: 112 },
  ])
  const from = page.setDataCalls.length

  page.onSelectStoryCategory({ currentTarget: { dataset: { key: '2' } } })

  const patches = patchesSince(page, from)
  assert.equal(patches.length, 1, '只更新数据')
  assert.equal(patches[0].activeStoryCategory, '2')
  assert.equal(anchorPatches(page, from).length, 0, '首篇已在视口内：不做任何滚动定位')
  restoreStoryRects()
})

test('首篇不在视口内时：锚点随分类数据一起下发', async () => {
  const page = await loadPage(respondWithCategories)
  // 列表已经滚过第一篇：它的顶部落在吸顶头上方
  stubStoryRects([
    { top: 0, bottom: 600, height: 600 },
    { top: 0, bottom: 88, height: 88 },
    { top: -60, bottom: 60, height: 120 },
  ])
  const from = page.setDataCalls.length

  page.onSelectStoryCategory({ currentTarget: { dataset: { key: '2' } } })

  const patches = patchesSince(page, from)
  assert.equal(patches.length, 1, '换内容与定位一次下发')
  assert.equal(patches[0].activeStoryCategory, '2')
  assert.equal(patches[0].storyScrollTarget, 'story-section')
  restoreStoryRects()
})

test('分类为空时不触发滚动，也不报错', async () => {
  const page = await loadPage(respondWithCategories)
  const from = page.setDataCalls.length

  page.applyCategoryFilter('story', 'empty-category')
  assert.equal(page.data.activeStoryCategory, 'empty-category')
  assert.equal(page.data.pagedStories.length, 0)
  assert.equal(anchorPatches(page, from).length, 0, '空分类没有首篇可回，不做定位')

  // 判定函数本身也给出「不需要滚动」
  let needsScroll = null
  page.data.visibleStories = []
  page.shouldScrollToStorySection((value) => {
    needsScroll = value
  })
  assert.equal(needsScroll, false)
})

test('上一次锚点未清空时：先清空再下发，仍能重新定位', async () => {
  const page = await loadPage(respondWithManyStories)
  // 模拟刚定位过、锚点还没被定时器清掉的瞬间
  page.data.storyScrollTarget = 'story-section'
  const from = page.setDataCalls.length

  page.onChangePage({ currentTarget: { dataset: { kind: 'story', step: 1 } } })

  const patches = patchesSince(page, from)
  assert.equal(patches.length, 2, '先清空（无视觉变化）再带锚点下发')
  assert.equal(patches[0].storyScrollTarget, '')
  assert.equal(patches[1].storyPage, 2)
  assert.equal(patches[1].storyScrollTarget, 'story-section')
})

test('定位生效后清空锚点，避免后续渲染重复滚动', async () => {
  const page = await loadPage(respondWithCategories)
  page.onSelectStoryCategory({ currentTarget: { dataset: { key: '2' } } })
  assert.equal(page.data.storyScrollTarget, 'story-section')

  await new Promise(resolve => setTimeout(resolve, 360))
  assert.equal(page.data.storyScrollTarget, '', '锚点只保留到这次定位生效')
})

/* -------------------- 翻页 -------------------- */

test('故事翻页：页码与定位锚点在同一次 setData（避免先看到旧位置再跳）', async () => {
  const page = await loadPage(respondWithManyStories)
  assert.equal(page.data.storyPageCount, 3)
  const from = page.setDataCalls.length

  page.onChangePage({ currentTarget: { dataset: { kind: 'story', step: 1 } } })

  assert.equal(page.data.storyPage, 2)
  assert.equal(page.data.pagedStories[0].title, '故事9', '列表已换成第 2 页内容')
  const patches = patchesSince(page, from)
  assert.equal(patches.length, 1, '换页与定位一次下发')
  assert.equal(patches[0].storyPage, 2)
  assert.equal(patches[0].storyScrollTarget, 'story-section')
})

test('照片 / 纪念日翻页不触发故事滚动', async () => {
  const page = await loadPage(respondWithCategories)
  const from = page.setDataCalls.length

  page.onChangePage({ currentTarget: { dataset: { kind: 'photo', step: 1 } } })
  page.onChangePage({ currentTarget: { dataset: { kind: 'anniversary', step: 1 } } })
  assert.equal(anchorPatches(page, from).length, 0, '只处理故事翻页')
})

test('非法分页参数不产生任何变化', async () => {
  const page = await loadPage(respondWithManyStories)
  const snapshot = JSON.parse(JSON.stringify(page.data))

  page.onChangePage({ currentTarget: { dataset: {} } })
  page.onChangePage({ currentTarget: { dataset: { kind: 'unknown', step: 1 } } })
  page.onChangePage({ currentTarget: { dataset: { kind: 'story', step: 5 } } })
  page.onChangePage({})
  assert.deepEqual(page.data, snapshot)
})

/* -------------------- 左右滑动已移除 -------------------- */

test('已移除左右滑动切换：没有触摸绑定、面板结构与滑动样式', async () => {
  const wxml = readFileSync(new URL('../miniprogram/pages/plaza-detail/index.wxml', import.meta.url), 'utf8')
  const page = readFileSync(new URL('../miniprogram/pages/plaza-detail/index.ts', import.meta.url), 'utf8')
  const less = readFileSync(new URL('../miniprogram/pages/plaza-detail/index.less', import.meta.url), 'utf8')

  // 列表只保留点击 chip 切换分类：不再监听触摸、不再有相邻面板
  assert.doesNotMatch(wxml, /bind:touch(start|move|end|cancel)/, '故事列表不绑定滑动手势')
  assert.doesNotMatch(wxml, /story-panel|storySwipe/, '不再有滑动面板与位移字段')
  assert.match(wxml, /class="story-list-viewport"[\s\S]*?class="story-list"[\s\S]*?template is="story-row"/)

  assert.doesNotMatch(page, /onStoryListTouch|storySwipe|swipe-category/, '脚本不再保留滑动切换逻辑')
  assert.doesNotMatch(less, /story-panel|is-settling|translateX\(\{\{storySwipeOffset\}\}\)/, '样式不再保留滑动动画')

  // 滑动判定工具随功能一起下线
  assert.equal(
    existsSync(new URL('../miniprogram/utils/swipe-category.ts', import.meta.url)),
    false,
    'swipe-category 工具应已删除',
  )
})
