/**
 * 横向滑动切换分类的手势判定（纯函数，便于测试）。
 *
 * 目标：在公开故事列表上左右拖动时列表实时跟手位移，松手后按「位移 + 速度」
 * 吸附到上一个 / 下一个分类，位移与速度都不够时回弹到原分类，同时：
 * - 不干扰系统「从屏幕左边缘向右滑返回上一页」的手势；
 * - 不和纵向滚动冲突：手指主要是上下移动时不进入横向切换；
 * - 到达第一个 / 最后一个分类后不再继续切换（不循环）；
 * - 一次触摸只切换一次，touchcancel / 多指等异常路径不产生切换。
 *
 * 判定规则（按优先级）：
 * 1. 起点落在左边缘保留区（默认 0 ~ edgeGuardWidth）内的触摸一律让给系统返回手势，
 *    本模块不会把它识别成「切到上一个分类」；
 * 2. 起点不在保留区但松手时滑进保留区，同样放弃识别（可能是用户斜着滑向边缘）；
 * 3. 纵向位移明显大于横向位移时交给纵向滚动，不切换；
 * 4. 松手时横向位移足够大（minDistance 与屏幕宽度的 distanceRatio 取较大值），
 *    或者速度够快（flickVelocity）且位移同向，才切换；
 * 5. 切换方向：右滑（dx > 0）= 上一个分类，左滑（dx < 0）= 下一个分类。
 */

export type SwipeDirection = 'prev' | 'next'

export interface SwipeThresholds {
  /** 松手时触发切换所需的最小横向位移（px）：屏幕较窄时用它兜底。 */
  minDistance: number
  /** 松手时触发切换所需的最小横向位移占列表视口宽度的比例。 */
  distanceRatio: number
  /** 甩动速度阈值（px/ms）：快速轻扫即使位移不够也能切换。 */
  flickVelocity: number
  /** 识别为甩动所需的最小位移（px）：避免手指轻抖就切换。 */
  flickMinDistance: number
  /** 横向位移必须超过纵向位移的倍数，避免把上下滚动当成切换。 */
  dominantRatio: number
  /** 左边缘保留宽度（px）：起点落在这里时不识别切换，交给系统返回手势。 */
  edgeGuardWidth: number
}

export const DEFAULT_SWIPE_THRESHOLDS: SwipeThresholds = {
  minDistance: 48,
  distanceRatio: 0.18,
  flickVelocity: 0.4,
  flickMinDistance: 16,
  dominantRatio: 1.5,
  edgeGuardWidth: 36,
}

export interface SwipePoint {
  x: number
  y: number
}

/** 一次触摸采样：x 为横向位置（px），t 为时间戳（ms）。 */
export interface SwipeSample {
  x: number
  t: number
}

/** 起点是否落在系统返回手势保留的左边缘区域。 */
export function isInEdgeGuardZone(x: number, thresholds: SwipeThresholds = DEFAULT_SWIPE_THRESHOLDS): boolean {
  return x < thresholds.edgeGuardWidth
}

/**
 * 按最近一小段时间的采样估算松手瞬间的横向速度（px/ms，向右为正）。
 *
 * 只取速度窗口内的采样，避免整段拖动取平均：用户拖到一半停住再松手时，
 * 平均速度仍然很大，但那不是「甩动」，不应该触发切换。
 */
export function computeSwipeVelocity(samples: readonly SwipeSample[], windowMs = 100): number {
  if (!samples || samples.length < 2) return 0
  const last = samples[samples.length - 1]
  let first = samples[0]
  for (let index = samples.length - 1; index >= 0; index -= 1) {
    const sample = samples[index]
    if (last.t - sample.t > windowMs) break
    first = sample
  }
  const elapsed = last.t - first.t
  if (elapsed <= 0) return 0
  return (last.x - first.x) / elapsed
}

export interface SwipeReleaseInput {
  /** 手势起点（手指按下时的屏幕坐标）。 */
  start: SwipePoint
  /** 手势终点（松手时的屏幕坐标）。 */
  end: SwipePoint
  /** 松手瞬间的横向速度（px/ms），向右为正；由 computeSwipeVelocity 得出。 */
  velocity: number
  /** 列表视口宽度（px），用于把「位移阈值」换算成屏幕比例。 */
  viewportWidth: number
  /** 当前分类是否还有上一个 / 下一个；到边界时不再切换。 */
  canPrev: boolean
  canNext: boolean
  thresholds?: SwipeThresholds
}

/**
 * 根据位移与速度判断松手后吸附到哪个方向；返回 null 表示回弹。
 *
 * 位移达标（拖得够远）或速度达标（快速轻扫）任一条满足即可切换，
 * 两者都不满足就回弹，避免轻轻一碰就翻页。
 */
export function resolveSwipeRelease(input: SwipeReleaseInput): SwipeDirection | null {
  const thresholds = input.thresholds || DEFAULT_SWIPE_THRESHOLDS
  const dx = input.end.x - input.start.x
  const dy = input.end.y - input.start.y

  // 左边缘留给系统返回手势：起点或终点落在保留区都不切换。
  if (isInEdgeGuardZone(input.start.x, thresholds) || isInEdgeGuardZone(input.end.x, thresholds)) return null
  // 纵向主导：交回 scroll-view 滚动，本页不切换。
  if (Math.abs(dx) < Math.abs(dy) * thresholds.dominantRatio) return null

  const width = Number.isFinite(input.viewportWidth) && input.viewportWidth > 0 ? input.viewportWidth : 0
  const distanceThreshold = Math.max(thresholds.minDistance, width * thresholds.distanceRatio)
  const draggedFarEnough = Math.abs(dx) >= distanceThreshold
  // 甩动必须与位移同向，且已经离开起点一小段距离，避免原地抖动误判。
  const flicked = Math.abs(input.velocity) >= thresholds.flickVelocity
    && Math.abs(dx) >= thresholds.flickMinDistance
    && input.velocity * dx > 0
  if (!draggedFarEnough && !flicked) return null

  if (dx > 0) return input.canPrev ? 'prev' : null
  return input.canNext ? 'next' : null
}

/**
 * 按方向在分类列表中移动一位，到边界时不循环。
 *
 * 返回的目标 key 不存在（列表为空 / 当前 key 不在列表里）时返回空字符串，调用方据此忽略。
 */
export function stepCategoryKey(
  keys: readonly string[],
  activeKey: string,
  direction: SwipeDirection,
): string {
  if (!keys.length) return ''
  const index = keys.indexOf(activeKey)
  if (index < 0) return ''
  const nextIndex = direction === 'prev' ? index - 1 : index + 1
  if (nextIndex < 0 || nextIndex >= keys.length) return ''
  return keys[nextIndex]
}
