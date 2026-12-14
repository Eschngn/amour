/**
 * 恋爱广场公开空间详情页（小程序端）故事 / 照片 / 纪念日的前端分页工具。
 *
 * 详情页接口一次返回整段列表，分类筛选在页面内完成；这里只做「截取当前页」，
 * 不重复请求，避免大量内容导致长列表卡顿。列表不超过一页时 pageCount 为 1，
 * 页面据此隐藏分页条，不增加多余操作。
 */

/** 每页数量：与小程序端广场列表分页规范（api/plaza.ts 的 PLAZA_PAGE_SIZE = 8）保持一致。 */
export const PLAZA_DETAIL_PAGE_SIZE = 8

function toPositivePageSize(pageSize: number): number {
  return Number.isFinite(pageSize) && pageSize > 0 ? Math.floor(pageSize) : PLAZA_DETAIL_PAGE_SIZE
}

function clampPage(page: number, pageCount: number): number {
  if (!Number.isFinite(page)) return 1
  return Math.min(Math.max(Math.floor(page), 1), pageCount)
}

/** 页数：列表为空时按 1 页处理（空列表由页面展示空状态，不渲染分页）。 */
export function getPlazaContentPageCount(count: number, pageSize: number = PLAZA_DETAIL_PAGE_SIZE): number {
  const size = toPositivePageSize(pageSize)
  const total = Number.isFinite(count) && count > 0 ? Math.floor(count) : 0
  return Math.max(1, Math.ceil(total / size))
}

export interface PlazaContentPageResult<T> {
  items: T[]
  page: number
  pageCount: number
  pageSize: number
  total: number
  start: number
  end: number
  hasPrev: boolean
  hasNext: boolean
}

/** 截取当前页列表，并把越界页码收敛到末页。 */
export function slicePlazaContentPage<T>(
  items: T[] | null | undefined,
  page: number,
  pageSize: number = PLAZA_DETAIL_PAGE_SIZE,
): PlazaContentPageResult<T> {
  const list = Array.isArray(items) ? items : []
  const size = toPositivePageSize(pageSize)
  const pageCount = getPlazaContentPageCount(list.length, size)
  const current = clampPage(page, pageCount)
  const start = (current - 1) * size
  return {
    items: list.slice(start, start + size),
    page: current,
    pageCount,
    pageSize: size,
    total: list.length,
    start,
    end: Math.min(start + size, list.length),
    hasPrev: current > 1,
    hasNext: current < pageCount,
  }
}

/** 翻页 / 分类筛选后的页码修正；返回 0 表示无需更新，避免无意义的 setData。 */
export function stepPlazaContentPage(page: number, step: number, pageCount: number): number {
  if (!Number.isFinite(step) || step === 0) return 0
  const maxPage = Number.isFinite(pageCount) && pageCount > 0 ? Math.floor(pageCount) : 1
  const next = clampPage((Number.isFinite(page) ? page : 1) + step, maxPage)
  return next === clampPage(page, maxPage) ? 0 : next
}
