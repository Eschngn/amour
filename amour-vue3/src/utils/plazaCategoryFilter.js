/**
 * 恋爱广场公开详情页的分类筛选工具（纯函数，无副作用）。
 *
 * 约定：
 * - 故事项的分类字段为 `chapterId` / `chapterName`，照片项为 `photoCategoryId` / `categoryName`；
 * - 「全部」统一用 {@link CATEGORY_ALL_ID} 表示，缺少分类字段的记录归入
 *   {@link CATEGORY_UNASSIGNED_ID}，不会因为字段缺失而被隐藏；
 * - 只有「既有分类 id 又有分类名」的记录才算独立分类：后端在章节/相册分类被删除后
 *   会保留 id 但把名字下发为空串（`GalleryServiceImpl` 用 `StrUtil.nullToEmpty` 兜底），
 *   这类记录在界面上没有分类标签，必须与真正未分类的记录归为同一组，否则筛选条上会
 *   出现两个同名「未分类」chip，点击后结果不同却无法区分。该语义与小程序
 *   `amour-miniprogram/miniprogram/utils/plaza-adapter.ts` 的 `resolveCategoryKey` 一致；
 * - 所有函数只读入参：不修改调用方传入的数组与对象，返回新数组或新对象。
 */

/** 「全部」筛选项的 ID。 */
export const CATEGORY_ALL_ID = 'all'
/** 缺少分类字段的记录在筛选条中的分组 ID。 */
export const CATEGORY_UNASSIGNED_ID = 'unassigned'
/** 分类名缺失时的兜底文案。 */
export const CATEGORY_UNASSIGNED_NAME = '未分类'
/** 相册分类缺失时的兜底文案，与相册页保持一致。 */
export const PHOTO_CATEGORY_FALLBACK_NAME = '共同回忆'

/**
 * 已知的分类「id 字段 → 名称字段」对应关系。
 *
 * 调用方只传 id 字段时（例如页面里的 `filterByCategory(stories, 'chapterId', ...)`）
 * 也能判断「id 在、名字被清空」这种情况，不必逐个补参数。
 */
const CATEGORY_NAME_FIELDS = {
  chapterId: 'chapterName',
  photoCategoryId: 'categoryName',
}

/** 把入参收敛成数组：非数组（含 null/undefined）一律视作空列表。 */
function toList(items) {
  return Array.isArray(items) ? items : []
}

/**
 * 标准化分类 ID。
 *
 * 后端可能返回数字或字符串 ID；空串、纯空白、`null`、`undefined` 以及序列化后
 * 的 `'null'` / `'undefined'` 字符串都认为「没有分类」，返回 null。
 */
export function normalizeCategoryId(value) {
  if (value === null || value === undefined) return null
  const text = String(value).trim()
  if (!text || text === 'null' || text === 'undefined') return null
  return text
}

/**
 * 读取记录的分类名。
 *
 * @param {object} item 记录
 * @param {string} nameField 分类名字段
 * @param {string} fallbackName 缺失时的兜底文案；传空串表示允许返回空串
 */
export function resolveCategoryName(item, nameField, fallbackName = CATEGORY_UNASSIGNED_NAME) {
  const raw = item?.[nameField]
  const name = typeof raw === 'string' ? raw.trim() : ''
  return name || fallbackName
}

/**
 * 推导记录的分类名取值器。
 *
 * 显式传入 `nameField` 时以它为准；否则按 {@link CATEGORY_NAME_FIELDS} 由 id 字段推导。
 * 推导不到时返回 `undefined`，表示「无法判断名字是否为空」，此时退化为只看 id。
 */
function resolveNameField(idField, nameField) {
  if (nameField) return nameField
  return CATEGORY_NAME_FIELDS[idField]
}

/**
 * 计算记录的分类归属 key。
 *
 * 只有「id 规范化后非空 **且** 分类名 trim 后非空」才算独立分类，返回 id；
 * 其余情况（无 id、名字为空、名字字段无法判断但 id 为空）一律返回
 * {@link CATEGORY_UNASSIGNED_ID}。与小程序 `resolveCategoryKey` 语义一致。
 *
 * @param {object} item 记录
 * @param {string} idField 分类 ID 字段
 * @param {string} [nameField] 分类名字段；省略时按 id 字段自动推导
 */
export function resolveCategoryKey(item, idField, nameField) {
  const id = normalizeCategoryId(item?.[idField])
  if (id === null) return CATEGORY_UNASSIGNED_ID
  const field = resolveNameField(idField, nameField)
  // 推导不到名字字段时无法区分「名字被清空」，保持旧的按 id 归组行为。
  if (!field) return id
  return resolveCategoryName(item, field, '') ? id : CATEGORY_UNASSIGNED_ID
}

/**
 * 判断单条记录是否属于当前选中的分类。
 *
 * 与 {@link buildCategoryOptions} 共用 {@link resolveCategoryKey}，保证「记录只属于一个 chip」：
 * - 选中 {@link CATEGORY_UNASSIGNED_ID} 时命中「无 id」与「id 有但名字为空」两种记录；
 * - 选中具体 id 时要求 id 相等**且**该记录的分类名非空 —— 名字被清空的记录已经计入
 *   「未分类」chip，若这里再按 id 命中，chip 计数之和会超过总数，点开具体分类还会看到
 *   标着「未分类」的卡片。名字字段无法推导时退化为只看 id（与旧行为一致）。
 *
 * @param {object} item 记录
 * @param {string} idField 分类 ID 字段
 * @param {string} selectedId 选中的分类 ID；`'all'` 表示全部
 * @param {string} [nameField] 分类名字段；省略时按 id 字段自动推导
 */
export function matchesCategory(item, idField, selectedId = CATEGORY_ALL_ID, nameField) {
  const selected = String(selectedId ?? CATEGORY_ALL_ID)
  if (selected === CATEGORY_ALL_ID) return true
  return resolveCategoryKey(item, idField, nameField) === selected
}

/**
 * 按分类筛选记录，返回新数组（不修改入参）。
 *
 * 空数组、非数组入参都返回空数组；`'all'` 返回原数据的浅拷贝。
 *
 * @param {Array} items 记录列表
 * @param {string} idField 分类 ID 字段
 * @param {string} selectedId 选中的分类 ID；`'all'` 表示全部
 * @param {string} [nameField] 分类名字段；省略时按 id 字段自动推导
 */
export function filterByCategory(items, idField, selectedId = CATEGORY_ALL_ID, nameField) {
  const list = toList(items)
  const selected = String(selectedId ?? CATEGORY_ALL_ID)
  if (selected === CATEGORY_ALL_ID) return list.slice()
  return list.filter(item => matchesCategory(item, idField, selected, nameField))
}

/**
 * 生成筛选条选项。
 *
 * 第一项固定是「全部」，其后按后端返回顺序去重（同 ID 只出现一次）并累计计数；
 * 「未分类」分组排在最后，且**只在至少存在一个真实分类时才追加** —— 整个空间都没有
 * 真实分类时「全部」与「未分类」是同一批记录，多一个 chip 只会制造噪音。
 * 名称取该分组中第一个非空分类名；名字字段无法推导（调用方传了未知 id 字段且没给
 * `nameField`）时用该分组 id 兜底，避免多个真实分类都显示成「未分类」而无法区分。
 *
 * @param {Array} items 记录列表
 * @param {string} idField 分类 ID 字段
 * @param {string} nameField 分类名字段
 * @param {{ allLabel?: string, unassignedName?: string }} [options]
 * @returns {Array<{ id: string, name: string, count: number }>}
 */
export function buildCategoryOptions(items, idField, nameField, options = {}) {
  const { allLabel = '全部', unassignedName = CATEGORY_UNASSIGNED_NAME } = options || {}
  const list = toList(items)
  const nameFieldResolved = resolveNameField(idField, nameField)
  const groups = new Map()
  let unassignedCount = 0

  for (const item of list) {
    const key = resolveCategoryKey(item, idField, nameField)
    if (key === CATEGORY_UNASSIGNED_ID) {
      unassignedCount += 1
      continue
    }
    const existing = groups.get(key)
    if (existing) {
      existing.count += 1
      continue
    }
    // key 已保证该记录的分类名非空；无法推导名字字段时（调用方传了未知 id 字段且没给 nameField）
    // 用 id 兜底成 chip 名，避免多个真实分类都显示成「未分类」而无法区分。
    const fallbackLabel = nameFieldResolved ? unassignedName : String(key)
    groups.set(key, { id: key, name: resolveCategoryName(item, nameFieldResolved, fallbackLabel), count: 1 })
  }

  const result = [{ id: CATEGORY_ALL_ID, name: allLabel, count: list.length }]
  for (const group of groups.values()) {
    result.push({ id: group.id, name: group.name, count: group.count })
  }
  // 与小程序 `options.length > 1` 对齐：没有真实分类时「未分类」与「全部」等价，不追加。
  if (unassignedCount > 0 && result.length > 1) {
    result.push({ id: CATEGORY_UNASSIGNED_ID, name: unassignedName, count: unassignedCount })
  }
  return result
}

/** 已选分类在最新数据中不存在时回退到「全部」，避免筛选条与列表状态不一致。 */
export function resolveActiveCategory(options, selectedId) {
  const selected = String(selectedId ?? CATEGORY_ALL_ID)
  if (selected === CATEGORY_ALL_ID) return CATEGORY_ALL_ID
  return toList(options).some(option => String(option?.id) === selected)
    ? selected
    : CATEGORY_ALL_ID
}

/**
 * 区块计数文案：未筛选时显示总数，筛选后显示「已筛选/总数」。
 *
 * @param {{ selectedId?: string, filteredCount?: number, totalCount?: number, unit?: string }} params
 */
export function formatCategoryCountLabel({
  selectedId = CATEGORY_ALL_ID,
  filteredCount = 0,
  totalCount = 0,
  unit = '',
} = {}) {
  const totalValue = Number(totalCount)
  const total = Number.isFinite(totalValue) ? totalValue : 0
  const suffix = unit ? ` ${unit}` : ''
  if (String(selectedId ?? CATEGORY_ALL_ID) === CATEGORY_ALL_ID) {
    return `${total}${suffix}`
  }
  const filteredValue = Number(filteredCount)
  const filtered = Number.isFinite(filteredValue) ? filteredValue : 0
  return `已筛选 ${filtered}/${total}${suffix}`
}
