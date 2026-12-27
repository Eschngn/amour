import { fetchPlazaSpaceDetail } from '../../api/plaza'
import type { PlazaError } from '../../api/plaza'
import { ensurePlazaSwitch } from '../../utils/plaza-switch'
import { PROFILE_ROUTE } from '../../utils/session-constants'
import { adaptPhotoDetail, formatPhotoDateTime } from '../../utils/plaza-adapter'
import type { SpacePhotoView } from '../../types/plaza'
import { withPageViewTracking } from '../../utils/page-view-lifecycle'

/**
 * 恋爱广场 · 公开照片详情页。
 *
 * 设计要点：
 * - 复用已有公开接口 `POST /gallery/space/detail`：公开照片没有独立详情接口，
 *   但空间详情已经返回该空间全部公开照片（含标题、描述、拍摄时间与地点）；
 * - 路由参数只有 spaceId + photoId，进入后按 photoId 在公开照片列表中精确匹配，
 *   不依赖上一页传入的列表下标 / 事件通道 / 本地缓存，
 *   因此分享、深链、刷新、列表排序或分页变化都不会打开错误的照片；
 * - 不做私密内容兜底：照片不在公开列表内（已删除、未公开、属于其它空间）时
 *   直接展示“照片已不可见”，不回退到相册私有接口；
 * - 一条公开照片是一条「多图笔记」（images 有序，images[0] 为封面）。
 *   左右滑动只发生在照片区域内：由 swiper 承载翻图与位移动画，
 *   页面、标题与描述文字全程不动，也不再跨到相邻笔记；
 * - 图片周围不再有任何文字提示，只保留「第几张/总数」的数量指示。
 */

interface PhotoPageData {
  spaceId: string
  photoId: string
  loading: boolean
  photo: SpacePhotoView | null
  photos: SpacePhotoView[]
  index: number
  /** 当前笔记内的图片列表（= photo.images，空时回退 [photo.url]） */
  imageUrls: string[]
  /** 当前笔记内的图片下标 */
  imageIndex: number
  /** 逐张记录加载失败：index -> true，一张失败不影响同组其它图片 */
  failedMap: Record<number, boolean>
  formattedDateTime: string
  error: string
  unavailable: boolean
}

interface PhotoMethods {
  loadPhoto(): Promise<void>
  applyPhoto(photos: SpacePhotoView[], index: number): void
  onPrimaryAction(): void
  backToSpace(): void
  onPreviewImage(event?: WechatMiniprogram.BaseEvent): void
  onPhotoError(event: WechatMiniprogram.BaseEvent): void
  onSwiperChange(event: WechatMiniprogram.CustomEvent): void
  onNavBack(): void
}

interface PhotoCustom {
  requestSeq?: number
  disposed?: boolean
  /** 本页所在的页面栈深度：用于区分“从公开空间进来”与“分享 / 扫码直达”。 */
  pageDepth?: number
}

const ID_PATTERN = /^\d{1,18}$/

Page<PhotoPageData, PhotoCustom & PhotoMethods>(withPageViewTracking<PhotoPageData, PhotoCustom & PhotoMethods>({
  data: {
    spaceId: '',
    photoId: '',
    loading: true,
    photo: null,
    photos: [],
    index: 0,
    imageUrls: [],
    imageIndex: 0,
    failedMap: {},
    formattedDateTime: '',
    error: '',
    unavailable: false,
  },

  async onLoad(query: Record<string, string | undefined>) {
    this.disposed = false
    // 恋爱广场总开关关闭时不再加载照片详情，直接改道「我的」模块。
    const plazaEnabled = await ensurePlazaSwitch()
    if (this.disposed) return
    if (!plazaEnabled) {
      wx.reLaunch({ url: PROFILE_ROUTE })
      return
    }
    this.requestSeq = 0
    // 进入时先记录一次深度，避免 onShow 之前的返回兜底判断拿到 undefined。
    this.pageDepth = getCurrentPages().length
    const source = query || {}
    const rawSpaceId = typeof source.spaceId === 'string' ? source.spaceId.trim() : ''
    const rawPhotoId = typeof source.photoId === 'string' ? source.photoId.trim() : ''
    const spaceId = ID_PATTERN.test(rawSpaceId) ? rawSpaceId : ''
    const photoId = ID_PATTERN.test(rawPhotoId) ? rawPhotoId : ''
    this.setData({ spaceId, photoId })

    if (!spaceId || !photoId) {
      this.setData({
        loading: false,
        error: '照片编号无效，请从公开空间重新打开',
        unavailable: true,
      })
      return
    }
    this.loadPhoto()
  },

  onShow() {
    // 记录真实页面栈深度：导航栏返回按钮由组件直接调用 wx.navigateBack，
    // 栈底（分享 / 扫码直达）时会失败，这里用进入时的深度判断后给兜底跳转。
    this.pageDepth = getCurrentPages().length
  },

  onUnload() {
    this.disposed = true
    this.requestSeq = (this.requestSeq || 0) + 1
  },

  /**
   * 通过公开空间详情定位照片。
   *
   * 只信 photoId：即使照片在列表中的位置变化，匹配结果也不会串到别的照片。
   */
  async loadPhoto() {
    const { spaceId, photoId } = this.data
    if (!spaceId || !photoId) return
    const seq = (this.requestSeq || 0) + 1
    this.requestSeq = seq
    this.setData({ loading: true, error: '', unavailable: false })

    try {
      const detail = await fetchPlazaSpaceDetail(spaceId)
      if (this.disposed || seq !== this.requestSeq) return
      const view = adaptPhotoDetail(detail, spaceId, photoId)
      if (!view) {
        // 照片已删除 / 改为私密 / 不属于该公开空间：内容级不可见，重试没有意义。
        this.setData({
          loading: false,
          photo: null,
          photos: [],
          imageUrls: [],
          imageIndex: 0,
          failedMap: {},
          error: '这张照片暂时无法查看，可能已被删除或不再公开',
          unavailable: true,
        })
        return
      }
      this.applyPhoto(view.photos, view.index)
    } catch (error) {
      if (this.disposed || seq !== this.requestSeq) return
      const plazaError = error as PlazaError
      this.setData({
        loading: false,
        photo: null,
        photos: [],
        imageUrls: [],
        imageIndex: 0,
        failedMap: {},
        error: plazaError && plazaError.message
          ? plazaError.message
          : '这张公开照片加载失败了，请稍后重试',
        unavailable: Boolean(plazaError && plazaError.unavailable),
      })
    }
  },

  /** 应用当前笔记：同步更新照片 ID，保证后续重试 / 返回都指向同一条笔记。 */
  applyPhoto(photos: SpacePhotoView[], index: number) {
    const list = Array.isArray(photos) ? photos : []
    if (!list.length) return
    const safeIndex = Math.min(Math.max(0, Number(index) || 0), list.length - 1)
    const photo = list[safeIndex]
    if (!photo) return
    const imageUrls = Array.isArray(photo.images) && photo.images.length
      ? photo.images
      : (photo.url ? [photo.url] : [])
    this.setData({
      loading: false,
      photo,
      photos: list,
      index: safeIndex,
      imageUrls,
      imageIndex: 0,
      failedMap: {},
      photoId: photo.photoId,
      formattedDateTime: formatPhotoDateTime(photo.takenTime),
      error: '',
      unavailable: false,
    })
  },

  onPrimaryAction() {
    if (this.data.unavailable) {
      this.backToSpace()
      return
    }
    this.loadPhoto()
  },

  /**
   * swiper 翻到新的一页：只更新当前下标，「第几张/总数」随之刷新。
   *
   * 不重设 photo / photos / imageUrls，也不触发页面滚动，
   * 因此标题与描述区域在滑动过程中保持完全静止。
   */
  onSwiperChange(event: WechatMiniprogram.CustomEvent) {
    if (this.disposed) return
    const total = (this.data.imageUrls || []).length
    if (!total) return
    const raw = event && event.detail ? Number(event.detail.current) : 0
    const safeIndex = Math.min(Math.max(0, Number.isFinite(raw) ? raw : 0), total - 1)
    if (safeIndex === this.data.imageIndex) return
    this.setData({ imageIndex: safeIndex })
  },

  /** 预览原图：先看当前笔记的全部图片，再补上其它笔记的封面，仍是公开数据。 */
  onPreviewImage(event?: WechatMiniprogram.BaseEvent) {
    const photo = this.data.photo
    if (!photo) return
    const own = (this.data.imageUrls || []).filter(Boolean)
    const dataset = event && event.currentTarget ? event.currentTarget.dataset : undefined
    const tapped = Number(dataset && dataset.index !== undefined ? dataset.index : this.data.imageIndex)
    const startIndex = Number.isInteger(tapped) && tapped >= 0 && tapped < own.length ? tapped : this.data.imageIndex
    const current = own[startIndex] || own[0] || photo.url
    if (!current) return
    const urls = own.slice()
    ;(this.data.photos || []).forEach((item) => {
      if (!item || item.photoId === photo.photoId) return
      const cover = item.images && item.images.length ? item.images[0] : item.url
      if (cover) urls.push(cover)
    })
    wx.previewImage({ current, urls: urls.length ? urls : [current] })
  },

  /** 单张图片加载失败：只标记该下标，其它图片仍可正常浏览，文字信息照常展示。 */
  onPhotoError(event: WechatMiniprogram.BaseEvent) {
    const dataset = event && event.currentTarget ? event.currentTarget.dataset : undefined
    const index = Number(dataset && dataset.index !== undefined ? dataset.index : -1)
    if (!Number.isInteger(index) || index < 0 || index >= this.data.imageUrls.length) return
    if (this.data.failedMap[index]) return
    this.setData({ failedMap: { ...this.data.failedMap, [index]: true } })
  },

  /**
   * 导航栏返回按钮的兜底：栈底时按 spaceId 重建公开空间页。
   */
  onNavBack() {
    if ((this.pageDepth || 1) > 1) return
    this.backToSpace()
  },

  /**
   * 返回公开空间。
   *
   * 优先 navigateBack（保留空间页的列表与滚动位置）；
   * 栈底（分享 / 扫码直达）时按 spaceId 重建公开空间页。
   */
  backToSpace() {
    const pages = getCurrentPages()
    if (pages.length > 1) {
      wx.navigateBack({ delta: 1 })
      return
    }
    const spaceId = this.data.spaceId
    const url = ID_PATTERN.test(spaceId)
      ? `/pages/plaza-detail/index?spaceId=${encodeURIComponent(spaceId)}`
      : '/pages/plaza/index'
    wx.reLaunch({ url })
  },
}, 'pages/plaza-photo/plaza-photo'))
