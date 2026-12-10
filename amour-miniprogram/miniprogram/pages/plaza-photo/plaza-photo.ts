import { fetchPlazaSpaceDetail } from '../../api/plaza'
import type { PlazaError } from '../../api/plaza'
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
 * - 一条公开照片是一条「多图笔记」（images 有序，images[0] 为封面）：
 *   左右滑动优先在笔记内多图间浏览，滑到边界时再切到相邻笔记；
 *   计数仍按笔记（一条多图笔记算一条），图片级指示单独展示。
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
  /** 当前图片加载失败，回退占位 */
  imageFailed: boolean
  formattedDateTime: string
  error: string
  unavailable: boolean
}

interface PhotoMethods {
  loadPhoto(): Promise<void>
  applyPhoto(photos: SpacePhotoView[], index: number): void
  applyImage(imageIndex: number): void
  onPrimaryAction(): void
  backToSpace(): void
  onPreviewImage(): void
  onPhotoError(event: WechatMiniprogram.BaseEvent): void
  onNavBack(): void
  onTouchStart(event: WechatMiniprogram.TouchEvent): void
  onTouchEnd(event: WechatMiniprogram.TouchEvent): void
}

interface PhotoCustom {
  requestSeq?: number
  disposed?: boolean
  touchStartX?: number
  touchStartY?: number
  /** 本页所在的页面栈深度：用于区分“从公开空间进来”与“分享 / 扫码直达”。 */
  pageDepth?: number
}

const ID_PATTERN = /^\d{1,18}$/
const SWIPE_THRESHOLD = 48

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
    imageFailed: false,
    formattedDateTime: '',
    error: '',
    unavailable: false,
  },

  onLoad(query: Record<string, string | undefined>) {
    this.disposed = false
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
    this.touchStartX = undefined
    this.touchStartY = undefined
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
          imageFailed: false,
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
        imageFailed: false,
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
      imageFailed: false,
      photoId: photo.photoId,
      formattedDateTime: formatPhotoDateTime(photo.takenTime),
      error: '',
      unavailable: false,
    })
  },

  /** 只切换笔记内图片下标，不动 photos / photo 整份数据（省 setData 体积）。 */
  applyImage(imageIndex: number) {
    const total = (this.data.imageUrls || []).length
    if (total === 0) return
    const safeIndex = Math.min(Math.max(0, Number(imageIndex) || 0), total - 1)
    this.setData({ imageIndex: safeIndex, imageFailed: false })
  },

  onPrimaryAction() {
    if (this.data.unavailable) {
      this.backToSpace()
      return
    }
    this.loadPhoto()
  },

  /** 预览原图：先看当前笔记的全部图片，再补上其它笔记的封面，仍是公开数据。 */
  onPreviewImage() {
    const photo = this.data.photo
    if (!photo) return
    const own = (this.data.imageUrls || []).filter(Boolean)
    const current = own[this.data.imageIndex] || own[0] || photo.url
    if (!current) return
    const urls = own.slice()
    ;(this.data.photos || []).forEach((item) => {
      if (!item || item.photoId === photo.photoId) return
      const cover = item.images && item.images.length ? item.images[0] : item.url
      if (cover) urls.push(cover)
    })
    wx.previewImage({ current, urls: urls.length ? urls : [current] })
  },

  /** 单张图片加载失败只标记当前图片，不阻塞文字信息。 */
  onPhotoError(event: WechatMiniprogram.BaseEvent) {
    const dataset = event && event.currentTarget ? event.currentTarget.dataset : undefined
    const index = Number(dataset && dataset.index !== undefined ? dataset.index : -1)
    const patch: Record<string, unknown> = { imageFailed: true, 'photo.failed': true }
    if (Number.isInteger(index) && index >= 0 && index < this.data.photos.length) {
      patch[`photos[${index}].failed`] = true
    }
    this.setData(patch)
  },

  /**
   * 导航栏返回按钮的兜底：栈底时按 spaceId 重建公开空间页。
   */
  onNavBack() {
    if ((this.pageDepth || 1) > 1) return
    this.backToSpace()
  },

  onTouchStart(event: WechatMiniprogram.TouchEvent) {
    const touch = event.touches && event.touches[0]
    if (!touch) return
    this.touchStartX = touch.clientX
    this.touchStartY = touch.clientY
  },

  /**
   * 左右轻扫：优先在笔记内多图间浏览，到笔记边界再切相邻笔记。
   *
   * 单图笔记（images 只有 1 张）时行为与改造前一致：直接切上一条 / 下一条笔记。
   */
  onTouchEnd(event: WechatMiniprogram.TouchEvent) {
    const startX = this.touchStartX
    const startY = this.touchStartY
    this.touchStartX = undefined
    this.touchStartY = undefined
    const touch = event.changedTouches && event.changedTouches[0]
    if (typeof startX !== 'number' || typeof startY !== 'number' || !touch) return

    const offsetX = touch.clientX - startX
    const offsetY = touch.clientY - startY
    if (Math.abs(offsetX) < SWIPE_THRESHOLD || Math.abs(offsetX) <= Math.abs(offsetY)) return

    const total = this.data.photos.length
    if (total === 0) return
    const forward = offsetX < 0
    const imageTotal = (this.data.imageUrls || []).length
    const nextImage = this.data.imageIndex + (forward ? 1 : -1)

    // 笔记内还有图片：只翻图，不换笔记。
    if (imageTotal > 1 && nextImage >= 0 && nextImage < imageTotal) {
      this.applyImage(nextImage)
      return
    }

    // 到笔记边界：切相邻笔记（前进落在首图，后退落在末图）。
    const nextIndex = this.data.index + (forward ? 1 : -1)
    if (nextIndex < 0 || nextIndex >= total) return
    this.applyPhoto(this.data.photos, nextIndex)
    const landed = forward ? 0 : Math.max(0, (this.data.imageUrls || []).length - 1)
    if (landed > 0) this.applyImage(landed)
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
