import test from 'node:test'
import assert from 'node:assert/strict'

/**
 * 公开故事列表「左右拖动切换章节」测试（小程序端）。
 *
 * 覆盖：
 * - 纯判定函数：位移阈值（含屏幕宽度比例）、甩动速度、纵向主导、左边缘保留区、边界不切换；
 * - 速度估算：只取松手前一小段采样，拖到一半停住再松手不算甩动；
 * - 页面级手势：拖动时两块面板实时跟手位移、相邻分类面板按方向渲染；
 *   松手位移够大 / 速度够快时吸附切换，位移与速度都不够时回弹；
 *   左边缘起点、多指、touchcancel、纵向滚动、边界阻尼都不切换；
 * - 切换分类后的滚动定位：点击 chip 与滑动切换都在新数据渲染完成后才下发滚动锚点，
 *   空分类不滚动；
 * - WXML 静态约束：两块面板共用同一个位移字段，触摸事件只绑在当前面板上。
 */

const {
  resolveSwipeRelease,
  computeSwipeVelocity,
  stepCategoryKey,
  isInEdgeGuardZone,
  DEFAULT_SWIPE_THRESHOLDS,
} = await import('../miniprogram/utils/swipe-category.ts')

/* -------------------- 纯判定函数 -------------------- */

/** 默认输入：从 x=300 左滑到 x=200（位移 -100px），无速度。 */
function releaseInput(overrides = {}) {
  return Object.assign({
    start: { x: 300, y: 300 },
    end: { x: 200, y: 306 },
    velocity: 0,
    viewportWidth: 375,
    canPrev: true,
    canNext: true,
  }, overrides)
}

test('拖动超过屏幕比例阈值时吸附到下一个 / 上一个分类', () => {
  assert.equal(resolveSwipeRelease(releaseInput()), 'next', '左滑 100px ≥ 375 * 0.18')
  assert.equal(
    resolveSwipeRelease(releaseInput({ start: { x: 100, y: 300 }, end: { x: 220, y: 300 } })),
    'prev',
    '右滑 120px',
  )
})

test('位移不足且速度不够时回弹（不切换）', () => {
  // 375 * 0.18 = 67.5px，62px 未达标
  assert.equal(resolveSwipeRelease(releaseInput({ end: { x: 262, y: 300 } })), null)
  // 屏幕再窄也至少要有 48px
  assert.equal(
    resolveSwipeRelease(releaseInput({ end: { x: 270, y: 300 }, viewportWidth: 200 })),
    null,
  )
})

test('纵向主导的滑动不切换（交回纵向滚动）', () => {
  assert.equal(resolveSwipeRelease(releaseInput({ end: { x: 220, y: 420 } })), null, '斜向但纵向为主')
  assert.equal(
    resolveSwipeRelease(releaseInput({ start: { x: 200, y: 300 }, end: { x: 200, y: 420 } })),
    null,
    '纯纵向滚动',
  )
})

test('快速轻扫即使位移不够也切换', () => {
  // 位移 30px 未达阈值，但速度 0.8px/ms 且与位移同向
  assert.equal(
    resolveSwipeRelease(releaseInput({ end: { x: 270, y: 302 }, velocity: -0.8 })),
    'next',
  )
  assert.equal(
    resolveSwipeRelease(releaseInput({ start: { x: 100, y: 300 }, end: { x: 130, y: 302 }, velocity: 0.8 })),
    'prev',
  )
})

test('速度与位移反向、或位移小于甩动下限时不切换', () => {
  assert.equal(
    resolveSwipeRelease(releaseInput({ end: { x: 270, y: 300 }, velocity: 0.8 })),
    null,
    '松手前回拉：速度与位移反向',
  )
  assert.equal(
    resolveSwipeRelease(releaseInput({ end: { x: 292, y: 300 }, velocity: -2 })),
    null,
    '只抖了 8px，低于 flickMinDistance',
  )
})

test('速度只看松手前一小段采样：拖到一半停住再松手不算甩动', () => {
  const samples = [{ x: 300, t: 0 }, { x: 260, t: 40 }, { x: 220, t: 200 }, { x: 219, t: 260 }]
  const velocity = computeSwipeVelocity(samples, 100)
  assert.ok(Math.abs(velocity) < 0.05, `停住后速度应接近 0，实际 ${velocity}`)
  assert.equal(computeSwipeVelocity([{ x: 300, t: 0 }]), 0, '单个采样点没有速度')
  assert.equal(computeSwipeVelocity([]), 0, '空采样没有速度')
  assert.equal(computeSwipeVelocity([{ x: 300, t: 0 }, { x: 240, t: 40 }], 100), -1.5, '向右为负')
})

test('到达第一个 / 最后一个分类后不再切换', () => {
  assert.equal(
    resolveSwipeRelease(releaseInput({ canPrev: false, start: { x: 100, y: 300 }, end: { x: 300, y: 300 } })),
    null,
    '已是第一个分类',
  )
  assert.equal(resolveSwipeRelease(releaseInput({ canNext: false })), null, '已是最后一个分类')
})

test('左边缘留给系统返回手势：起点或松手点落在保留区都不切换', () => {
  const edge = DEFAULT_SWIPE_THRESHOLDS.edgeGuardWidth
  assert.equal(
    resolveSwipeRelease(releaseInput({ start: { x: edge - 1, y: 300 }, end: { x: 300, y: 300 } })),
    null,
    '起点在保留区',
  )
  assert.equal(
    resolveSwipeRelease(releaseInput({ start: { x: 300, y: 300 }, end: { x: edge - 1, y: 300 } })),
    null,
    '松手时滑回保留区',
  )
  assert.equal(
    resolveSwipeRelease(releaseInput({ start: { x: edge + 1, y: 300 }, end: { x: 300, y: 300 } })),
    'prev',
    '保留区右侧正常识别',
  )
  assert.equal(isInEdgeGuardZone(edge - 1), true)
  assert.equal(isInEdgeGuardZone(edge + 1), false)
})

test('按方向步进分类，边界不循环，当前 key 无效时忽略', () => {
  const keys = ['all', 'a', 'b']
  assert.equal(stepCategoryKey(keys, 'a', 'prev'), 'all')
  assert.equal(stepCategoryKey(keys, 'a', 'next'), 'b')
  assert.equal(stepCategoryKey(keys, 'all', 'prev'), '', '已是第一个：不循环')
  assert.equal(stepCategoryKey(keys, 'b', 'next'), '', '已是最后一个：不循环')
  assert.equal(stepCategoryKey([], 'all', 'next'), '')
  assert.equal(stepCategoryKey(keys, 'zzz', 'next'), '', '当前 key 不在列表里')
})

/* -------------------- 页面级手势 -------------------- */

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
/** 等吸附 / 回弹动画（220ms + 一帧缓冲）收尾。 */
const settle = () => new Promise(resolve => setTimeout(resolve, 300))

function createPage(query) {
  const instance = Object.create(null)
  Object.assign(instance, pageOptions)
  instance.data = JSON.parse(JSON.stringify(pageOptions.data))
  // 记录每次下发的字段，用来断言「先渲染新分类、再触发滚动」的顺序
  instance.setDataCalls = []
  instance.setData = (patch, callback) => {
    instance.setDataCalls.push({ patch })
    Object.keys(patch).forEach((key) => {
      instance.data[key] = patch[key]
    })
    if (typeof callback === 'function') callback()
  }
  instance.onLoad(query)
  return instance
}

// 与微信 TouchEvent 一致：坐标字段是 clientX / clientY，而不是 x / y。
const point = (x, y) => ({ clientX: x, clientY: y })
const startEvent = (x, y) => ({ touches: [point(x, y)], changedTouches: [point(x, y)] })
const moveEvent = (x, y, fingers = 1) => ({
  touches: fingers > 1 ? [point(x, y), point(x + 4, y + 4)] : [point(x, y)],
  changedTouches: [point(x, y)],
})
const endEvent = (x, y) => ({ touches: [], changedTouches: [point(x, y)] })

async function loadPageWithCategories() {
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
  const instance = createPage({ spaceId: '7' })
  await flush()
  // 真机上由 SelectorQuery 量出；测试里直接给定，位移百分比换算才是确定的。
  instance.storyViewportWidth = 320
  return instance
}

test('页面：拖动过程中列表实时跟手，并按方向渲染相邻章节', async () => {
  const page = await loadPageWithCategories()
  page.onStoryListTouchStart(startEvent(300, 300))

  page.onStoryListTouchMove(moveEvent(260, 302))
  assert.equal(page.data.storySwipeSide, 'next', '左滑出现「下一个章节」面板')
  assert.equal(page.data.storySwipeOffset, -12.5, '-40px / 320px = -12.5%')
  assert.equal(page.data.storySwipePreview.length, 1, '相邻面板只渲染目标分类的第一页')
  assert.equal(page.data.storySwipePreview[0].storyId, '1')

  page.onStoryListTouchMove(moveEvent(220, 304))
  assert.equal(page.data.storySwipeOffset, -25, '继续拖动继续跟手，不松手不切换')
  assert.equal(page.data.activeStoryCategory, 'all')
})

test('页面：松手位移够大时吸附到下一个章节', async () => {
  const page = await loadPageWithCategories()
  page.onStoryListTouchStart(startEvent(300, 300))
  page.onStoryListTouchMove(moveEvent(240, 302))
  page.onStoryListTouchMove(moveEvent(160, 304))
  page.onStoryListTouchEnd(endEvent(160, 304))

  assert.equal(page.data.storySwipeOffset, -100, '吸附目标就是一个面板宽度')
  assert.equal(page.data.storySwipeSettling, true, '吸附阶段才开过渡')

  await settle()
  assert.equal(page.data.activeStoryCategory, '1')
  assert.equal(page.data.storySwipeOffset, 0, '切换完成后复位')
  assert.equal(page.data.storySwipeSide, '')
  assert.equal(page.data.storySwipePreview.length, 0)
  assert.equal(page.data.pagedStories.length, 1, '列表已换成目标章节')
})

test('页面：位移不够时回弹到原位，不切换分类', async () => {
  const page = await loadPageWithCategories()
  page.onStoryListTouchStart(startEvent(300, 300))
  page.onStoryListTouchMove(moveEvent(270, 301))
  page.onStoryListTouchMove(moveEvent(255, 301))
  // 慢速拖动：45px 走了 200ms，速度不够甩动阈值（否则会被当成快速轻扫）
  page.storySwipe.samples = [{ x: 300, t: 1000 }, { x: 255, t: 1200 }]
  page.onStoryListTouchEnd(endEvent(255, 301))

  assert.equal(page.data.storySwipeOffset, 0, '回弹到原位')
  assert.equal(page.data.storySwipeSettling, true)

  await settle()
  assert.equal(page.data.activeStoryCategory, 'all')
  assert.equal(page.data.storySwipeSide, '')
})

test('页面：快速轻扫（位移不够但速度够）也能切换', async () => {
  const page = await loadPageWithCategories()
  page.onStoryListTouchStart(startEvent(300, 300))
  page.onStoryListTouchMove(moveEvent(282, 301))
  // 真机上采样是连续 60Hz 的，测试里直接给定采样时间，避免两次调用挤在同一毫秒
  page.storySwipe.samples = [{ x: 300, t: 1000 }, { x: 282, t: 1030 }]
  page.onStoryListTouchEnd(endEvent(282, 301))

  await settle()
  assert.equal(page.data.activeStoryCategory, '1', '-0.6px/ms 的轻扫同样吸附')
})

test('页面：第一个章节继续右拉是阻尼位移，松手回弹不切换', async () => {
  const page = await loadPageWithCategories()
  page.onStoryListTouchStart(startEvent(120, 300))
  page.onStoryListTouchMove(moveEvent(220, 302))

  assert.equal(page.data.storySwipeSide, '', '没有上一个分类时不渲染相邻面板')
  assert.equal(page.data.storySwipeOffset, 8.75, '100px * 0.28 / 320px = 8.75%')

  page.onStoryListTouchEnd(endEvent(220, 302))
  await settle()
  assert.equal(page.data.activeStoryCategory, 'all')
  assert.equal(page.data.storySwipeOffset, 0)
})

test('页面：左边缘起点整段手势不产生位移（保留给系统返回）', async () => {
  const page = await loadPageWithCategories()
  const edge = DEFAULT_SWIPE_THRESHOLDS.edgeGuardWidth
  page.onStoryListTouchStart(startEvent(edge - 5, 300))
  page.onStoryListTouchMove(moveEvent(edge + 40, 300))
  page.onStoryListTouchEnd(endEvent(edge + 40, 300))

  assert.equal(page.data.storySwipeOffset, 0, '边缘手势连位移都不做')
  assert.equal(page.data.storySwipeSide, '')
  await settle()
  assert.equal(page.data.activeStoryCategory, 'all')
})

test('页面：多指、touchcancel、纵向滚动都不切换', async () => {
  const page = await loadPageWithCategories()

  page.onStoryListTouchStart(startEvent(300, 300))
  page.onStoryListTouchMove(moveEvent(240, 302, 2))
  page.onStoryListTouchEnd(endEvent(160, 302))
  await settle()
  assert.equal(page.data.activeStoryCategory, 'all', '多指取消')

  page.onStoryListTouchStart(startEvent(300, 300))
  page.onStoryListTouchMove(moveEvent(240, 302))
  page.onStoryListTouchCancel()
  await settle()
  assert.equal(page.data.activeStoryCategory, 'all', 'touchcancel 之后不再切换')

  page.onStoryListTouchStart(startEvent(300, 300))
  page.onStoryListTouchMove(moveEvent(302, 420))
  page.onStoryListTouchEnd(endEvent(302, 420))
  await settle()
  assert.equal(page.data.activeStoryCategory, 'all', '纵向滚动不切换')
})

/* -------------------- 分类切换后的滚动定位 -------------------- */

test('页面：点击章节 chip 时先渲染新分类，再下发滚动锚点', async () => {
  const page = await loadPageWithCategories()
  assert.equal(page.data.storyScrollTarget, '', '初始不滚动')

  page.onSelectStoryCategory({ currentTarget: { dataset: { key: '2' } } })
  assert.equal(page.data.activeStoryCategory, '2')
  assert.equal(page.data.storyScrollTarget, 'story-section', '定位到故事区块顶部')

  const categoryIndex = page.setDataCalls.findIndex(call => 'activeStoryCategory' in call.patch)
  const scrollIndex = page.setDataCalls.findIndex(call => call.patch.storyScrollTarget === 'story-section')
  assert.ok(categoryIndex > -1 && scrollIndex > categoryIndex, '滚动必须发生在新分类数据渲染完成之后')

  // 先清空再设置同一个锚点，小程序才会在连续切换时重新滚动
  const targets = page.setDataCalls
    .slice(categoryIndex)
    .filter(call => 'storyScrollTarget' in call.patch)
    .map(call => call.patch.storyScrollTarget)
  assert.deepEqual(targets, ['', 'story-section'])
})

test('页面：滑动切换吸附完成后同样定位到新分类第一篇故事', async () => {
  const page = await loadPageWithCategories()
  page.onStoryListTouchStart(startEvent(300, 300))
  page.onStoryListTouchMove(moveEvent(240, 302))
  page.onStoryListTouchMove(moveEvent(160, 304))
  page.onStoryListTouchEnd(endEvent(160, 304))

  assert.equal(page.data.storyScrollTarget, '', '吸附动画播完前不滚动')

  await settle()
  assert.equal(page.data.activeStoryCategory, '1')
  assert.ok(
    page.setDataCalls.some(call => call.patch.storyScrollTarget === 'story-section'),
    '吸附完成后下发滚动锚点',
  )
})

test('页面：分类为空时不触发滚动，也不报错', async () => {
  const page = await loadPageWithCategories()

  // 直接切到一个没有故事的结果：可见列表为空时不应该给 scroll-view 设锚点
  page.applyCategoryFilter('story', 'empty-category')
  assert.equal(page.data.pagedStories.length, 0)
  assert.equal(page.data.storyScrollTarget, '')

  // 即使被单独调用，空列表也直接返回
  page.data.visibleStories = []
  page.scrollStorySectionIntoView()
  assert.equal(page.data.storyScrollTarget, '')
})

/** 让页面拿到指定的几何信息：滚动容器 / 吸顶头 / 第一篇故事（单位 px）。 */
function stubStoryRects(rects) {
  globalThis.wx.createSelectorQuery = () => {
    const query = {
      select: () => query,
      // 视口宽度测量走回调形式：这里返回空值，页面用自己的兜底宽度
      boundingClientRect: (callback) => {
        if (typeof callback === 'function') callback(null)
        return query
      },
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

test('页面：第一篇故事已在视口内时切换分类不滚动（不闪动）', async () => {
  const page = await loadPageWithCategories()
  // 吸顶头吸在顶部（0~88），第一篇故事紧贴其下方，整段都在可视区域内
  stubStoryRects([
    { top: 0, bottom: 600, height: 600 },
    { top: 0, bottom: 88, height: 88 },
    { top: 88, bottom: 200, height: 112 },
  ])
  const from = page.setDataCalls.length

  page.onSelectStoryCategory({ currentTarget: { dataset: { key: '2' } } })

  const scrolled = page.setDataCalls
    .slice(from)
    .some(call => call.patch.storyScrollTarget === 'story-section')
  assert.equal(page.data.activeStoryCategory, '2')
  assert.equal(scrolled, false, '首篇已在视口内：不做任何滚动定位')
  restoreStoryRects()
})

test('页面：第一篇故事不在视口内时切换分类只滚动一次', async () => {
  const page = await loadPageWithCategories()
  // 列表已经滚过第一篇：它的顶部落在吸顶头上方
  stubStoryRects([
    { top: 0, bottom: 600, height: 600 },
    { top: 0, bottom: 88, height: 88 },
    { top: -60, bottom: 60, height: 120 },
  ])
  const from = page.setDataCalls.length

  page.onSelectStoryCategory({ currentTarget: { dataset: { key: '2' } } })

  const targets = page.setDataCalls
    .slice(from)
    .filter(call => 'storyScrollTarget' in call.patch)
    .map(call => call.patch.storyScrollTarget)
  assert.equal(page.data.activeStoryCategory, '2')
  assert.deepEqual(targets, ['', 'story-section'], '只下发一次定位：清空 + 锚点')
  restoreStoryRects()
})

test('页面：定位生效后清空锚点，避免后续渲染重复滚动', async () => {
  const page = await loadPageWithCategories()
  page.onSelectStoryCategory({ currentTarget: { dataset: { key: '2' } } })
  assert.equal(page.data.storyScrollTarget, 'story-section')

  await new Promise(resolve => setTimeout(resolve, 360))
  assert.equal(page.data.storyScrollTarget, '', '锚点只保留到这次定位生效')
})

test('WXML：两块面板共用位移百分比，触摸事件只绑在当前面板', async () => {
  const { readFileSync } = await import('node:fs')
  const wxml = readFileSync(new URL('../miniprogram/pages/plaza-detail/index.wxml', import.meta.url), 'utf8')
  assert.match(wxml, /class="story-list-viewport"/, '存在裁切用 viewport')
  assert.match(
    wxml,
    /story-panel story-panel-adjacent[\s\S]*?style="transform: translateX\(\{\{storySwipeOffset\}\}%\);"/,
    '相邻面板与当前面板共用同一个位移',
  )
  assert.match(
    wxml,
    /story-panel story-panel-current[\s\S]*?bind:touchstart="onStoryListTouchStart"[\s\S]*?bind:touchmove="onStoryListTouchMove"[\s\S]*?bind:touchend="onStoryListTouchEnd"[\s\S]*?bind:touchcancel="onStoryListTouchCancel"/,
    '当前面板监听整段触摸',
  )
  // 两块面板必须引用同一个位移字段，否则跟手时它们会错位
  assert.equal((wxml.match(/storySwipeOffset/g) || []).length, 2, '位移字段只给两块面板用')
  // 触摸事件不得绑到 chip 横向滚动区或整张卡片上，避免与 chip 自身的横向滚动叠加
  assert.doesNotMatch(wxml, /chip-scroll[^>]*bind:touch/, 'chip 滚动区不绑定滑动切换')

  const scrollOpen = wxml.indexOf('<scroll-view class="detail-scroll"')
  const headIndex = wxml.indexOf('class="section-sticky-head"')
  const listIndex = wxml.indexOf('class="story-list-viewport"')
  assert.ok(scrollOpen > -1 && headIndex > scrollOpen && listIndex > scrollOpen, '吸顶头和列表位于 detail-scroll 内')
  assert.ok(headIndex < listIndex, '吸顶头保持在列表上方')

  // 分类切换后的滚动定位：scroll-view 用 scroll-into-view，锚点是故事卡片本身
  assert.match(wxml, /scroll-into-view="\{\{storyScrollTarget\}\}"/, 'scroll-view 绑定滚动锚点')
  // 父页面返回依赖页面栈保留的滚动位置：不允许平滑滚动或受控滚动
  assert.doesNotMatch(wxml, /scroll-with-animation/, '不开启平滑滚动')
  assert.doesNotMatch(wxml, /scroll-top=/, '不绑定受控滚动位置')
  assert.match(
    wxml,
    /<view wx:if="\{\{space\.stories\.length\}\}" id="story-section" class="section-card section-card-sticky">/,
    '锚点在故事卡片上（吸顶头是其第一个子元素）',
  )
})
