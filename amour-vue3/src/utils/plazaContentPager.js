/**
 * 恋爱广场「公开空间详情」里故事 / 照片 / 纪念日的轻量前端分页工具。
 *
 * 详情页接口一次返回整段列表，分类筛选在前端完成；因此分页只做「截取当前页」，
 * 不重复请求接口。列表不超过一页时 step 返回 0，调用方应隐藏分页控件。
 */
export const DEFAULT_PLAZA_DETAIL_PAGE_SIZE = 9

function toPositivePageSize(pageSize) {
  return Number.isFinite(pageSize) && pageSize > 0 ? Math.floor(pageSize) : DEFAULT_PLAZA_DETAIL_PAGE_SIZE
}

function clampPage(page, pageCount) {
  if (!Number.isFinite(page)) return 1
  return Math.min(Math.max(Math.floor(page), 1), pageCount)
}

/** 页数：列表为空时按 1 页处理（空列表由调用方展示空状态，不渲染分页）。 */
export function getPlazaContentPageCount(count, pageSize = DEFAULT_PLAZA_DETAIL_PAGE_SIZE) {
  const size = toPositivePageSize(pageSize)
  const total = Number.isFinite(count) && count > 0 ? Math.floor(count) : 0
  return Math.max(1, Math.ceil(total / size))
}

/**
 * 截取当前页列表，并保证页码有效。
 * 返回 { items, page, pageCount, pageSize, total, start, end, hasPrev, hasNext }。
 */
export function slicePlazaContentPage(items, page, pageSize = DEFAULT_PLAZA_DETAIL_PAGE_SIZE) {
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

/**
 * 翻页 / 筛选后的页码修正。
 * 返回 0 表示无需更新（页码未变），调用方可借此避免无意义的 setData / render。
 */
export function stepPlazaContentPage(page, step, pageCount) {
  if (!Number.isFinite(step) || step === 0) return 0
  const maxPage = Number.isFinite(pageCount) && pageCount > 0 ? Math.floor(pageCount) : 1
  const next = clampPage((Number.isFinite(page) ? page : 1) + step, maxPage)
  return next === clampPage(page, maxPage) ? 0 : next
}
