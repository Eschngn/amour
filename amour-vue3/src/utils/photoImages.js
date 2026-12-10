/**
 * 相册笔记多图工具。
 *
 * 统一契约（与后端一致）：
 * - 一条相册记录（photo 笔记）携带有序字符串数组 `images`，`images[0]` 即封面；
 * - 单条笔记最多 9 张图片，后端仍会把 `images[0]` 派生到 `url` 供列表/广场使用；
 * - 旧单图数据没有 `images` 时一律回退为 `[url]`，前端不需要区分新旧结构；
 * - 这里只做纯数据运算，方便在 Node 测试中直接验证，组件只负责渲染与上传。
 */

import { moveItem } from './reorderList.js'

/** 单条相册笔记的图片上限。 */
export const MAX_PHOTO_IMAGES = 9

/**
 * 单张图片地址的长度上限（字符数）。
 *
 * 与后端 `PhotoImages.MAX_URL_LENGTH` 及小程序 `space-content-rules.js` 保持一致：
 * 读取路径保持宽容（历史超长地址照常展示），只在保存前校验并给出行内提示。
 */
export const MAX_PHOTO_IMAGE_URL_LENGTH = 500

const SAFE_IMAGE_SRC_PATTERN = /^(https?:\/\/|\/)[^\s]*$/i

function toText(value) {
  return String(value ?? '').trim()
}

/** 图片地址只允许 http(s) 或站内相对路径，避免 javascript: / data: 进入 img src。 */
export function isSafePhotoImage(value) {
  const text = toText(value)
  return text.length > 0 && SAFE_IMAGE_SRC_PATTERN.test(text)
}

function toLimit(max) {
  const size = Number(max)
  if (!Number.isFinite(size) || size <= 0) return MAX_PHOTO_IMAGES
  return Math.floor(size)
}

/**
 * 归一化图片列表：去空白、过滤非法地址、按首次出现去重、截断到上限。
 *
 * `fallbackUrl` 只在列表为空时使用，用于把旧单图数据补成 `[url]`。
 */
export function normalizePhotoImages(images, { fallbackUrl = '', max = MAX_PHOTO_IMAGES } = {}) {
  const list = Array.isArray(images) ? images : []
  const limit = toLimit(max)
  const result = []
  list.forEach((item) => {
    // 兼容后端可能返回 { url } / { src } 结构的历史数据。
    const raw = typeof item === 'string' ? item : (item?.url ?? item?.src)
    const src = toText(raw)
    if (!isSafePhotoImage(src)) return
    if (result.includes(src)) return
    if (result.length >= limit) return
    result.push(src)
  })

  if (result.length) return result
  const fallback = toText(fallbackUrl)
  return isSafePhotoImage(fallback) ? [fallback] : []
}

/**
 * 读取一条相册笔记的图片列表：优先 `images`，为空回退旧字段 `url`。
 *
 * @param {{ images?: unknown, url?: unknown } | null | undefined} photo
 */
export function resolvePhotoImages(photo, options = {}) {
  if (!photo) return []
  return normalizePhotoImages(photo.images, {
    fallbackUrl: photo.url,
    max: options.max ?? MAX_PHOTO_IMAGES,
  })
}

/** 列表与卡片封面统一取 `images[0]`，缺失时回退 `url`。 */
export function photoCoverImage(photo, options = {}) {
  return resolvePhotoImages(photo, options)[0] || ''
}

/** 还可添加的张数；已满或超限都返回 0。 */
export function remainingPhotoImageSlots(images, max = MAX_PHOTO_IMAGES) {
  return Math.max(0, toLimit(max) - normalizePhotoImages(images, { max }).length)
}

export function canAddPhotoImages(images, max = MAX_PHOTO_IMAGES) {
  return remainingPhotoImageSlots(images, max) > 0
}

/** 追加单张图片：非法地址、重复、已满时返回原列表（新数组）。 */
export function addPhotoImage(images, url, options = {}) {
  const limit = toLimit(options.max ?? MAX_PHOTO_IMAGES)
  const current = normalizePhotoImages(images, { max: limit })
  const src = toText(url)
  if (!isSafePhotoImage(src)) return current
  if (current.includes(src)) return current
  if (current.length >= limit) return current
  return [...current, src]
}

/**
 * 批量追加并逐项报告被拒绝的原因，供上传区逐条提示。
 *
 * @returns {{ images: string[], added: string[], rejected: Array<{ url: string, reason: 'invalid'|'duplicate'|'limit' }> }}
 */
export function addPhotoImages(images, urls, options = {}) {
  const limit = toLimit(options.max ?? MAX_PHOTO_IMAGES)
  let current = normalizePhotoImages(images, { max: limit })
  const added = []
  const rejected = []
  const list = Array.isArray(urls) ? urls : []

  list.forEach((item) => {
    const src = toText(item)
    if (!isSafePhotoImage(src)) {
      rejected.push({ url: src, reason: 'invalid' })
      return
    }
    if (current.includes(src)) {
      rejected.push({ url: src, reason: 'duplicate' })
      return
    }
    if (current.length >= limit) {
      rejected.push({ url: src, reason: 'limit' })
      return
    }
    current = [...current, src]
    added.push(src)
  })

  return { images: current, added, rejected }
}

/** 删除单张图片；下标越界时原样返回（新数组）。 */
export function removePhotoImage(images, index) {
  const current = normalizePhotoImages(images)
  const target = Number(index)
  if (!Number.isInteger(target)) return current
  if (target < 0 || target >= current.length) return current
  return current.filter((_, position) => position !== target)
}

/** 移动到任意位置；from/to 非法或相同则原样返回（复用列表排序的同一套语义）。 */
export function movePhotoImage(images, fromIndex, toIndex) {
  const current = normalizePhotoImages(images)
  if (!Number.isInteger(Number(fromIndex)) || !Number.isInteger(Number(toIndex))) return current
  return moveItem(current, Number(fromIndex), Number(toIndex))
}

export function movePhotoImageUp(images, index) {
  return movePhotoImage(images, index, Number(index) - 1)
}

export function movePhotoImageDown(images, index) {
  return movePhotoImage(images, index, Number(index) + 1)
}

/** 置顶即成为封面（images[0]）。 */
export function movePhotoImageToTop(images, index) {
  return movePhotoImage(images, index, 0)
}

/** 是否含有重复图片，便于保存前做一致性校验。 */
export function hasDuplicatePhotoImage(images) {
  const raw = (Array.isArray(images) ? images : [])
    .map(item => toText(typeof item === 'string' ? item : (item?.url ?? item?.src)))
    .filter(Boolean)
  return new Set(raw).size !== raw.length
}

/**
 * 保存前校验：至少一张、全部合法、不超过上限。
 *
 * 逐张校验时先判长度、再判格式与后端 / 小程序保持一致；
 * 长度与文案（「图片地址不能超过 500 个字符」）三端统一。
 * 该长度校验只在保存路径生效：归一化与读取路径不按长度过滤，
 * 避免历史超长地址被静默丢弃（与后端「读取宽容、保存严格」一致）。
 *
 * @returns {{ ok: boolean, images: string[], error: string }}
 */
export function validatePhotoImages(images, options = {}) {
  const required = options.required !== false
  const limit = toLimit(options.max ?? MAX_PHOTO_IMAGES)
  const raw = (Array.isArray(images) ? images : [])
    .map(item => toText(typeof item === 'string' ? item : (item?.url ?? item?.src)))
    .filter(Boolean)

  if (raw.some(item => item.length > MAX_PHOTO_IMAGE_URL_LENGTH)) {
    return {
      ok: false,
      images: [],
      error: `图片地址不能超过 ${MAX_PHOTO_IMAGE_URL_LENGTH} 个字符`,
    }
  }
  if (raw.some(item => !isSafePhotoImage(item))) {
    return { ok: false, images: [], error: '存在无法识别的图片地址，请重新上传' }
  }
  if (new Set(raw).size !== raw.length) {
    return { ok: false, images: [], error: '存在重复图片，请先删除重复项' }
  }
  if (raw.length > limit) {
    return { ok: false, images: [], error: `每条笔记最多 ${limit} 张图片，请先删除多余的图片` }
  }
  if (required && !raw.length) {
    return { ok: false, images: [], error: '请上传照片' }
  }
  return { ok: true, images: raw, error: '' }
}

/** 已选张数文案：`已选 3/9，还可添加 6 张`。 */
export function photoImagesCountLabel(images, max = MAX_PHOTO_IMAGES) {
  const limit = toLimit(max)
  const count = normalizePhotoImages(images, { max: limit }).length
  return `已选 ${count}/${limit}，还可添加 ${Math.max(0, limit - count)} 张`
}
