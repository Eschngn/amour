import { fetchPlazaSpaceDetail } from '../../api/plaza'
import type { PlazaError } from '../../api/plaza'
import { ensurePlazaSwitch } from '../../utils/plaza-switch'
import { PROFILE_ROUTE } from '../../utils/session-constants'
import { CATEGORY_ALL_KEY, adaptSpaceDetail, filterByCategory } from '../../utils/plaza-adapter'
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
   * 故事区块的 scroll-into-view 目标：切换章节 / 翻页后设为区块锚点 id，
   * 让新一页的第一篇故事出现在吸顶头下方；'' 表示不滚动。
   */
  storyScrollTarget: string
  /** 故事区块计数文案：全部时为「N 篇」，筛选后为「已筛选/总数」 */
  storySummary: string
  /** 照片区块计数文案 */
  photoSummary: string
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
  shouldScrollToStorySection(callback: (needsScroll: boolean) => void): void
  commitStoryPatch(patch: Partial<DetailPageData>, needsScroll: boolean): void
  scheduleStoryScrollTargetReset(): void
  onChangePage(event: WechatMiniprogram.BaseEvent): void
}

interface DetailCustom {
  requestSeq?: number
  disposed?: boolean
  /** 导航锁：避免快速连续点击重复 push 详情页 */
  navigating?: boolean
  /** scroll-into-view 锚点的清空定时器：定位生效后把锚点摘掉，避免后续渲染重复滚动。 */
  storyScrollTimer?: number | null
}

const SPACE_ID_PATTERN = /^\d{1,18}$/
const CONTENT_ID_PATTERN = /^\d{1,18}$/
/** 故事区块的滚动锚点：吸顶头是它的第一个子元素，对齐后第一篇故事正好在吸顶头下方。 */
const STORY_SECTION_ANCHOR = 'story-section'
/** 锚点保留时长（ms）：够这次定位生效即可，之后清空，避免列表重渲染时被重复应用。 */
const STORY_SCROLL_TARGET_RESET_MS = 300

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
    storyPage: 1,
    storyPageCount: 1,
    photoPage: 1,
    photoPageCount: 1,
    anniversaryPage: 1,
    anniversaryPageCount: 1,
  },

  async onLoad(query: Record<string, string | undefined>) {
    this.disposed = false
    // 恋爱广场总开关关闭时不再加载详情数据，直接改道「我的」模块。
    const plazaEnabled = await ensurePlazaSwitch()
    if (this.disposed) return
    if (!plazaEnabled) {
      wx.reLaunch({ url: PROFILE_ROUTE })
      return
    }
    this.requestSeq = 0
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
    // 滚动锚点的清空定时器一并取消，避免页面卸载后再写数据。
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
      ))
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
   * 故事分类切换前先量一次首篇是否已在可见区（首篇位置只由上方内容决定，与列表数据无关），
   * 再和定位锚点一起下发，保证「换内容」与「回到首篇」在同一帧生效。
   * 分类切换只保留点击这一种方式，列表本身不响应左右滑动。
   */
  applyCategoryFilter(kind: 'story' | 'photo', key: string): boolean {
    const space = this.data.space
    if (!space) return false
    if (kind === 'story') {
      if (key === this.data.activeStoryCategory) return false
      const view = buildCategoryView(space, key, this.data.activePhotoCategory, { storyPage: 1 })
      const patch = Object.assign({ activeStoryCategory: key }, view)
      // 空分类没有首篇可回：只更新数据（展示空提示），不做任何滚动定位。
      if (!view.visibleStories.length) {
        this.setData(patch)
        return true
      }
      this.shouldScrollToStorySection((needsScroll) => {
        this.commitStoryPatch(patch, needsScroll)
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
   * 判断换内容后是否需要把视图带回故事区块顶部。
   *
   * 首篇已经露在吸顶头下方时返回 false：再对齐一次会让列表在切换瞬间挪一下，
   * 也就是用户看到的闪动 / 跳动。空分类没有首篇可回，同样返回 false。
   *
   * 可见区域 = 滚动容器顶部（吸顶头吸住时下移一个头高）到滚动容器底部；
   * 首篇的顶部落在这个区间里就认为它已经在屏幕中。
   */
  shouldScrollToStorySection(callback: (needsScroll: boolean) => void) {
    if (this.disposed) return
    if (!this.data.visibleStories || !this.data.visibleStories.length) {
      callback(false)
      return
    }
    // 环境不支持节点查询（例如单测）：按需要定位处理，避免退化成「永不定位」。
    if (typeof wx.createSelectorQuery !== 'function') {
      callback(true)
      return
    }
    const query = wx.createSelectorQuery()
    query.select('.detail-scroll').boundingClientRect()
    query.select('.section-sticky-head').boundingClientRect()
    query.select('.story-list .story-item').boundingClientRect()
    query.exec((result) => {
      if (this.disposed) return
      const container = result && result[0]
      const head = result && result[1]
      const firstStory = result && result[2]
      // 量不到节点（查询失败 / 节点已销毁）：按需要定位处理，保持原有行为。
      if (!container || !firstStory) {
        callback(true)
        return
      }
      const headStuck = Boolean(head) && head.top <= container.top + 1
      const visibleTop = headStuck ? container.top + head.height : container.top
      const firstStoryVisible = firstStory.top >= visibleTop - 1 && firstStory.top < container.bottom - 1
      callback(!firstStoryVisible)
    })
  },

  /**
   * 下发故事区的数据更新；需要定位时把 scroll-into-view 锚点和数据放在同一次 setData。
   *
   * 关键点：锚点与列表数据同帧下发，view 层一次性完成「换内容 + 滚动」，
   * 不会出现「先在新内容上看到旧滚动位置、再跳一下」的中间帧。
   */
  commitStoryPatch(patch: Partial<DetailPageData>, needsScroll: boolean) {
    if (this.disposed) return
    if (!needsScroll) {
      this.setData(patch)
      return
    }
    const withTarget = Object.assign({}, patch, { storyScrollTarget: STORY_SECTION_ANCHOR })
    const apply = () => {
      if (this.disposed) return
      this.setData(withTarget, () => {
        if (this.disposed) return
        this.scheduleStoryScrollTargetReset()
      })
    }
    // 上一次定位的锚点还没被清掉：先清空（不产生任何视觉变化），否则值没变、scroll-view 不会再滚。
    if (!this.data.storyScrollTarget) {
      apply()
      return
    }
    this.setData({ storyScrollTarget: '' }, apply)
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
   * 上一页 / 下一页。
   *
   * 分页条用 dataset.kind 标识故事 / 照片 / 纪念日，dataset.step 固定为 -1 / +1；
   * 重新截取当前页并更新页码，已到边界或单页列表不会产生 setData。
   *
   * 故事翻页时把页码、新一页列表与定位锚点放在同一次 setData：换页与回到首篇同帧生效，
   * 不会出现「先在新内容上看到旧滚动位置、再跳一下」的闪动（见 commitStoryPatch）。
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

    const patch = Object.assign(
      { [pageKey]: next },
      buildCategoryView(space, this.data.activeStoryCategory, this.data.activePhotoCategory, {
        storyPage: kind === 'story' ? next : this.data.storyPage,
        photoPage: kind === 'photo' ? next : this.data.photoPage,
        anniversaryPage: kind === 'anniversary' ? next : this.data.anniversaryPage,
      }),
    ) as Partial<DetailPageData>

    if (kind !== 'story') {
      this.setData(patch)
      return
    }
    // 翻页前先量当前位置（首篇位置只由上方内容决定，与换页无关）：
    // 首篇已可见就不动，避免多跳一次；需要定位时锚点与页码、列表在同一次 setData 下发。
    this.shouldScrollToStorySection((needsScroll) => {
      this.commitStoryPatch(patch, needsScroll)
    })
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
