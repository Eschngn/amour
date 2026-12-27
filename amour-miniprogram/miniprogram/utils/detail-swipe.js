/**
 * 管理控制台同页详情子视图的右滑返回手势工具。
 *
 * 仅提供纯计算与轻量窗口宽度读取：
 * - 详情层跟随手指水平位移（调用方把 offset 写入 translateX）；
 * - 松手时按滑动距离或速度阈值决定完成返回还是回弹复位。
 */

/** 详情层退出 / 回弹过渡时长（需与 WXSS 中 transition 保持一致）。 */
const DETAIL_SWIPE_DURATION = 240
/** 判断水平 / 垂直方向的最小位移（px）。 */
const DETAIL_SWIPE_LOCK_SLOP = 8
/** 距离阈值下限（px）；实际阈值取 max(此值, 屏宽 * 比例)。 */
const DETAIL_SWIPE_MIN_DISTANCE = 64
/** 距离阈值占屏宽比例。 */
const DETAIL_SWIPE_DISTANCE_RATIO = 0.25
/** 速度触发完成返回时的最小有效位移（px），避免轻触抖动误触发。 */
const DETAIL_SWIPE_MIN_VELOCITY_DISTANCE = 24
/** 速度阈值（px/ms）。 */
const DETAIL_SWIPE_VELOCITY_THRESHOLD = 0.5
const FALLBACK_WINDOW_WIDTH = 375
/** 读取不到系统信息时的导航栏兜底高度（px）：常见 iOS 状态栏 + 导航栏。 */
const FALLBACK_NAV_BAR_HEIGHT = 64

/** 读取窗口宽度；环境缺少 wx 信息时回退到常见宽度。 */
function getWindowWidth() {
  try {
    if (typeof wx !== 'undefined' && wx) {
      if (typeof wx.getWindowInfo === 'function') {
        const info = wx.getWindowInfo()
        const width = Number(info && info.windowWidth)
        if (Number.isFinite(width) && width > 0) return width
      }
      if (typeof wx.getSystemInfoSync === 'function') {
        const info = wx.getSystemInfoSync()
        const width = Number(info && info.windowWidth)
        if (Number.isFinite(width) && width > 0) return width
      }
    }
  } catch (error) {
    // 读取失败时使用兜底宽度，避免影响手势判定。
  }
  return FALLBACK_WINDOW_WIDTH
}

/** 读取触摸点坐标：changed 为 true 时取 changedTouches（松手），否则取 touches。 */
function readSwipeTouch(event, changed) {
  const list = changed
    ? ((event && event.changedTouches) || [])
    : ((event && event.touches) || [])
  const touch = list && list[0]
  if (!touch) return null
  const x = Number(touch.clientX !== undefined ? touch.clientX : touch.pageX)
  const y = Number(touch.clientY !== undefined ? touch.clientY : touch.pageY)
  if (!Number.isFinite(x) || !Number.isFinite(y)) return null
  return { x, y }
}

/** 事件是否自带可用的时间戳。 */
function hasSwipeEventTime(event) {
  return !!(event && typeof event.timeStamp === 'number' && Number.isFinite(event.timeStamp))
}

/** 读取事件时间（优先 timeStamp，缺失时回退 Date.now）。 */
function readSwipeEventTime(event) {
  if (hasSwipeEventTime(event)) return event.timeStamp
  return Date.now()
}

/** 读取自定义 navigation-bar 的总高度（px），与 navigation-bar 组件的高度口径保持一致。 */
function getNavigationBarHeight() {
  try {
    if (typeof wx !== 'undefined' && wx) {
      let info = null
      if (typeof wx.getWindowInfo === 'function') {
        info = wx.getWindowInfo()
      } else if (typeof wx.getSystemInfoSync === 'function') {
        info = wx.getSystemInfoSync()
      }
      if (info && typeof info === 'object') {
        let platform = info.platform || ''
        if (!platform && typeof wx.getDeviceInfo === 'function') {
          const device = wx.getDeviceInfo()
          platform = (device && device.platform) || ''
        }
        const baseHeight = platform === 'android' ? 48 : 44
        const safeAreaTop = info.safeArea && Number.isFinite(Number(info.safeArea.top))
          ? Number(info.safeArea.top)
          : Number(info.statusBarHeight)
        const safeTop = Number.isFinite(safeAreaTop) && safeAreaTop >= 0 ? safeAreaTop : 0
        return baseHeight + safeTop
      }
    }
  } catch (error) {
    // 读取失败时使用兜底高度，避免详情容器盖住导航栏。
  }
  return FALLBACK_NAV_BAR_HEIGHT
}

/**
 * page-container 的 custom-style：只覆盖导航栏以下的区域，背景透明，
 * 右侧滑入 / 滑出时露出下方列表页面。
 */
function getDetailContainerStyle() {
  const top = getNavigationBarHeight()
  return `top: ${top}px; height: calc(100% - ${top}px); width: 100%; background: transparent;`
}

/** iOS 的原生侧滑需要上一页在真实页面栈里，才能随手指移动并取消返回。 */
function openNativeDetail(page, route, query, events) {
  const device = typeof wx.getDeviceInfo === 'function'
    ? wx.getDeviceInfo()
    : wx.getSystemInfoSync?.()
  if (device?.platform !== 'ios') return false
  if (page._openingNativeDetail) return true

  page._openingNativeDetail = true
  wx.navigateTo({
    url: `/${route}?${query}`,
    events,
    fail: () => wx.showToast({ title: '无法打开详情，请重试', icon: 'none' }),
    complete: () => { page._openingNativeDetail = false },
  })
  return true
}

/** 直接进入详情且没有列表页在栈中时，回到对应的列表入口。 */
function closeNativeDetail(page, listUrl) {
  if (page._closingNativeDetail) return
  page._closingNativeDetail = true
  wx.navigateBack({
    delta: 1,
    fail: () => wx.redirectTo({
      url: listUrl,
      fail: () => { page._closingNativeDetail = false },
    }),
  })
}

/** 完成返回的距离阈值：屏宽的 25%，且不小于 64px。 */
function getSwipeDistanceThreshold(width) {
  const safeWidth = Number.isFinite(Number(width)) && Number(width) > 0
    ? Number(width)
    : FALLBACK_WINDOW_WIDTH
  return Math.max(DETAIL_SWIPE_MIN_DISTANCE, safeWidth * DETAIL_SWIPE_DISTANCE_RATIO)
}

/** 松手时是否完成返回：滑动距离达到阈值，或位移足够且速度达到阈值。 */
function shouldCompleteSwipe(distance, velocity, width) {
  const dx = Number.isFinite(Number(distance)) ? Number(distance) : 0
  if (dx <= 0) return false
  if (dx >= getSwipeDistanceThreshold(width)) return true
  const speed = Number.isFinite(Number(velocity)) ? Number(velocity) : 0
  return dx >= DETAIL_SWIPE_MIN_VELOCITY_DISTANCE && speed >= DETAIL_SWIPE_VELOCITY_THRESHOLD
}

module.exports = {
  DETAIL_SWIPE_DURATION,
  DETAIL_SWIPE_LOCK_SLOP,
  DETAIL_SWIPE_VELOCITY_THRESHOLD,
  getWindowWidth,
  getNavigationBarHeight,
  getDetailContainerStyle,
  openNativeDetail,
  closeNativeDetail,
  readSwipeTouch,
  hasSwipeEventTime,
  readSwipeEventTime,
  getSwipeDistanceThreshold,
  shouldCompleteSwipe,
}
