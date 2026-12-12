/**
 * 后台记录列表「双击整行打开详情」的守卫。
 *
 * 设计目标：
 * - 只做「双击」这一件事，**完全不改动**单击行、行内按钮、勾选框、开关、输入框、
 *   图片预览、链接的任何既有行为（不 preventDefault、不 stopPropagation）；
 * - 双击落在任何交互元素上时直接忽略，绝不打开详情，避免「点两下按钮顺手打开详情」；
 * - 选择器基于 Element Plus 真实 DOM 结构（el-checkbox/el-switch/el-input 等外层容器），
 *   因此点在组件内部的 span/i 上同样能被 `closest` 命中；
 * - 行内若还有历史遗留的可点击元素，可在元素上加 `data-no-row-dblclick` 显式退出双击详情。
 *
 * 为什么不用 `@dblclick.stop`：
 * 行内的业务按钮只监听了 click，双击按钮 = 两次 click。用 `.stop` 阻止冒泡并不会减少
 * 业务动作次数，反而会挡掉其他可能依赖冒泡的双击监听；统一用本守卫判断「是否落在交互
 * 元素上」语义更清晰，也便于用纯函数测试覆盖。
 */

/**
 * 双击时应当忽略详情打开的交互元素选择器。
 *
 * 说明：
 * - `button` / `a[href]` / `input` / `textarea` / `select` / `label` / `summary` 覆盖原生可交互节点；
 * - `[contenteditable]:not([contenteditable="false"])` 覆盖可编辑富文本；
 * - `[role=...]` 覆盖 Element Plus 之外的无障碍组件；
 * - `.el-*` 覆盖 Element Plus 的组合型控件，命中后必然能通过 closest 找到外层容器；
 * - `.admin-table-actions` / `.admin-table-action` 覆盖本管理台的「操作」列整格与列内按钮，
 *   双击操作列空白处也不会误打开详情；
 * - `[data-no-row-dblclick]` 是给页面的显式退出开关（例如可点击的配置图片）。
 */
export const ADMIN_RECORD_INTERACTIVE_SELECTOR = [
  'button',
  'a[href]',
  'area[href]',
  'input',
  'textarea',
  'select',
  'option',
  'label',
  'summary',
  '[contenteditable]:not([contenteditable="false"])',
  '[role="button"]',
  '[role="link"]',
  '[role="checkbox"]',
  '[role="radio"]',
  '[role="switch"]',
  '[role="tab"]',
  '[role="combobox"]',
  '[role="slider"]',
  '[data-no-row-dblclick]',
  '.el-button',
  '.el-link',
  '.el-checkbox',
  '.el-radio',
  '.el-switch',
  '.el-input',
  '.el-input__wrapper',
  '.el-input-number',
  '.el-textarea',
  '.el-select',
  '.el-select__wrapper',
  '.el-date-editor',
  '.el-upload',
  '.el-pagination',
  '.el-image',
  '.admin-table-actions',
  '.admin-table-action',
  '.admin-table-action-group',
].join(', ')

/**
 * 把事件目标归一化成一个可 `closest` 的 Element。
 *
 * 浏览器鼠标事件的目标通常是 Element，但文本节点/自定义事件对象也可能出现。
 * 取舍：
 * 1. 是 Element（nodeType === 1）→ 直接使用；
 * 2. 是文本节点且有父元素 → 用父元素判断（双击按钮里的文字依然属于「点按钮」）；
 * 3. 说不清类型（null / 无 closest 的普通对象）→ 返回 null，由调用方按「非交互」处理，
 *    即继续打开详情。这样即使目标信息缺失，双击普通文字也仍能打开详情，不会静默失效。
 *
 * @param {unknown} target
 * @returns {Element|null}
 */
export function resolveRowEventTarget(target) {
  if (!target || typeof target !== 'object') return null
  if (target.nodeType === 1) return typeof target.closest === 'function' ? target : null
  const parent = target.parentElement || target.parentNode
  if (parent && parent.nodeType === 1 && typeof parent.closest === 'function') return parent
  return null
}

/**
 * 判断事件目标是否落在交互元素上（命中即忽略双击详情）。
 *
 * 非 Element/无法解析的目标一律返回 false（视为普通行内区域），与
 * `resolveRowEventTarget` 的取舍保持一致，并在 adminRowDoubleClick.test.mjs 中覆盖。
 *
 * @param {unknown} target
 * @returns {boolean}
 */
export function isInteractiveRowTarget(target) {
  const element = resolveRowEventTarget(target)
  if (!element) return false
  try {
    return Boolean(element.closest(ADMIN_RECORD_INTERACTIVE_SELECTOR))
  } catch {
    // 兜底：选择器异常时宁可不打开详情，也不要误触发跳转。
    return true
  }
}

/**
 * 行级 `@dblclick` 处理器。
 *
 * - 命中交互元素：返回 false，什么都不做（按钮的两次 click 已由浏览器正常派发）；
 * - 普通行内区域：调用 `openDetail()`，返回 true。
 *
 * 刻意不调用 `event.preventDefault()` / `event.stopPropagation()`：
 * 双击普通文字时浏览器仍会按默认行为选中文本，这不影响详情打开，也不需要干预。
 *
 * @param {Event & { target?: unknown }} event
 * @param {() => void} openDetail
 * @returns {boolean} 是否打开了详情
 */
export function handleRowDoubleClick(event, openDetail) {
  if (!event) return false
  if (isInteractiveRowTarget(event.target)) return false
  if (typeof openDetail === 'function') openDetail()
  return true
}
