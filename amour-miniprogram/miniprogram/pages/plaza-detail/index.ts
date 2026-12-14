import { fetchPlazaSpaceDetail } from '../../api/plaza'
import type { PlazaError } from '../../api/plaza'
import { CATEGORY_ALL_KEY, adaptSpaceDetail, filterByCategory } from '../../utils/plaza-adapter'
import {
  computeSwipeVelocity,
  isInEdgeGuardZone,
  resolveSwipeRelease,
  stepCategoryKey,
} from '../../utils/swipe-category'
import type { SwipeDirection, SwipeSample } from '../../utils/swipe-category'
import {
  PLAZA_DETAIL_PAGE_SIZE,
  slicePlazaContentPage,
  stepPlazaContentPage,
} from '../../utils/plaza-content-pager'
import type {
  SpaceAnniversaryView,
  SpaceCategoryOption,
  SpaceDetailView,
  SpacePhotoView,
  SpaceStoryView,
} from '../../types/plaza'
import { withPageViewTracking } from '../../utils/page-view-lifecycle'

/** 记录哪些页面实例刚打开过公开故事 / 照片详情：返回时只做一次静默刷新。 */
const returningFromDetail = new WeakSet<object>()

/**
 * 公开空间详情承接页。
 *
 * 职责：
 * - 接收公开空间标识，调用公开详情接口，展示基础公开信息与故事 / 照片 / 纪念日列表；
 * - 故事列表项跳「公开故事详情」、照片列表项跳「公开照片详情」，
 *   两个详情页都只接收 spaceId + 内容 ID，不传列表下标，详情页自行按 ID 拉取；
 * - 保留既有加载 / 失败 / 空数据 / 返回入口。
 *
 * 列表项整块是点击区域（不是只有标题或图片可点），并且点击时用内容 ID 导航，
 * 列表排序、分页或缓存变化都不会导致打开错误内容。
 */

interface DetailPageData {
  spaceId: string
  loading: boolean
  space: SpaceDetailView | null
  loadError: string
  unavailable: boolean
  coverFailed: boolean
  /** 当前选中的故事章节 key（CATEGORY_ALL_KEY 表示全部） */
  activeStoryCategory: string
  /** 当前选中的相册分类 key（CATEGORY_ALL_KEY 表示全部） */
  activePhotoCategory: string
  /** 按 activeStoryCategory 过滤后的故事列表，WXML 直接渲染这一份 */
  visibleStories: SpaceStoryView[]
  /** 按 activePhotoCategory 过滤后的照片列表 */
  visiblePhotos: SpacePhotoView[]
  /** 分页后当前页要渲染的故事 / 照片 / 纪念日（WXML 只渲染这几份短列表） */
  pagedStories: SpaceStoryView[]
  pagedPhotos: SpacePhotoView[]
  pagedAnniversaries: SpaceAnniversaryView[]
  /**
   * 故事区块的 scroll-into-view 目标：切换章节后设为区块锚点 id，
   * 让新分类的第一篇故事出现在吸顶头下方；'' 表示不滚动。
   */
  storyScrollTarget: string
  /** 故事区块计数文案：全部时为「N 篇」，筛选后为「已筛选/总数」 */
  storySummary: string
  /** 照片区块计数文案 */
  photoSummary: string
  /**
   * 故事列表当前的横向位移，单位是「面板宽度的百分比」：
   * 拖动阶段实时跟手，松手后吸附到 0（回弹）或 ±100（切到相邻分类）。
   * 用百分比而不是 px，吸附终点就是精确的一个面板宽度，不会因为量宽度有误差而抖动。
   */
  storySwipeOffset: number
  /** 相邻分类的第一页故事：只在跟手 / 吸附期间渲染，切换完成后清空 */
  storySwipePreview: SpaceStoryView[]
  /** 相邻面板相对当前列表的方向：'' 表示当前没有相邻面板（已在第一个 / 最后一个分类） */
  storySwipeSide: '' | SwipeDirection
  /** 是否处于松手吸附动画中：true 时面板才带过渡，拖动阶段必须严格跟手 */
  storySwipeSettling: boolean
  /** 三个列表当前页码与总页数；pageCount <= 1 时隐藏分页条 */
  storyPage: number
  storyPageCount: number
  photoPage: number
  photoPageCount: number
  anniversaryPage: number
  anniversaryPageCount: number
}

interface DetailMethods {
  loadDetail(options?: { silent?: boolean }): Promise<void>
  onPrimaryAction(): void
  goBackToPlaza(): void
  onCoverError(): void
  onPhotoError(event: WechatMiniprogram.BaseEvent): void
  onOpenStory(event: WechatMiniprogram.BaseEvent): void
  onOpenPhoto(event: WechatMiniprogram.BaseEvent): void
  openDetailPage(url: string): void
  onSelectStoryCategory(event: WechatMiniprogram.BaseEvent): void
  onSelectPhotoCategory(event: WechatMiniprogram.BaseEvent): void
  applyCategoryFilter(kind: 'story' | 'photo', key: string): boolean
  scrollStorySectionIntoView(): void
  applyStoryScrollTarget(): void
  scheduleStoryScrollTargetReset(): void
  measureStoryViewport(force?: boolean): void
  getStoryViewportWidth(): number
  buildStorySwipePreview(direction: SwipeDirection): { key: string, stories: SpaceStoryView[] } | null
  scheduleStorySwipeSettle(callback: () => void): void
  clearStorySwipeTimer(): void
  finishStorySwipeImmediately(): void
  bounceStorySwipeBack(): void
  clearStorySwipePanel(): void
  commitStorySwipe(key: string): void
  onChangePage(event: WechatMiniprogram.BaseEvent): void
  onStoryListTouchStart(event: WechatMiniprogram.TouchEvent): void
  onStoryListTouchMove(event: WechatMiniprogram.TouchEvent): void
  onStoryListTouchEnd(event: WechatMiniprogram.TouchEvent): void
  onStoryListTouchCancel(event: WechatMiniprogram.TouchEvent): void
}

interface DetailCustom {
  requestSeq?: number
  disposed?: boolean
  /** 导航锁：避免快速连续点击重复 push 详情页 */
  navigating?: boolean
  /** 公开故事列表横向滑动手势状态；null 表示当前没有进行中的手势。 */
  storySwipe?: {
    startX: number
    startY: number
    /** 起点已落在左边缘保留区：整段触摸都交给系统返回手势，不再识别切换。 */
    edge: boolean
    /** 手势途中出现多指 / 纵向主导等情况，已判定为「本次不切换」。 */
    cancelled: boolean
    /** 锁定的手势主方向：'' 表示还没超过方向锁阈值。 */
    axis: '' | 'horizontal' | 'vertical'
    /** 当前相邻面板的方向，用来避免每次 touchmove 都重建预览数据。 */
    side: '' | SwipeDirection
    /** 该方向相邻分类的 key；'' 表示已经到边界。 */
    targetKey: string
    /** 速度采样：只保留最近一小段，用来算松手瞬间的甩动速度。 */
    samples: SwipeSample[]
  } | null
  /** 吸附 / 回弹动画结束后的收尾动作；与定时器成对出现。 */
  storySwipeSettleAction?: (() => void) | null
  /** 吸附 / 回弹定时器；null 表示当前没有待收尾的动画。 */
  storySwipeTimer?: number | null
  /** 故事列表视口宽度（px），只用于把手指位移换算成百分比。 */
  storyViewportWidth?: number
  /** scroll-into-view 锚点的清空定时器：定位生效后把锚点摘掉，避免后续渲染重复滚动。 */
  storyScrollTimer?: number | null
}

const SPACE_ID_PATTERN = /^\d{1,18}$/
const CONTENT_ID_PATTERN = /^\d{1,18}$/
/** 故事区块的滚动锚点：吸顶头是它的第一个子元素，对齐后第一篇故事正好在吸顶头下方。 */
const STORY_SECTION_ANCHOR = 'story-section'
/** 锚点保留时长（ms）：够这次定位生效即可，之后清空，避免列表重渲染时被重复应用。 */
const STORY_SCROLL_TARGET_RESET_MS = 300
/** 吸附 / 回弹动画时长（ms），与 index.less 里 .story-panel.is-settling 的 transition 保持一致。 */
const STORY_SWIPE_SETTLE_MS = 220
/** 定时器比动画多留一帧，确保换分类时上一段过渡已经播完。 */
const STORY_SWIPE_SETTLE_BUFFER_MS = 20
/** 横向手势方向锁：任一方向位移超过该值就锁定主方向，锁定纵向后不再接管横向位移。 */
const STORY_SWIPE_AXIS_LOCK_PX = 8
/** 没有相邻分类时的跟手阻尼：越界拖动只走 28%，形成「拉不动」的边界反馈。 */
const STORY_SWIPE_RUBBER_RATIO = 0.28
/** 速度采样窗口（ms）：只取松手前这一小段，避免整段拖动取平均把速度稀释掉。 */
const STORY_SWIPE_VELOCITY_WINDOW_MS = 100
/** 速度采样上限：拖动再久也不会让采样数组无限增长。 */
const STORY_SWIPE_MAX_SAMPLES = 12
/** 量不到列表宽度时的兜底值（px）：只影响跟手比例，不影响吸附终点。 */
const STORY_SWIPE_FALLBACK_WIDTH = 375

/** 读一次窗口宽度，供「量不到列表宽度」时兜底；环境不支持时返回 0。 */
function readWindowWidth(): number {
  // 基础库版本差异：优先 getWindowInfo，旧版本退回 getSystemInfoSync（typings 尚未收录前者）。
  const wxApi = wx as unknown as {
    getWindowInfo?: () => { windowWidth?: number } | undefined
    getSystemInfoSync?: () => { windowWidth?: number } | undefined
  }
  const readers = [wxApi.getWindowInfo, wxApi.getSystemInfoSync]
  for (let index = 0; index < readers.length; index += 1) {
    const read = readers[index]
    if (typeof read !== 'function') continue
    const info = read()
    const width = Number(info && info.windowWidth)
    if (Number.isFinite(width) && width > 0) return width
  }
  return 0
}

/** 手指位移（px）换算成面板宽度的百分比，并夹在 ±100 之间。 */
function toOffsetPercent(offsetPx: number, viewportWidth: number): number {
  if (!Number.isFinite(offsetPx) || !Number.isFinite(viewportWidth) || viewportWidth <= 0) return 0
  const percent = (offsetPx / viewportWidth) * 100
  const clamped = Math.max(-100, Math.min(100, percent))
  // 保留两位小数：既够跟手，也避免每个 touchmove 都下发一长串浮点数。
  return Math.round(clamped * 100) / 100
}

/** 从 dataset 里读出合法的内容 ID；非法值返回空字符串，不发起导航。 */
function readContentId(dataset: WechatMiniprogram.IAnyObject | undefined, key: string): string {
  const source = dataset || {}
  const raw = String(source[key] === undefined || source[key] === null ? '' : source[key]).trim()
  return CONTENT_ID_PATTERN.test(raw) ? raw : ''
}

/**
 * 读 chip 的分类 key。
 *
 * 只接受当前列表里真实存在的 key：dataset 可能被改成任意字符串，
 * 不存在的 key 一律忽略，避免筛选后列表变空却没有对应 chip 可切回。
 */
function readCategoryKey(dataset: WechatMiniprogram.IAnyObject | undefined, options: SpaceCategoryOption[]): string {
  const source = dataset || {}
  const value = source.key
  const raw = String(value === undefined || value === null ? '' : value).trim()
  if (!raw) return ''
  const exists = options.some(option => option.key === raw)
  return exists ? raw : ''
}

/** 选中的分类在新数据里仍存在就保留，否则回到「全部」。 */
function keepCategoryIfPresent(options: SpaceCategoryOption[], activeKey: string): string {
  if (!activeKey || activeKey === CATEGORY_ALL_KEY) return CATEGORY_ALL_KEY
  return options.some(option => option.key === activeKey) ? activeKey : CATEGORY_ALL_KEY
}

/** 区块计数文案：未筛选时「N 篇 / N 张」，筛选后「已筛选 x/y」。 */
function categorySummary(visibleCount: number, totalCount: number, unit: string): string {
  if (visibleCount === totalCount) return `${totalCount} ${unit}`
  return `已筛选 ${visibleCount}/${totalCount}`
}

/**
 * 由展示模型 + 当前选中 key 推导出可见列表、当前页内容与计数文案（纯函数，便于测试）。
 * 保留 visibleStories / visiblePhotos（过滤后的整段列表）供翻页与按 ID 回写真失败状态，
 * 另外产出 paged* 短列表给 WXML 渲染，避免长列表一次铺开。
 */
function buildCategoryView(space: SpaceDetailView, storyKey: string, photoKey: string, pageState?: {
  storyPage?: number
  photoPage?: number
  anniversaryPage?: number
}): Pick<DetailPageData,
  'visibleStories' | 'visiblePhotos' | 'pagedStories' | 'pagedPhotos' | 'pagedAnniversaries'
  | 'storySummary' | 'photoSummary'
  | 'storyPage' | 'storyPageCount' | 'photoPage' | 'photoPageCount'
  | 'anniversaryPage' | 'anniversaryPageCount'
> {
  const visibleStories = filterByCategory(space.stories, {
    id: item => item.chapterId,
    label: item => item.chapterName,
  }, storyKey)
  const visiblePhotos = filterByCategory(space.photos, {
    id: item => item.photoCategoryId,
    label: item => item.categoryName,
  }, photoKey)

  const storyResult = slicePlazaContentPage(visibleStories, pageState?.storyPage || 1, PLAZA_DETAIL_PAGE_SIZE)
  const photoResult = slicePlazaContentPage(visiblePhotos, pageState?.photoPage || 1, PLAZA_DETAIL_PAGE_SIZE)
  const anniversaryResult = slicePlazaContentPage(
    space.anniversaries,
    pageState?.anniversaryPage || 1,
    PLAZA_DETAIL_PAGE_SIZE,
  )

  return {
    visibleStories,
    visiblePhotos,
    pagedStories: storyResult.items,
    pagedPhotos: photoResult.items,
    pagedAnniversaries: anniversaryResult.items,
    storySummary: categorySummary(visibleStories.length, space.stories.length, '篇'),
    photoSummary: categorySummary(visiblePhotos.length, space.photos.length, '张'),
    storyPage: storyResult.page,
    storyPageCount: storyResult.pageCount,
    photoPage: photoResult.page,
    photoPageCount: photoResult.pageCount,
    anniversaryPage: anniversaryResult.page,
    anniversaryPageCount: anniversaryResult.pageCount,
  }
}

Page<DetailPageData, DetailCustom & DetailMethods>(withPageViewTracking<DetailPageData, DetailCustom & DetailMethods>({
  data: {
    spaceId: '',
    loading: true,
    space: null,
    loadError: '',
    unavailable: false,
    coverFailed: false,
    activeStoryCategory: CATEGORY_ALL_KEY,
    activePhotoCategory: CATEGORY_ALL_KEY,
    visibleStories: [],
    visiblePhotos: [],
    pagedStories: [],
    pagedPhotos: [],
    pagedAnniversaries: [],
    storySummary: '',
    photoSummary: '',
    storyScrollTarget: '',
    storySwipeOffset: 0,
    storySwipePreview: [],
    storySwipeSide: '',
    storySwipeSettling: false,
    storyPage: 1,
    storyPageCount: 1,
    photoPage: 1,
    photoPageCount: 1,
    anniversaryPage: 1,
    anniversaryPageCount: 1,
  },

  onLoad(query: Record<string, string | undefined>) {
    this.disposed = false
    this.requestSeq = 0
    this.storySwipe = null
    this.storySwipeSettleAction = null
    this.storySwipeTimer = null
    this.storyViewportWidth = 0
    this.storyScrollTimer = null
    const rawId = typeof query.spaceId === 'string' ? query.spaceId.trim() : ''
    const spaceId = SPACE_ID_PATTERN.test(rawId) ? rawId : ''
    this.setData({ spaceId })
    if (!spaceId) {
      this.setData({
        loading: false,
        loadError: '空间编号无效，请从恋爱广场重新进入',
        unavailable: true,
      })
      return
    }
    this.loadDetail()
  },

  async onShow() {
    // 从公开故事 / 照片详情返回：静默刷新当前空间，保留已有内容与滚动位置。
    if (!returningFromDetail.delete(this)) return
    await this.loadDetail({ silent: true })
  },

  onUnload() {
    this.disposed = true
    // 让在途响应失效，避免卸载后 setData。
    this.requestSeq = (this.requestSeq || 0) + 1
    // 吸附 / 回弹定时器一并取消，避免页面卸载后再写数据。
    this.clearStorySwipeTimer()
    this.storySwipeSettleAction = null
    if (this.storyScrollTimer) {
      clearTimeout(this.storyScrollTimer)
      this.storyScrollTimer = null
    }
  },

  async loadDetail(options?: { silent?: boolean }) {
    const spaceId = this.data.spaceId
    if (!spaceId) return
    const silent = Boolean(options && options.silent)
    const seq = (this.requestSeq || 0) + 1
    this.requestSeq = seq

    if (!silent) {
      // 整页重载会销毁并重建故事区块：顺手清掉上一次的滚动锚点，避免重建后被重新应用。
      this.setData({ loading: true, loadError: '', unavailable: false, coverFailed: false, storyScrollTarget: '' })
    }
    try {
      const detail = await fetchPlazaSpaceDetail(spaceId)
      if (this.disposed || seq !== this.requestSeq) return
      const view = adaptSpaceDetail(detail)
      if (!view) {
        this.setData({
          loading: false,
          space: null,
          visibleStories: [],
          visiblePhotos: [],
          pagedStories: [],
          pagedPhotos: [],
          pagedAnniversaries: [],
          loadError: '这个空间暂时没有可展示的公开内容',
        })
        return
      }
      // 刷新后分类可能已经变了（章节 / 分类被删、内容被公开或撤回）：
      // 选中项仍然存在就保留，否则退回「全部」，避免列表突然空掉。
      const storyKey = keepCategoryIfPresent(view.storyCategories, this.data.activeStoryCategory)
      const photoKey = keepCategoryIfPresent(view.photoCategories, this.data.activePhotoCategory)
      this.setData(Object.assign(
        { loading: false, space: view, activeStoryCategory: storyKey, activePhotoCategory: photoKey },
        buildCategoryView(view, storyKey, photoKey, {
          storyPage: this.data.storyPage,
          photoPage: this.data.photoPage,
          anniversaryPage: this.data.anniversaryPage,
        }),
      ), () => {
        // 列表渲染完成后量一次宽度：跟手位移要按面板宽度换算成百分比。
        this.measureStoryViewport(true)
      })
    } catch (error) {
      if (this.disposed || seq !== this.requestSeq) return
      if (silent && this.data.space) {
        // 静默刷新失败时保留当前内容，不把用户已看到的页面替换成错误页。
        console.warn('公开空间刷新失败', error)
        return
      }
      const plazaError = error as PlazaError
      this.setData({
        loading: false,
        space: null,
        loadError: plazaError && plazaError.message ? plazaError.message : '公开空间加载失败了，请稍后重试',
        unavailable: Boolean(plazaError && plazaError.unavailable),
      })
    }
  },

  onPrimaryAction() {
    if (this.data.unavailable) {
      this.goBackToPlaza()
      return
    }
    this.loadDetail()
  },

  /** 用 navigateBack 返回，保留广场页的列表、分页与滚动位置。 */
  goBackToPlaza() {
    const pages = getCurrentPages()
    if (pages.length > 1) {
      wx.navigateBack({ delta: 1 })
      return
    }
    wx.reLaunch({ url: '/pages/plaza/index' })
  },

  onCoverError() {
    if (this.data.coverFailed) return
    this.setData({ coverFailed: true })
  },

  /**
   * 单张公开照片失败只回退这一张，不影响其它照片。
   *
   * dataset 里的 index 是「当前可见列表」的下标（筛选后与原始下标不同），
   * 因此按 photoId 回写到 space.photos 里的原始对象：
   * 切换筛选再切回来时，失败状态仍然跟着那张照片，而不会错误地落到别的照片上。
   */
  onPhotoError(event: WechatMiniprogram.BaseEvent) {
    const photos = this.data.space ? this.data.space.photos : []
    const visiblePhotos = this.data.visiblePhotos || []
    const dataset = event && event.currentTarget ? event.currentTarget.dataset : undefined
    const index = Number(dataset ? dataset.index : -1)
    if (!Number.isInteger(index) || index < 0 || index >= visiblePhotos.length) return
    const targetId = visiblePhotos[index].photoId
    const realIndex = photos.findIndex(photo => photo.photoId === targetId)
    if (realIndex < 0 || photos[realIndex].failed) return
    // 两条路径都要写：space.photos 保存原始状态（切换分类后仍然生效），
    // visiblePhotos 是当前渲染的列表，只更新前者视图层不会重绘占位。
    this.setData({
      [`space.photos[${realIndex}].failed`]: true,
      [`visiblePhotos[${index}].failed`]: true,
    })
  },

  onSelectStoryCategory(event: WechatMiniprogram.BaseEvent) {
    const dataset = event && event.currentTarget ? event.currentTarget.dataset : undefined
    const options = this.data.space ? this.data.space.storyCategories : []
    const key = readCategoryKey(dataset, options)
    if (!key) return
    this.applyCategoryFilter('story', key)
  },

  onSelectPhotoCategory(event: WechatMiniprogram.BaseEvent) {
    const dataset = event && event.currentTarget ? event.currentTarget.dataset : undefined
    const options = this.data.space ? this.data.space.photoCategories : []
    const key = readCategoryKey(dataset, options)
    if (!key) return
    this.applyCategoryFilter('photo', key)
  },

  /**
   * 切换分类筛选（点击 chip）。
   *
   * 只重算该区块的可见列表与计数，不重建整页；
   * 选中项没有变化时直接返回 false，避免无意义的 setData。
   *
   * 故事分类切换后会在渲染完成的回调里把故事区块对齐到滚动区域顶部（见
   * scrollStorySectionIntoView），否则用户停在旧分类的列表位置，看不到新分类的内容。
   *
   * 左右滑动切换不走这里：它要同时渲染「当前列表 + 相邻列表」两块面板，
   * 见 commitStorySwipe。
   */
  applyCategoryFilter(kind: 'story' | 'photo', key: string): boolean {
    const space = this.data.space
    if (!space) return false
    if (kind === 'story') {
      if (key === this.data.activeStoryCategory) return false
      this.setData(Object.assign(
        { activeStoryCategory: key },
        buildCategoryView(space, key, this.data.activePhotoCategory, { storyPage: 1 }),
      ), () => {
        // 等新分类的列表渲染完成再定位：此时区块位置与列表高度都已是新分类的。
        this.scrollStorySectionIntoView()
      })
      return true
    }
    if (key === this.data.activePhotoCategory) return false
    this.setData(Object.assign(
      { activePhotoCategory: key },
      buildCategoryView(space, this.data.activeStoryCategory, key, { photoPage: 1 }),
    ))
    return true
  },

  /**
   * 切换章节后按需把该分类的第一篇故事带回视口。
   *
   * 只在「第一篇故事不在可见区域」时滚动一次。它已经露在吸顶头下方时什么都不做：
   * 无条件对齐区块顶部会把已经对齐的列表再挪一次，用户看到的就是切换瞬间的闪动 / 跳动。
   *
   * 可见区域 = 滚动容器顶部（吸顶头吸住时下移一个头高）到滚动容器底部；
   * 第一篇的顶部落在这个区间里，就认为它已经在屏幕中，不做任何滚动。
   */
  scrollStorySectionIntoView() {
    if (this.disposed) return
    if (!this.data.visibleStories || !this.data.visibleStories.length) return
    // 环境不支持节点查询（例如单测）：退回无条件定位，避免行为退化成「永不定位」。
    if (typeof wx.createSelectorQuery !== 'function') {
      this.applyStoryScrollTarget()
      return
    }
    const query = wx.createSelectorQuery()
    query.select('.detail-scroll').boundingClientRect()
    query.select('.section-sticky-head').boundingClientRect()
    query.select('.story-panel-current .story-item').boundingClientRect()
    query.exec((result) => {
      if (this.disposed) return
      const container = result && result[0]
      const head = result && result[1]
      const firstStory = result && result[2]
      // 量不到节点（查询失败 / 节点已销毁）：保持当前位置，比滚到一个不确定的位置安全。
      if (!container || !firstStory) return
      const headStuck = Boolean(head) && head.top <= container.top + 1
      const visibleTop = headStuck ? container.top + head.height : container.top
      const firstStoryVisible = firstStory.top >= visibleTop - 1 && firstStory.top < container.bottom - 1
      if (firstStoryVisible) return
      this.applyStoryScrollTarget()
    })
  },

  /**
   * 执行一次 scroll-into-view 定位（锚点是故事卡片本身，吸顶头是其第一个子元素）。
   *
   * 小程序只在 scroll-into-view 的值变化时滚动，所以先清空再设置同一个 id，
   * 连续多次切换也能重新定位（与 profile-edit 的滚动定位写法一致）；
   * 定位生效后把锚点清空，避免之后列表重渲染时被重复应用。
   */
  applyStoryScrollTarget() {
    this.setData({ storyScrollTarget: '' }, () => {
      if (this.disposed) return
      this.setData({ storyScrollTarget: STORY_SECTION_ANCHOR }, () => {
        if (this.disposed) return
        this.scheduleStoryScrollTargetReset()
      })
    })
  },

  /** 定位生效后清空锚点；连续定位时重置定时器，只保留最后一次。 */
  scheduleStoryScrollTargetReset() {
    if (this.storyScrollTimer) {
      clearTimeout(this.storyScrollTimer)
    }
    this.storyScrollTimer = setTimeout(() => {
      this.storyScrollTimer = null
      if (this.disposed) return
      this.setData({ storyScrollTarget: '' })
    }, STORY_SCROLL_TARGET_RESET_MS)
  },

  /**
   * 量一次故事列表视口宽度。
   *
   * 宽度只参与「手指位移 → 百分比」的换算，吸附终点固定是 ±100%，
   * 所以即使这里量晚了、退化成窗口宽度，也只是跟手比例略有偏差，不会让切换落点抖动。
   */
  measureStoryViewport(force = false) {
    if (!force && this.storyViewportWidth && this.storyViewportWidth > 0) return
    if (typeof wx.createSelectorQuery !== 'function') return
    wx.createSelectorQuery()
      .select('.story-list-viewport')
      .boundingClientRect((rect) => {
        const width = rect ? Number(rect.width) : 0
        if (Number.isFinite(width) && width > 0) this.storyViewportWidth = width
      })
      .exec()
  },

  /** 换算位移用的列表宽度：优先用实测值，量不到时退到窗口宽度。 */
  getStoryViewportWidth(): number {
    const measured = Number(this.storyViewportWidth)
    if (Number.isFinite(measured) && measured > 0) return measured
    return readWindowWidth() || STORY_SWIPE_FALLBACK_WIDTH
  },

  /**
   * 取相邻分类的第一页故事，供跟手时的相邻面板渲染。
   *
   * 返回 null 表示该方向没有分类（已在第一个 / 最后一个），调用方改用阻尼位移，
   * 给用户「拉不动」的边界反馈，而不是切到一个不存在的分类。
   */
  buildStorySwipePreview(direction: SwipeDirection): { key: string, stories: SpaceStoryView[] } | null {
    const space = this.data.space
    if (!space) return null
    const key = stepCategoryKey(
      space.storyCategories.map(option => option.key),
      this.data.activeStoryCategory,
      direction,
    )
    if (!key) return null
    const stories = filterByCategory(space.stories, {
      id: item => item.chapterId,
      label: item => item.chapterName,
    }, key)
    return { key, stories: slicePlazaContentPage(stories, 1, PLAZA_DETAIL_PAGE_SIZE).items }
  },

  clearStorySwipeTimer() {
    if (!this.storySwipeTimer) return
    clearTimeout(this.storySwipeTimer)
    this.storySwipeTimer = null
  },

  /**
   * 安排吸附 / 回弹动画结束后的收尾动作。
   *
   * 定时器时长与 CSS 的 transition 对齐；连续操作时重置定时器，
   * 避免上一段动画的定时器提前跑掉、把新动画的收尾动作搅乱。
   */
  scheduleStorySwipeSettle(callback: () => void) {
    this.clearStorySwipeTimer()
    this.storySwipeSettleAction = callback
    this.storySwipeTimer = setTimeout(() => {
      this.storySwipeTimer = null
      const action = this.storySwipeSettleAction
      this.storySwipeSettleAction = null
      if (this.disposed || !action) return
      action()
    }, STORY_SWIPE_SETTLE_MS + STORY_SWIPE_SETTLE_BUFFER_MS)
  },

  /** 动画还没播完又按下手指：立刻收尾，新手势从静止状态重新计算位移。 */
  finishStorySwipeImmediately() {
    if (!this.storySwipeTimer) return
    this.clearStorySwipeTimer()
    const action = this.storySwipeSettleAction
    this.storySwipeSettleAction = null
    if (!this.disposed && action) action()
  },

  /** 摘掉相邻面板并复位位移：吸附 / 回弹动画结束后的最终静止状态。 */
  clearStorySwipePanel() {
    this.setData({
      storySwipeOffset: 0,
      storySwipeSide: '',
      storySwipePreview: [],
      storySwipeSettling: false,
    })
  },

  /** 松手后不切换：位移平滑回到 0，动画播完再摘掉相邻面板。 */
  bounceStorySwipeBack() {
    if (this.data.storySwipeOffset === 0 && !this.data.storySwipeSide) return
    this.setData({ storySwipeOffset: 0, storySwipeSettling: true })
    this.scheduleStorySwipeSettle(() => {
      this.clearStorySwipePanel()
    })
  },

  /**
   * 吸附到位后真正换分类。
   *
   * 新分类的列表数据与「位移归零 / 摘掉相邻面板」在同一次 setData 里下发：
   * 相邻面板此刻正好停在 0 位置，换成当前列表后视觉上完全重合，不会闪一下旧列表。
   */
  commitStorySwipe(key: string) {
    const space = this.data.space
    if (!space) {
      this.clearStorySwipePanel()
      return
    }
    this.setData(Object.assign(
      {
        activeStoryCategory: key,
        storySwipeOffset: 0,
        storySwipeSide: '' as const,
        storySwipePreview: [] as SpaceStoryView[],
        storySwipeSettling: false,
      },
      buildCategoryView(space, key, this.data.activePhotoCategory, { storyPage: 1 }),
    ), () => {
      // 吸附动画结束后同样把视图定位到新分类的第一篇故事。
      this.scrollStorySectionIntoView()
    })
  },

  /**
   * 公开故事列表：左右拖动实时跟手，松手按位移 / 速度吸附到上 / 下一个章节，否则回弹。
   *
   * 与系统「左边缘右滑返回」不冲突的关键：
   * - 起点落在左边缘保留区（见 swipe-category.ts 的 edgeGuardWidth）时整段手势直接放行，
   *   本页连位移都不做，系统返回手势与返回动画照常；
   * - 起点不在保留区、但松手时滑进保留区，同样不切换（见 resolveSwipeRelease），
   *   避免「页面返回了、章节也变了」的双重响应；
   * - 纵向主导的手势不改位移，滚动完全交给 scroll-view；
   * - 多指、touchcancel 一律取消并回弹；
   * - 到第一个 / 最后一个章节后不再切换，改成阻尼位移 + 回弹。
   */
  onStoryListTouchStart(event: WechatMiniprogram.TouchEvent) {
    const touch = event.touches && event.touches[0]
    // 坐标缺失（极少数被系统打断的事件）直接放弃本次手势，不做任何切换。
    if (!touch || !Number.isFinite(touch.clientX) || !Number.isFinite(touch.clientY)) {
      this.storySwipe = null
      return
    }
    // 上一次吸附动画还没播完就又按下：先收尾，本次手势从静止状态重新计算位移。
    this.finishStorySwipeImmediately()
    if (this.data.storySwipeOffset !== 0 || this.data.storySwipeSettling) {
      this.setData({ storySwipeOffset: 0, storySwipeSettling: false })
    }
    this.measureStoryViewport()
    this.storySwipe = {
      startX: touch.clientX,
      startY: touch.clientY,
      edge: isInEdgeGuardZone(touch.clientX),
      cancelled: false,
      axis: '',
      side: '',
      targetKey: '',
      samples: [{ x: touch.clientX, t: Date.now() }],
    }
  },

  onStoryListTouchMove(event: WechatMiniprogram.TouchEvent) {
    const swipe = this.storySwipe
    if (!swipe) return
    // 多指操作：按捏合 / 两只手等复杂手势处理，不参与分类切换。
    if (event.touches && event.touches.length > 1) {
      if (!swipe.cancelled) {
        swipe.cancelled = true
        this.bounceStorySwipeBack()
      }
      return
    }
    if (swipe.edge || swipe.cancelled) return
    const touch = event.touches && event.touches[0]
    if (!touch || !Number.isFinite(touch.clientX) || !Number.isFinite(touch.clientY)) return

    const dx = touch.clientX - swipe.startX
    const dy = touch.clientY - swipe.startY
    // 方向锁：先判定横向还是纵向，锁定后整段手势都按同一方向处理，斜着拖也不会来回抖。
    if (!swipe.axis) {
      if (Math.abs(dx) < STORY_SWIPE_AXIS_LOCK_PX && Math.abs(dy) < STORY_SWIPE_AXIS_LOCK_PX) return
      swipe.axis = Math.abs(dx) > Math.abs(dy) ? 'horizontal' : 'vertical'
    }
    if (swipe.axis !== 'horizontal') return

    const now = Date.now()
    swipe.samples.push({ x: touch.clientX, t: now })
    if (swipe.samples.length > STORY_SWIPE_MAX_SAMPLES) {
      swipe.samples.splice(0, swipe.samples.length - STORY_SWIPE_MAX_SAMPLES)
    }

    const patch: Partial<DetailPageData> = {}
    // 方向只在跨越 0 时变化：同向继续拖动不需要重建相邻面板数据。
    const side: SwipeDirection = dx < 0 ? 'next' : 'prev'
    if (side !== swipe.side) {
      const preview = this.buildStorySwipePreview(side)
      swipe.side = side
      swipe.targetKey = preview ? preview.key : ''
      // 相邻分类不存在（已到边界）时不渲染面板，位移改走阻尼。
      patch.storySwipeSide = preview ? side : ''
      patch.storySwipePreview = preview ? preview.stories : []
    }

    const width = this.getStoryViewportWidth()
    const offsetPx = swipe.targetKey
      ? Math.max(-width, Math.min(width, dx))
      : dx * STORY_SWIPE_RUBBER_RATIO
    patch.storySwipeOffset = toOffsetPercent(offsetPx, width)
    this.setData(patch)
  },

  onStoryListTouchEnd(event: WechatMiniprogram.TouchEvent) {
    const swipe = this.storySwipe
    this.storySwipe = null
    if (!swipe) return
    // 边缘起步的手势整段交给系统返回：本页从未改过位移，直接结束。
    if (swipe.edge) return
    const touch = event.changedTouches && event.changedTouches[0]
    if (swipe.cancelled || !touch || swipe.axis !== 'horizontal') {
      this.bounceStorySwipeBack()
      return
    }

    const keys = (this.data.space ? this.data.space.storyCategories : []).map(option => option.key)
    const currentIndex = keys.indexOf(this.data.activeStoryCategory)
    const direction = resolveSwipeRelease({
      start: { x: swipe.startX, y: swipe.startY },
      end: { x: touch.clientX, y: touch.clientY },
      velocity: computeSwipeVelocity(swipe.samples, STORY_SWIPE_VELOCITY_WINDOW_MS),
      viewportWidth: this.getStoryViewportWidth(),
      canPrev: currentIndex > 0,
      canNext: currentIndex >= 0 && currentIndex < keys.length - 1,
    })
    const targetKey = direction ? stepCategoryKey(keys, this.data.activeStoryCategory, direction) : ''
    // 位移 / 速度不够、该方向已到边界，或相邻面板与松手方向不一致：回到原位。
    if (!direction || !targetKey || swipe.side !== direction) {
      this.bounceStorySwipeBack()
      return
    }
    // 吸附：当前面板滑出、相邻面板落位，动画播完再换分类数据。
    this.setData({
      storySwipeOffset: direction === 'next' ? -100 : 100,
      storySwipeSettling: true,
    })
    this.scheduleStorySwipeSettle(() => {
      this.commitStorySwipe(targetKey)
    })
  },

  onStoryListTouchCancel() {
    // 来电 / 系统手势抢占等情况下取消：本次手势不切换，位移平滑回弹。
    this.storySwipe = null
    this.bounceStorySwipeBack()
  },

  /**
   * 上一页 / 下一页。
   *
   * 分页条用 dataset.kind 标识故事 / 照片 / 纪念日，dataset.step 固定为 -1 / +1；
   * 重新截取当前页并更新页码，已到边界或单页列表不会产生 setData。
   */
  onChangePage(event: WechatMiniprogram.BaseEvent) {
    const space = this.data.space
    if (!space) return
    const dataset = event && event.currentTarget ? event.currentTarget.dataset : undefined
    const kind = dataset ? dataset.kind : ''
    const step = Number(dataset ? dataset.step : 0)
    if ((kind !== 'story' && kind !== 'photo' && kind !== 'anniversary') || (step !== -1 && step !== 1)) return

    const pageKey = kind === 'story' ? 'storyPage' : kind === 'photo' ? 'photoPage' : 'anniversaryPage'
    const pageCountKey = kind === 'story' ? 'storyPageCount' : kind === 'photo' ? 'photoPageCount' : 'anniversaryPageCount'
    const next = stepPlazaContentPage(this.data[pageKey], step, this.data[pageCountKey])
    if (!next) return

    this.setData(Object.assign(
      { [pageKey]: next },
      buildCategoryView(space, this.data.activeStoryCategory, this.data.activePhotoCategory, {
        storyPage: kind === 'story' ? next : this.data.storyPage,
        photoPage: kind === 'photo' ? next : this.data.photoPage,
        anniversaryPage: kind === 'anniversary' ? next : this.data.anniversaryPage,
      }),
    ))
  },

  /**
   * 打开公开故事详情。
   *
   * 只把 spaceId + storyId 带进详情页，不带列表下标：
   * 详情页会按 ID 重新请求 `/gallery/space/story/detail`，
   * 因此即使列表排序、分页或缓存发生变化，打开的也是用户点的那一篇。
   */
  onOpenStory(event: WechatMiniprogram.BaseEvent) {
    const dataset = event && event.currentTarget ? event.currentTarget.dataset : undefined
    const storyId = readContentId(dataset, 'storyId')
    const spaceId = this.data.spaceId
    if (!storyId || !SPACE_ID_PATTERN.test(spaceId)) {
      wx.showToast({ title: '故事信息不完整，请稍后重试', icon: 'none' })
      return
    }
    this.openDetailPage(
      `/pages/plaza-story/plaza-story?spaceId=${encodeURIComponent(spaceId)}&storyId=${encodeURIComponent(storyId)}`,
    )
  },

  /**
   * 打开公开照片详情。
   *
   * 与故事一致：只传 spaceId + photoId，详情页在公开空间详情里按 photoId 精确匹配，
   * 不依赖照片在列表中的位置。
   */
  onOpenPhoto(event: WechatMiniprogram.BaseEvent) {
    const dataset = event && event.currentTarget ? event.currentTarget.dataset : undefined
    const photoId = readContentId(dataset, 'photoId')
    const spaceId = this.data.spaceId
    if (!photoId || !SPACE_ID_PATTERN.test(spaceId)) {
      wx.showToast({ title: '照片信息不完整，请稍后重试', icon: 'none' })
      return
    }
    this.openDetailPage(
      `/pages/plaza-photo/plaza-photo?spaceId=${encodeURIComponent(spaceId)}&photoId=${encodeURIComponent(photoId)}`,
    )
  },

  /**
   * 统一的公开详情页导航。
   *
   * - 用实例标记做短时导航锁，快速连续点击不会重复打开多个详情页；
   * - 失败时提示并解锁，用户仍可再次点击。
   */
  openDetailPage(url: string) {
    if (this.navigating) return
    this.navigating = true
    wx.navigateTo({
      url,
      success: () => returningFromDetail.add(this),
      complete: () => {
        this.navigating = false
      },
      fail: () => {
        wx.showToast({ title: '暂时无法打开详情，请稍后重试', icon: 'none' })
      },
    })
  },
}, 'pages/plaza-detail/index'))
