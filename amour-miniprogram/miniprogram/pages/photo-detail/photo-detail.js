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
 */
function normalizeImages(record) {
  const source = record || {}
  const list = Array.isArray(source.images) ? source.images : []
  const images = []
  for (let index = 0; index < list.length; index += 1) {
    const value = typeof list[index] === 'string' ? list[index].trim() : ''
    if (value) images.push(value)
  }
  if (images.length > 0) return images
  const fallback = typeof source.url === 'string' ? source.url.trim() : ''
  return fallback ? [fallback] : []
}

function padNumber(value) {
  return String(value).padStart(2, '0')
}

const { withPageViewTracking } = require('../../utils/page-view-lifecycle')
const { guardPageReady } = require('../../utils/access-control')

Page(withPageViewTracking({
  data: {
    photo: null,
    photos: [],
    currentIndex: 0,
    displayNumber: '01',
    formattedDateTime: '拍摄时间未记录',
    // 当前笔记（一条相册记录）内的图片集合与浏览状态：images[0] 即封面
    images: [],
    imageIndex: 0,
    imageIndicator: '',
    currentImageUrl: '',
    imageError: false,
    preloadPrevUrl: '',
    preloadNextUrl: '',
    // 相邻图片面板只承载「同一笔记内的上一张/下一张」，不跨笔记
    adjacentImageUrl: '',
    adjacentImageNumber: '',
    adjacentOffset: 0,
    adjacentTop: 0,
    detailOffset: 0,
    detailTransition: false,
    previewPhotos: [],
    previewCategories: [],
    backReveal: false,
    backDragging: false,
    scrollTop: 0,
    pageScrollEnabled: true,
    error: '',
  },

  async onLoad(options) {
    // 页面守卫：分享 / 深链 / 历史栈进入同样受控；
    // 未登录或没有情侣空间时跳回「我的」并展示创建 / 绑定提示。
    const allowed = await guardPageReady('pages/photo-detail/photo-detail')
    if (!allowed || this.pageUnloaded) return
    const id = Number(options.id)
    this.detailBackCommitting = false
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
   * 笔记内部的图片左右浏览走 applyImage，只更新标量字段。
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
    // 切换照片后回到页面顶部，让新照片的卡片完整露出：
    // 滑动过渡期间相邻面板已锚定在当前可视窗口（top = 当前滚动偏移），
    // 过渡结束时新照片的卡片正位于屏幕顶部，此时 scrollTop 归零是"隐形"的，
    // 不会像旧实现那样在空白过渡之后整页瞬间弹跳
    // （onDetailTouchEnd 切换提交时已把 scrollTop 同步为实际滚动位置，这里的 0 才会真正触发回顶）
    this.scrollOffsetPx = 0
    const previewPhotos = validPhotos.slice(0, 6).map((photo, index) => ({
      ...formatPhoto(photo),
      number: photo.number || padNumber(index + 1),
      coverUrl: photo.images[0],
      date: photo.takenTime ? photo.takenTime.slice(0, 10).replace(/-/g, '.') : '日期未记录',
    }))
    const previewCategories = Array.from(
      new Set(validPhotos.map((photo) => photo.categoryName).filter(Boolean)),
    )
    this.setData({
      photo: { ...formatPhoto(photo), images, url: images[0] },
      photos: validPhotos,
      currentIndex: safeIndex,
      displayNumber: String(safeIndex + 1).padStart(2, '0'),
      formattedDateTime,
      images,
      imageIndex: 0,
      imageIndicator: `${1} / ${images.length}`,
      currentImageUrl: images[0],
      imageError: false,
      preloadPrevUrl: '',
      preloadNextUrl: images[1] || '',
      adjacentImageUrl: '',
      adjacentImageNumber: '',
      adjacentOffset: 0,
      adjacentTop: 0,
      detailOffset: 0,
      detailTransition: false,
      previewPhotos,
      previewCategories,
      backReveal: false,
      backDragging: false,
      // scrollTop 归零：切换提交时已把 scroll-top 属性同步为实际滚动位置，
      // 这里 0 会真正触发一次回顶，使新照片卡片停留在过渡结束时的屏幕位置；
      // 初次加载时属性本就为 0，属于无操作，不会产生滚动指令
      scrollTop: 0,
      error: '',
    })
  },

  /** 笔记内图片切换：只更新标量字段，不重设 photos / photo 整份对象与 images 数组内容。 */
  applyImage(nextIndex, toTop) {
    const images = this.data.images
    if (!images.length) return
    const safeIndex = Math.min(Math.max(0, nextIndex), images.length - 1)
    const patch = {
      imageIndex: safeIndex,
      imageIndicator: `${safeIndex + 1} / ${images.length}`,
      currentImageUrl: images[safeIndex],
      imageError: false,
      preloadPrevUrl: images[safeIndex - 1] || '',
      preloadNextUrl: images[safeIndex + 1] || '',
      adjacentImageUrl: '',
      adjacentImageNumber: '',
      adjacentOffset: 0,
      detailOffset: 0,
      detailTransition: false,
    }
    if (toTop) {
      this.scrollOffsetPx = 0
      patch.scrollTop = 0
    }
    // 切换已落定：清除「已提交位移」标记，避免后续 touchcancel 误判为过渡中
    this.detailOffsetCommitted = 0
    this.setData(patch)
  },

  onDetailScroll(event) {
    // 记录滚动偏移（px）：滑动切换时把相邻面板锚定到当前可视窗口，
    // 避免页面滚动到下方后（描述文字较多时）下一张被定位在可视区之外而显示空白。
    // 只写实例字段、不做 setData，避免逐帧触发重渲染
    this.scrollOffsetPx = event.detail.scrollTop || 0
  },

  onImageError() {
    if (this.pageUnloaded) return
    this.setData({ imageError: true })
  },

  onDetailTouchStart(event) {
    const touch = event.touches && event.touches[0]
    // 快速连续滑动：上一次切换动画/回弹复位未结束时忽略新的手势，避免错图与状态错乱
    if (!touch || this.detailSwitchTimer || this.detailResetTimer || this.detailBackCommitting) return
    const windowWidth = wx.getSystemInfoSync().windowWidth
    // 返回手势触发区：仅屏幕最左侧边缘一条窄带（约屏宽 8%，16px～32px）。
    // 只有从这里开始右滑才返回上一级恋爱相册；
    // 其余区域（包括描述文字区左侧，未贴屏幕边缘）一律用于浏览笔记内的上一张/下一张。
    const edgeWidth = Math.max(16, Math.min(32, windowWidth * 0.08))
    this.detailTouchStart = { x: touch.clientX, y: touch.clientY }
    this.detailGestureDirection = ''
    this.detailBackGesture = false
    this.detailEdgeBackCandidate = touch.clientX <= edgeWidth
    // 新手势开始：上一次的位移提交已经结束，清掉标记
    this.detailOffsetCommitted = 0
    // 每次触摸开始先恢复纵向滚动，避免上次手势异常结束时遗留锁定状态
    this.setData({
      detailTransition: false,
      backDragging: false,
      backReveal: false,
      pageScrollEnabled: true,
      // 相邻面板锚定到当前滚动位置：页面向下滚动后（描述文字较长时），
      // 下一张图片仍从屏幕右侧滑入，而不是被定位在可视区之外导致空白
      adjacentTop: this.scrollOffsetPx || 0,
    })
  },

  onDetailTouchMove(event) {
    const start = this.detailTouchStart
    const touch = event.touches && event.touches[0]
    if (!start || !touch) return

    const offsetX = touch.clientX - start.x
    const offsetY = touch.clientY - start.y
    if (!this.detailGestureDirection && (Math.abs(offsetX) > 8 || Math.abs(offsetY) > 8)) {
      this.detailGestureDirection = Math.abs(offsetX) > Math.abs(offsetY) ? 'horizontal' : 'vertical'
      // 一旦判定为左右切换手势，立即禁用页面纵向滚动：
      // 避免手指在左右拖动过程中同时触发上下滚动（只在方向判定时切换一次，不逐帧 setData）
      if (this.detailGestureDirection === 'horizontal' && this.data.pageScrollEnabled) {
        this.setData({ pageScrollEnabled: false })
      }
    }
    // 纵向手势（阅读描述）不做任何横向切换，也不写位移字段
    if (this.detailGestureDirection !== 'horizontal') return

    const windowWidth = wx.getSystemInfoSync().windowWidth

    // 从左边缘开始右滑：锁定为返回手势，当前面板跟手右移，相册内容从左侧逐步露出
    if (this.detailEdgeBackCandidate && offsetX > 0) this.detailBackGesture = true
    if (this.detailBackGesture) {
      const clampedOffset = Math.max(0, Math.min(offsetX, windowWidth))
      this.setData({
        detailOffset: clampedOffset,
        adjacentImageUrl: '',
        adjacentImageNumber: '',
        adjacentOffset: 0,
        backReveal: true,
        backDragging: true,
      })
      return
    }

    // 笔记内图片左右浏览：direction=1 表示查看下一张
    const direction = offsetX < 0 ? 1 : -1
    const images = this.data.images
    const nextImageIndex = this.data.imageIndex + direction
    const hasAdjacentImage = nextImageIndex >= 0 && nextImageIndex < images.length
    // 首尾边界：位移按 0.28 衰减，形成跟手回弹而不是整屏滑出
    const displayOffset = hasAdjacentImage ? offsetX : offsetX * 0.28
    this.setData({
      detailOffset: displayOffset,
      adjacentImageUrl: hasAdjacentImage ? images[nextImageIndex] : '',
      adjacentImageNumber: hasAdjacentImage ? `${nextImageIndex + 1} / ${images.length}` : '',
      adjacentOffset: hasAdjacentImage ? displayOffset + (offsetX < 0 ? windowWidth : -windowWidth) : 0,
      // 方向判定前后可能产生少量纵向滚动，随手指移动刷新锚点，保证面板始终落在可视窗口内
      adjacentTop: this.scrollOffsetPx || 0,
    })
  },

  onDetailTouchEnd(event) {
    const start = this.detailTouchStart
    const touch = event.changedTouches && event.changedTouches[0]
    const direction = this.detailGestureDirection
    const wasBackGesture = this.detailBackGesture
    this.detailTouchStart = null
    this.detailGestureDirection = ''
    this.detailBackGesture = false
    this.detailEdgeBackCandidate = false
    // touchcancel 或纵向手势：只恢复滚动，不产生任何切换。
    // 但若已经产生过横向位移（拖到一半被系统打断 / 来电），必须把面板与相邻图片一起复位，
    // 否则会停留在半滑状态，出现「卡住 + 露出半张错图」。
    if (!start || !touch || direction !== 'horizontal') {
      if (!this.detailOffsetCommitted) {
        this.setData({
          pageScrollEnabled: true,
          detailOffset: 0,
          adjacentOffset: 0,
          adjacentImageUrl: '',
          adjacentImageNumber: '',
          detailTransition: false,
          backReveal: false,
          backDragging: false,
        })
      } else {
        this.setData({ pageScrollEnabled: true })
      }
      return
    }

    // 手势结束，恢复页面纵向滚动
    this.setData({ pageScrollEnabled: true })

    const offsetX = touch.clientX - start.x
    const windowWidth = wx.getSystemInfoSync().windowWidth

    // 左边缘右滑返回：超过阈值先把当前页滑出屏幕、露出完整相册，再执行真正的返回；否则回弹复位
    if (wasBackGesture) {
      if (offsetX >= windowWidth * 0.3) {
        this.detailBackCommitting = true
        this.setData({ detailOffset: windowWidth, detailTransition: true, backDragging: false })
        this.detailResetTimer = setTimeout(() => {
          this.detailResetTimer = null
          if (this.pageUnloaded) return
          this.setData({ backReveal: false })
          this.backToAlbum()
        }, 220)
      } else {
        this.setData({ detailOffset: 0, adjacentOffset: 0, detailTransition: true, backDragging: false })
        this.detailResetTimer = setTimeout(() => {
          this.detailResetTimer = null
          if (this.pageUnloaded) return
          this.setData({
            adjacentImageUrl: '',
            adjacentImageNumber: '',
            backReveal: false,
          })
        }, 220)
      }
      return
    }

    const nextImageIndex = this.data.imageIndex + (offsetX < 0 ? 1 : -1)
    const canSwitch = nextImageIndex >= 0 && nextImageIndex < this.data.images.length
    // 切换上一张/下一张的触发距离：约屏宽 12%（不小于 36px），轻滑即可切换
    const switchThreshold = Math.max(36, windowWidth * 0.12)
    const shouldSwitch = canSwitch && Math.abs(offsetX) >= switchThreshold
    if (!shouldSwitch) {
      // 边界回弹 / 未过阈值：复位位移，等过渡结束再卸载相邻面板，避免中途闪现
      this.setData({ detailOffset: 0, adjacentOffset: 0, detailTransition: true })
      this.detailResetTimer = setTimeout(() => {
        this.detailResetTimer = null
        if (this.pageUnloaded) return
        this.setData({ adjacentImageUrl: '', adjacentImageNumber: '' })
      }, 250)
      return
    }

    const targetOffset = offsetX < 0 ? -windowWidth : windowWidth
    this.detailOffsetCommitted = targetOffset
    this.setData({
      detailOffset: targetOffset,
      adjacentOffset: 0,
      detailTransition: true,
      // 把 scroll-top 属性同步为当前实际滚动位置（本身是原地滚动、无视觉变化），
      // 这样 applyImage 里归零 scrollTop 时才会真正触发一次回顶，
      // 使新图片停留在过渡结束时它所在的屏幕位置
      scrollTop: this.scrollOffsetPx || 0,
    })
    // 计时略长于过渡时长（220ms），等面板完全滑出屏幕后再切换图片，避免回摆/瞬跳
    this.detailSwitchTimer = setTimeout(() => {
      this.detailSwitchTimer = null
      if (this.pageUnloaded) return
      this.applyImage(nextImageIndex, true)
    }, 250)
  },

  onHide() {
    // 离开详情（返回相册 / 切后台）时清理定时器与手势残留状态，
    // 避免回到页面时残留 offset / transition / backReveal 造成错位或卡住
    if (this.detailSwitchTimer) {
      clearTimeout(this.detailSwitchTimer)
      this.detailSwitchTimer = null
    }
    if (this.detailResetTimer) {
      clearTimeout(this.detailResetTimer)
      this.detailResetTimer = null
    }
    this.detailTouchStart = null
    this.detailGestureDirection = ''
    this.detailBackGesture = false
    this.detailEdgeBackCandidate = false
    // 返回手势的提交标记必须一起清掉：navigateBack 万一失败（页面没被销毁）时，
    // 残留的 true 会让后续每一次 touchstart 都被挡掉，表现为「页面完全不能滑动」
    this.detailBackCommitting = false
    this.detailOffsetCommitted = 0
    if (this.pageUnloaded) return
    this.setData({
      detailOffset: 0,
      adjacentOffset: 0,
      adjacentImageUrl: '',
      adjacentImageNumber: '',
      detailTransition: false,
      backReveal: false,
      backDragging: false,
      pageScrollEnabled: true,
    })
  },

  onShow() {
    // 重新进入 / 从预览、后台返回时同样复位手势状态：
    // onHide 已在离开时清过一轮，这里兜底处理「隐藏期间定时器被清掉但位移未落地」的残影，
    // 保证再次进入同一条笔记时不会带着上一次的 offset / transition / backReveal。
    if (this.pageUnloaded) return
    this.detailTouchStart = null
    this.detailGestureDirection = ''
    this.detailBackGesture = false
    this.detailEdgeBackCandidate = false
    this.detailBackCommitting = false
    this.detailOffsetCommitted = 0
    if (this.detailSwitchTimer) {
      clearTimeout(this.detailSwitchTimer)
      this.detailSwitchTimer = null
    }
    if (this.detailResetTimer) {
      clearTimeout(this.detailResetTimer)
      this.detailResetTimer = null
    }
    this.setData({
      detailOffset: 0,
      adjacentOffset: 0,
      adjacentImageUrl: '',
      adjacentImageNumber: '',
      detailTransition: false,
      backReveal: false,
      backDragging: false,
      pageScrollEnabled: true,
    })
  },

  onUnload() {
    this.pageUnloaded = true
    if (this.detailSwitchTimer) clearTimeout(this.detailSwitchTimer)
    if (this.detailResetTimer) clearTimeout(this.detailResetTimer)
    this.detailSwitchTimer = null
    this.detailResetTimer = null
    this.detailTouchStart = null
    this.detailGestureDirection = ''
    this.detailBackGesture = false
    this.detailEdgeBackCandidate = false
    this.detailOffsetCommitted = 0
  },

  previewImage() {
    const images = this.data.images
    if (!images.length) return
    wx.previewImage({ current: this.data.currentImageUrl || images[0], urls: images.slice() })
  },

  backToAlbum() {
    // 返回前把位移与过渡状态复位，父页恢复时不会看到残留的滑动位置
    this.detailTouchStart = null
    this.detailGestureDirection = ''
    this.detailBackGesture = false
    const pages = getCurrentPages()
    if (pages.length > 1) wx.navigateBack()
    else wx.reLaunch({ url: '/pages/photo/photo' })
  },
}, 'pages/photo-detail/photo-detail'))
