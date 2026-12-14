import test from 'node:test'
import assert from 'node:assert/strict'

import {
  DEFAULT_PLAZA_DETAIL_PAGE_SIZE,
  getPlazaContentPageCount,
  slicePlazaContentPage,
  stepPlazaContentPage,
} from './plazaContentPager.js'

const items = Array.from({ length: 20 }, (_, index) => `item-${index + 1}`)

test('默认每页数量与前端广场分页规范一致（9 条）', () => {
  assert.equal(DEFAULT_PLAZA_DETAIL_PAGE_SIZE, 9)
})

test('列表数据少于一页时只有一页、不产生分页操作', () => {
  assert.equal(getPlazaContentPageCount(0), 1)
  assert.equal(getPlazaContentPageCount(1), 1)
  assert.equal(getPlazaContentPageCount(DEFAULT_PLAZA_DETAIL_PAGE_SIZE), 1)

  const result = slicePlazaContentPage(items.slice(0, 4), 1)
  assert.deepEqual(result.items, items.slice(0, 4))
  assert.equal(result.pageCount, 1)
  assert.equal(result.hasPrev, false)
  assert.equal(result.hasNext, false)
  assert.equal(stepPlazaContentPage(1, 1, result.pageCount), 0)
})

test('列表很多时按页截取，切换页码后内容正确更新', () => {
  const size = DEFAULT_PLAZA_DETAIL_PAGE_SIZE
  assert.equal(getPlazaContentPageCount(items.length), 3)

  const first = slicePlazaContentPage(items, 1, size)
  assert.deepEqual(first.items, items.slice(0, size))
  assert.equal(first.start, 0)
  assert.equal(first.end, size)
  assert.equal(first.hasPrev, false)
  assert.equal(first.hasNext, true)

  const second = slicePlazaContentPage(items, 2, size)
  assert.deepEqual(second.items, items.slice(size, size * 2))
  assert.equal(second.start, size)
  assert.equal(second.end, size * 2)

  const third = slicePlazaContentPage(items, 3, size)
  assert.deepEqual(third.items, items.slice(size * 2))
  assert.equal(third.end, items.length)
  assert.equal(third.hasNext, false)

  // 越界页码收敛到末页，不会渲染空白页
  const clamped = slicePlazaContentPage(items, 99, size)
  assert.equal(clamped.page, 3)
  assert.deepEqual(clamped.items, third.items)
})

test('自定义每页数量、非法页码与非数组输入安全处理', () => {
  assert.deepEqual(slicePlazaContentPage(items, 1, 5).items, items.slice(0, 5))
  assert.deepEqual(slicePlazaContentPage(items, -3).items, items.slice(0, DEFAULT_PLAZA_DETAIL_PAGE_SIZE))
  assert.deepEqual(slicePlazaContentPage(null, 1).items, [])
  assert.equal(getPlazaContentPageCount(10, 0), 2, '非法每页数量回退到默认值')
})

test('翻页只在页码变化时返回新页码，接收筛选后的页数并夹取边界', () => {
  assert.equal(stepPlazaContentPage(1, 1, 3), 2)
  assert.equal(stepPlazaContentPage(2, -1, 3), 1)
  assert.equal(stepPlazaContentPage(3, 1, 3), 0, '已在末页且继续向后，不产生更新')
  assert.equal(stepPlazaContentPage(1, -1, 3), 0, '已在首页且继续向前，不产生更新')
  assert.equal(stepPlazaContentPage(3, 1, 1), 0, '筛选后只剩一页，翻页不动')

  // 分类筛选后列表变短（剩 10 条 = 2 页），页码夹取到末页而非越界
  const shortList = items.slice(0, 10)
  const reduced = slicePlazaContentPage(shortList, 3)
  assert.equal(reduced.page, 2)
  assert.equal(stepPlazaContentPage(reduced.page, 1, reduced.pageCount), 0)
})
