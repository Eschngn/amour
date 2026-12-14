/**
 * 吸顶区块下的滚动定位。
 *
 * 公开空间详情页里，分类滚出视口后会并入返回栏（窄屏下还挂在栏下方），
 * 固定在站点顶栏下方。点选章节后要把列表开头滚到整个吸顶组合下方，
 * 滚动位置必须减掉组合相对视口的固定偏移与它自身的高度，
 * 否则列表首项会被吸顶栏或分类面板挡住。
 *
 * 这里只做纯计算，真实高度由调用方测量后传入：便于单元测试，
 * 也避免把 DOM 读取散落在页面逻辑里。
 */

/** 列表首项与吸顶头之间保留的呼吸间距（px）。 */
export const STICKY_SCROLL_GAP = 12

/** 把任意输入折算成非负有限数字；NaN / 负数 / 非数字一律按 0 处理。 */
function toPx(value) {
  const num = Number(value)
  if (!Number.isFinite(num) || num < 0) return 0
  return num
}

/**
 * 计算让目标元素停在吸顶头下方的页面滚动位置。
 *
 * @param {object} options
 * @param {number} options.targetTop 目标元素在文档中的绝对顶部位置（px）
 * @param {number} options.stickyOffset 吸顶头相对视口顶部的固定偏移（px），
 *   即它 sticky 后的 `top` 值，已经包含站点顶栏与返回栏的高度
 * @param {number} options.stickyHeight 吸顶头自身高度（px）
 * @param {number} [options.gap] 列表首项与吸顶头之间的额外间距（px）
 * @param {number} [options.maxScroll] 页面最大可滚动距离，用于夹取到底部
 * @returns {number} 非负的滚动位置
 */
export function resolveStickyScrollTop({
  targetTop,
  stickyOffset,
  stickyHeight,
  gap = STICKY_SCROLL_GAP,
  maxScroll = Number.POSITIVE_INFINITY,
} = {}) {
  const offset = toPx(stickyOffset) + toPx(stickyHeight) + toPx(gap)
  const desired = toPx(targetTop) - offset
  const limit = Number.isFinite(maxScroll) ? toPx(maxScroll) : Number.POSITIVE_INFINITY
  return Math.min(Math.max(0, desired), limit)
}

/**
 * 读取 CSS 变量的像素值（例如 `--site-header-height`），失败时回退默认值。
 * 只接受可解析出数字的写法，`calc()` 之类的表达式交给调用方处理。
 */
export function readCssPx(style, name, fallback = 0) {
  if (!style || typeof style.getPropertyValue !== 'function' || !name) return fallback
  const value = Number.parseFloat(style.getPropertyValue(name))
  return Number.isFinite(value) ? value : fallback
}

/**
 * 读取吸顶头的固定偏移。
 *
 * 优先用浏览器算好的 `top`：它会把 `calc(var(--site-header-height) + …)` 展开成像素，
 * 站点顶栏在移动端变高时也能自动跟上。
 * 拿不到（例如 `top: auto`）时按「站点顶栏 + 详情返回栏 + 额外间距」的变量兜底，
 * 避免回退成 0 导致列表首项被顶栏盖住。
 */
export function resolveStickyOffset(computedStyle, rootStyle, extra = 0) {
  const used = computedStyle ? Number.parseFloat(computedStyle.top) : Number.NaN
  if (Number.isFinite(used) && used >= 0) return used
  const header = readCssPx(rootStyle, '--site-header-height', 64)
  const returnBar = readCssPx(rootStyle, '--detail-return-bar-height', 56)
  return toPx(header) + toPx(returnBar) + toPx(extra)
}

/** 是否要求减少动效（无 matchMedia 的环境按不减少处理）。 */
export function prefersReducedMotion(win) {
  if (!win || typeof win.matchMedia !== 'function') return false
  const query = win.matchMedia('(prefers-reduced-motion: reduce)')
  return Boolean(query && query.matches)
}
