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
  readSwipeTouch,
  hasSwipeEventTime,
  readSwipeEventTime,
  getSwipeDistanceThreshold,
  shouldCompleteSwipe,
}
