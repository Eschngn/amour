function formatDateTime(value, showTime) {
  if (!value) return '拍摄时间未记录'
  if (showTime === false) return formatDateOnly(value)
  const text = String(value)
  const datePart = text.slice(0, 10)
  const timePart = text.slice(11, 19)
  const parts = datePart.split('-')
  const date = parts.length === 3 ? `${parts[0]}年${parts[1]}月${parts[2]}日` : datePart
  return `${date}${timePart ? ` ${timePart}` : ''}`
}

function formatDateOnly(value) {
  const text = String(value)
  const parts = text.slice(0, 10).split('-')
  return parts.length === 3 ? `${parts[0]}年${parts[1]}月${parts[2]}日` : text.slice(0, 10)
}

function formatPhoto(photo) {
  return {
    ...photo,
    title: photo.title || '未命名照片',
    description: photo.description || '这一刻还没有写下文字。',
    categoryName: photo.categoryName || '共同回忆',
    location: photo.location || '地点未记录',
  }
}

/**
 * 相册笔记图片集合：images[0] 即封面。
 * 旧数据只有单张 url，读取侧回退为 [url]，保证改造前后数据结构一致。
 * 去重保序：重复地址会让 swiper 的 wx:key 冲突，也只会展示同一张图。
 */
function normalizeImages(record) {
  const source = record || {}
  const list = Array.isArray(source.images) ? source.images : []
  const images = []
  const seen = Object.create(null)
  for (let index = 0; index < list.length; index += 1) {
    const value = typeof list[index] === 'string' ? list[index].trim() : ''
    if (!value || seen[value]) continue
    seen[value] = true
    images.push(value)
  }
  if (images.length > 0) return images
  const fallback = typeof source.url === 'string' ? source.url.trim() : ''
  return fallback ? [fallback] : []
}

const { withPageViewTracking } = require('../../utils/page-view-lifecycle')
const { guardPageReady } = require('../../utils/access-control')

Page(withPageViewTracking({
  data: {
    photo: null,
    photos: [],
    currentIndex: 0,
    formattedDateTime: '拍摄时间未记录',
    // 当前笔记（一条相册记录）内的图片集合与浏览状态：images[0] 即封面。
    // 左右滑动只改 imageIndex：swiper 自己完成照片区域内的横向位移，
    // 页面本身与标题 / 文字区域不参与任何位移或过渡动画。
    images: [],
    imageIndex: 0,
    // 当前这张是否加载失败（供占位与无障碍提示使用）
    imageError: false,
    // 逐张记录加载失败：index -> true，一张失败不影响同组其它图片
    failedMap: {},
    error: '',
  },

  async onLoad(options) {
    // 页面守卫：分享 / 深链 / 历史栈进入同样受控；
    // 未登录或没有情侣空间时跳回「我的」并展示创建 / 绑定提示。
    const allowed = await guardPageReady('pages/photo-detail/photo-detail')
    if (!allowed || this.pageUnloaded) return
    const id = Number(options.id)
    const storedPhotos = wx.getStorageSync('photoDetailCollection')
    if (Array.isArray(storedPhotos) && storedPhotos.length) {
      const storedIndex = storedPhotos.findIndex((item) => Number(item.id) === id)
      this.applyCollection(storedPhotos, storedIndex >= 0 ? storedIndex : 0)
    }

    const eventChannel = this.getOpenerEventChannel()
    eventChannel.on('photoData', ({ photos, index }) => {
      if (Array.isArray(photos) && photos.length) this.applyCollection(photos, Number(index) || 0)
    })

    if (!this.data.photo) this.setData({ error: '照片信息已失效，请返回相册重新打开' })
  },

  /**
   * 初始化 / 切换「相册笔记」：只有切换笔记时才重设 photos 与 images 数组，
   * 笔记内部的图片左右浏览由 swiper 自己维护，只回写标量 imageIndex。
   */
  applyCollection(photos, index) {
    const validPhotos = (Array.isArray(photos) ? photos : [])
      .filter((photo) => photo && normalizeImages(photo).length > 0)
      .map((photo) => ({ ...photo, images: normalizeImages(photo) }))
    if (!validPhotos.length) {
      this.setData({ error: '照片信息不存在' })
      return
    }
    const safeIndex = Math.min(Math.max(0, index), validPhotos.length - 1)
    const photo = validPhotos[safeIndex]
    const images = photo.images
    const formattedDateTime = formatDateTime(photo.takenTime, photo.showTime)
    this.setData({
      photo: { ...formatPhoto(photo), images, url: images[0] },
      photos: validPhotos,
      currentIndex: safeIndex,
      formattedDateTime,
      images,
      imageIndex: 0,
      imageError: false,
      failedMap: {},
      error: '',
    })
  },

  /**
   * swiper 翻到新的一页：只更新当前下标，计数指示「第几张/总数」随之刷新。
   *
   * 不重设 photo / photos / images，也不触发页面滚动，
   * 因此标题与描述区域在滑动过程中保持完全静止。
   */
  onImageChange(event) {
    if (this.pageUnloaded) return
    const total = this.data.images.length
    if (!total) return
    const rawIndex = event && event.detail ? Number(event.detail.current) : 0
    const safeIndex = Math.min(Math.max(0, Number.isFinite(rawIndex) ? rawIndex : 0), total - 1)
    if (safeIndex === this.data.imageIndex) return
    this.setData({
      imageIndex: safeIndex,
      imageError: Boolean(this.data.failedMap[safeIndex]),
    })
  },

  /** 单张图片加载失败：只标记该下标，其它图片仍可正常浏览。 */
  onImageError(event) {
    if (this.pageUnloaded) return
    const dataset = event && event.currentTarget ? event.currentTarget.dataset : undefined
    const index = Number(dataset && dataset.index !== undefined ? dataset.index : this.data.imageIndex)
    if (!Number.isInteger(index) || index < 0 || index >= this.data.images.length) return
    if (this.data.failedMap[index]) return
    const patch = { failedMap: { ...this.data.failedMap, [index]: true } }
    if (index === this.data.imageIndex) patch.imageError = true
    this.setData(patch)
  },

  /** 预览原图：从当前正在查看的那一张开始。 */
  previewImage(event) {
    const images = this.data.images
    if (!images.length) return
    const dataset = event && event.currentTarget ? event.currentTarget.dataset : undefined
    const tappedIndex = Number(dataset && dataset.index !== undefined ? dataset.index : this.data.imageIndex)
    const startIndex = Number.isInteger(tappedIndex) && tappedIndex >= 0 && tappedIndex < images.length
      ? tappedIndex
      : this.data.imageIndex
    wx.previewImage({ current: images[startIndex] || images[0], urls: images.slice() })
  },

  backToAlbum() {
    const pages = getCurrentPages()
    if (pages.length > 1) wx.navigateBack()
    else wx.reLaunch({ url: '/pages/photo/photo' })
  },

  onUnload() {
    this.pageUnloaded = true
  },
}, 'pages/photo-detail/photo-detail'))
