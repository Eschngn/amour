import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import {
  CATEGORY_ALL_ID,
  CATEGORY_UNASSIGNED_ID,
  CATEGORY_UNASSIGNED_NAME,
  buildCategoryOptions,
  filterByCategory,
  formatCategoryCountLabel,
  matchesCategory,
  normalizeCategoryId,
  resolveActiveCategory,
  resolveCategoryKey,
  resolveCategoryName,
} from './plazaCategoryFilter.js'

/**
 * 恋爱广场公开详情页的分类筛选工具测试。
 *
 * 覆盖：分类 ID/名称标准化、按分类筛选（纯函数、不修改入参）、
 * 筛选条选项的去重与计数、「全部/未分类」兜底、已选分类失效后的回退、
 * 以及「已筛选/总数」计数文案。
 *
 * 另覆盖「id 存在但分类名被清空」（后端章节/相册分类被删除）的归组语义：
 * 这类记录必须与真正未分类的记录同组，不能产生两个同名「未分类」chip，
 * 整空间没有真实分类时也不追加冗余的「未分类」chip。
 */

const read = path => readFileSync(new URL(path, import.meta.url), 'utf8')

const stories = [
  { storyId: 1, chapterId: 10, chapterName: '初见' },
  { storyId: 2, chapterId: 10, chapterName: '初见' },
  { storyId: 3, chapterId: 20, chapterName: '旅行' },
]

const photos = [
  { photoId: 1, photoCategoryId: 7, categoryName: '日常' },
  { photoId: 2, photoCategoryId: 7, categoryName: '日常' },
  { photoId: 3, photoCategoryId: 9, categoryName: '纪念日' },
]

test('分类 ID 归一化：空值与序列化空串都视为未分类', () => {
  assert.equal(normalizeCategoryId(10), '10')
  assert.equal(normalizeCategoryId('10'), '10')
  assert.equal(normalizeCategoryId('  10  '), '10')
  assert.equal(normalizeCategoryId(null), null)
  assert.equal(normalizeCategoryId(undefined), null)
  assert.equal(normalizeCategoryId(''), null)
  assert.equal(normalizeCategoryId('   '), null)
  assert.equal(normalizeCategoryId('null'), null)
  assert.equal(normalizeCategoryId('undefined'), null)
})

test('分类名缺失时使用「未分类」兜底且去除首尾空白', () => {
  assert.equal(resolveCategoryName({ chapterName: ' 初见 ' }, 'chapterName'), '初见')
  assert.equal(resolveCategoryName({ chapterName: '' }, 'chapterName'), CATEGORY_UNASSIGNED_NAME)
  assert.equal(resolveCategoryName({}, 'chapterName'), CATEGORY_UNASSIGNED_NAME)
  assert.equal(resolveCategoryName(null, 'chapterName'), CATEGORY_UNASSIGNED_NAME)
  assert.equal(resolveCategoryName({ categoryName: '   ' }, 'categoryName'), CATEGORY_UNASSIGNED_NAME)
  // 允许调用方关闭兜底（例如只需要判断是否有名字）。
  assert.equal(resolveCategoryName({}, 'chapterName', ''), '')
})

test('matchesCategory 支持全部、具体分类与未分类三种范围', () => {
  assert.equal(matchesCategory(stories[0], 'chapterId'), true)
  assert.equal(matchesCategory(stories[0], 'chapterId', CATEGORY_ALL_ID), true)
  assert.equal(matchesCategory(stories[0], 'chapterId', '10'), true)
  assert.equal(matchesCategory(stories[0], 'chapterId', 10), true)
  assert.equal(matchesCategory(stories[0], 'chapterId', '20'), false)
  // 缺分类的记录只在「未分类」范围内命中。
  assert.equal(matchesCategory({ storyId: 9 }, 'chapterId', CATEGORY_UNASSIGNED_ID), true)
  assert.equal(matchesCategory({ storyId: 9 }, 'chapterId', '10'), false)
  assert.equal(
    matchesCategory({ storyId: 9, chapterId: 10, chapterName: '初见' }, 'chapterId', CATEGORY_UNASSIGNED_ID),
    false,
  )
  // id 存在但名字为空（分类被删除）同样算未分类，且不会被具体分类命中。
  assert.equal(
    matchesCategory({ storyId: 10, chapterId: 10, chapterName: '' }, 'chapterId', CATEGORY_UNASSIGNED_ID),
    true,
  )
  assert.equal(matchesCategory({ storyId: 10, chapterId: 10, chapterName: '' }, 'chapterId', '10'), false)
})

test('filterByCategory 返回新数组，不修改入参', () => {
  const snapshot = JSON.parse(JSON.stringify(stories))
  const filtered = filterByCategory(stories, 'chapterId', '10')
  assert.deepEqual(filtered.map(item => item.storyId), [1, 2])
  assert.deepEqual(stories, snapshot, '筛选不得修改原始列表')

  const all = filterByCategory(stories, 'chapterId', CATEGORY_ALL_ID)
  assert.deepEqual(all.map(item => item.storyId), [1, 2, 3])
  assert.notEqual(all, stories, '「全部」也应返回新数组')
  all.push({ storyId: 100 })
  assert.equal(stories.length, 3, '修改返回值不得影响原始列表')
})

test('filterByCategory 对空列表与缺失分类字段健壮', () => {
  assert.deepEqual(filterByCategory([], 'chapterId', '10'), [])
  assert.deepEqual(filterByCategory(null, 'chapterId', '10'), [])
  assert.deepEqual(filterByCategory(undefined, 'photoCategoryId'), [])
  assert.deepEqual(filterByCategory({ length: 1 }, 'chapterId'), [], '非数组入参视作空列表')
  // 没有分类字段的记录在「全部」里保留，在具体分类里被过滤掉。
  const legacy = [{ storyId: 1 }, { storyId: 2 }]
  assert.equal(filterByCategory(legacy, 'chapterId', CATEGORY_ALL_ID).length, 2)
  assert.equal(filterByCategory(legacy, 'chapterId', '10').length, 0)
  assert.equal(filterByCategory(legacy, 'chapterId', CATEGORY_UNASSIGNED_ID).length, 2)
})

test('buildCategoryOptions 按后端顺序去重并累计计数', () => {
  const options = buildCategoryOptions(stories, 'chapterId', 'chapterName')
  assert.deepEqual(options, [
    { id: CATEGORY_ALL_ID, name: '全部', count: 3 },
    { id: '10', name: '初见', count: 2 },
    { id: '20', name: '旅行', count: 1 },
  ])
})

test('buildCategoryOptions 对照片分类同样适用', () => {
  const options = buildCategoryOptions(photos, 'photoCategoryId', 'categoryName')
  assert.deepEqual(options.map(option => option.id), [CATEGORY_ALL_ID, '7', '9'])
  assert.deepEqual(options.map(option => option.count), [3, 2, 1])
  assert.equal(options[1].name, '日常')
})

test('buildCategoryOptions 把缺分类的记录合并成末尾的「未分类」分组', () => {
  const options = buildCategoryOptions([
    { photoId: 1, photoCategoryId: 7, categoryName: '日常' },
    { photoId: 2 },
    { photoId: 3, photoCategoryId: null, categoryName: '' },
    { photoId: 4, photoCategoryId: '7', categoryName: '日常' },
  ], 'photoCategoryId', 'categoryName')
  assert.deepEqual(options, [
    { id: CATEGORY_ALL_ID, name: '全部', count: 4 },
    { id: '7', name: '日常', count: 2 },
    { id: CATEGORY_UNASSIGNED_ID, name: CATEGORY_UNASSIGNED_NAME, count: 2 },
  ])
})

test('buildCategoryOptions 空列表只保留「全部」', () => {
  assert.deepEqual(buildCategoryOptions([], 'chapterId', 'chapterName'), [
    { id: CATEGORY_ALL_ID, name: '全部', count: 0 },
  ])
  assert.deepEqual(buildCategoryOptions(null, 'chapterId', 'chapterName'), [
    { id: CATEGORY_ALL_ID, name: '全部', count: 0 },
  ])
})

test('buildCategoryOptions 同 id 先空名后有名称时：空名归未分类，真实分类单独成组', () => {
  const options = buildCategoryOptions([
    { storyId: 1, chapterId: 10, chapterName: '' },
    { storyId: 2, chapterId: 10, chapterName: '初见' },
  ], 'chapterId', 'chapterName')
  // 名字被清空的记录没有分类标签，必须归入「未分类」，不能和真实分类合并计数。
  assert.deepEqual(options, [
    { id: CATEGORY_ALL_ID, name: '全部', count: 2 },
    { id: '10', name: '初见', count: 1 },
    { id: CATEGORY_UNASSIGNED_ID, name: CATEGORY_UNASSIGNED_NAME, count: 1 },
  ])
})

test('resolveCategoryKey：有 id 但分类名为空时归入未分类', () => {
  assert.equal(resolveCategoryKey({ chapterId: 6, chapterName: '见家长' }, 'chapterId'), '6')
  assert.equal(resolveCategoryKey({ chapterId: 5, chapterName: '' }, 'chapterId'), CATEGORY_UNASSIGNED_ID)
  assert.equal(resolveCategoryKey({ chapterId: 5, chapterName: '   ' }, 'chapterId'), CATEGORY_UNASSIGNED_ID)
  assert.equal(resolveCategoryKey({ chapterId: 5 }, 'chapterId'), CATEGORY_UNASSIGNED_ID)
  assert.equal(resolveCategoryKey({ chapterId: null, chapterName: '见家长' }, 'chapterId'), CATEGORY_UNASSIGNED_ID)
  assert.equal(resolveCategoryKey({}, 'chapterId'), CATEGORY_UNASSIGNED_ID)
  // 照片分类走同样的推导；显式传名字字段时以显式为准。
  assert.equal(resolveCategoryKey({ photoCategoryId: 7, categoryName: '' }, 'photoCategoryId'), CATEGORY_UNASSIGNED_ID)
  assert.equal(
    resolveCategoryKey({ photoCategoryId: 7, label: '日常' }, 'photoCategoryId', 'label'),
    '7',
  )
  // 未知 id 字段且未给 nameField 时无法判断名字是否为空，退化为只看 id（不误判为未分类）。
  assert.equal(resolveCategoryKey({ foo: 3, bar: '' }, 'foo'), '3')
})

test('buildCategoryOptions 不产生两个同名「未分类」chip，空名记录并入未分类计数', () => {
  const options = buildCategoryOptions([
    { storyId: 1, chapterId: 6, chapterName: '见家长' },
    { storyId: 2, chapterId: 5, chapterName: '' },
    { storyId: 3, chapterId: null, chapterName: '' },
  ], 'chapterId', 'chapterName')

  const unassignedOptions = options.filter(option => option.name === CATEGORY_UNASSIGNED_NAME)
  assert.equal(unassignedOptions.length, 1, '「未分类」chip 只能有一个')
  assert.equal(unassignedOptions[0].id, CATEGORY_UNASSIGNED_ID)
  // 空名记录（id=5）+ 无 id 记录各 1 条，都算进未分类。
  assert.equal(unassignedOptions[0].count, 2)
  assert.deepEqual(options.map(option => option.id), [CATEGORY_ALL_ID, '6', CATEGORY_UNASSIGNED_ID])
  // 分类 chip（不含「全部」）计数之和等于总数，且不存在空名 chip。
  assert.equal(
    options.filter(option => option.id !== CATEGORY_ALL_ID).reduce((sum, option) => sum + option.count, 0),
    3,
  )
  assert.ok(options.every(option => option.name.trim() !== ''))
})

test('buildCategoryOptions 整空间无真实分类时只有「全部」一项', () => {
  // 全部记录都无 id。
  assert.deepEqual(buildCategoryOptions([{ chapterId: null }], 'chapterId', 'chapterName'), [
    { id: CATEGORY_ALL_ID, name: '全部', count: 1 },
  ])
  // 全部记录都有 id 但名字被清空（分类被删除）：与「全部」内容一致，不追加噪音 chip。
  assert.deepEqual(buildCategoryOptions([
    { chapterId: 5, chapterName: '' },
    { chapterId: 6, chapterName: '   ' },
    { chapterId: null },
  ], 'chapterId', 'chapterName'), [
    { id: CATEGORY_ALL_ID, name: '全部', count: 3 },
  ])
  // 空列表同样只有「全部」。
  assert.deepEqual(buildCategoryOptions([], 'photoCategoryId', 'categoryName'), [
    { id: CATEGORY_ALL_ID, name: '全部', count: 0 },
  ])
})

test('选中「未分类」时同时命中无 id 与 id 有但名字为空的记录', () => {
  const list = [
    { storyId: 1, chapterId: 6, chapterName: '见家长' },
    { storyId: 2, chapterId: 5, chapterName: '' },
    { storyId: 3, chapterId: null, chapterName: '' },
    { storyId: 4 },
    { storyId: 5, chapterId: 6, chapterName: '见家长' },
  ]
  const snapshot = JSON.parse(JSON.stringify(list))
  assert.deepEqual(
    filterByCategory(list, 'chapterId', CATEGORY_UNASSIGNED_ID).map(item => item.storyId),
    [2, 3, 4],
  )
  assert.deepEqual(list, snapshot, '筛选不得修改原始列表')
  // 照片分类同理。
  assert.deepEqual(
    filterByCategory([
      { photoId: 1, photoCategoryId: 7, categoryName: '日常' },
      { photoId: 2, photoCategoryId: 8, categoryName: '' },
    ], 'photoCategoryId', CATEGORY_UNASSIGNED_ID).map(item => item.photoId),
    [2],
  )
})

test('分类被删除后（id 保留、名字空）筛选具体 id 不会把空名记录错归到该分类', () => {
  const list = [
    { storyId: 1, chapterId: 5, chapterName: '' },
    { storyId: 2, chapterId: 5, chapterName: '见家长' },
    { storyId: 3, chapterId: null, chapterName: '' },
  ]
  const options = buildCategoryOptions(list, 'chapterId', 'chapterName')
  assert.deepEqual(options.map(option => option.id), [CATEGORY_ALL_ID, '5', CATEGORY_UNASSIGNED_ID])
  assert.equal(options[1].count, 1, '真实分类只统计有名字的那条')

  // 筛选具体 id 只命中真正属于该分类（有名字）的记录。
  assert.deepEqual(filterByCategory(list, 'chapterId', '5').map(item => item.storyId), [2])
  // 名字被清空的那条只在「未分类」里出现。
  assert.deepEqual(
    filterByCategory(list, 'chapterId', CATEGORY_UNASSIGNED_ID).map(item => item.storyId),
    [1, 3],
  )
  // 分类整体被删除（只有空名记录）时，「5」不再作为可选项存在，已选值回退到「全部」。
  const onlyDeleted = [{ storyId: 1, chapterId: 5, chapterName: '' }]
  assert.equal(resolveActiveCategory(buildCategoryOptions(onlyDeleted, 'chapterId', 'chapterName'), '5'), CATEGORY_ALL_ID)
})

test('buildCategoryOptions 无法推导名字字段时用 id 兜底成 chip 名，不产生多个同名「未分类」', () => {
  const options = buildCategoryOptions([
    { foo: 1, bar: '' },
    { foo: 2, bar: 'x' },
    { foo: null, bar: '' },
  ], 'foo')
  assert.deepEqual(options, [
    { id: CATEGORY_ALL_ID, name: '全部', count: 3 },
    { id: '1', name: '1', count: 1 },
    { id: '2', name: '2', count: 1 },
    { id: CATEGORY_UNASSIGNED_ID, name: CATEGORY_UNASSIGNED_NAME, count: 1 },
  ])
})

test('resolveActiveCategory 在分类被删除后回退到「全部」', () => {
  const options = buildCategoryOptions(stories, 'chapterId', 'chapterName')
  assert.equal(resolveActiveCategory(options, '10'), '10')
  assert.equal(resolveActiveCategory(options, CATEGORY_ALL_ID), CATEGORY_ALL_ID)
  assert.equal(resolveActiveCategory(options, '999'), CATEGORY_ALL_ID)
  assert.equal(resolveActiveCategory(options, null), CATEGORY_ALL_ID)
  assert.equal(resolveActiveCategory([], '10'), CATEGORY_ALL_ID)
})

test('formatCategoryCountLabel 未筛选显示总数，筛选后显示「已筛选/总数」', () => {
  assert.equal(formatCategoryCountLabel({ selectedId: CATEGORY_ALL_ID, totalCount: 12, unit: '篇' }), '12 篇')
  assert.equal(formatCategoryCountLabel({
    selectedId: '10', filteredCount: 4, totalCount: 12, unit: '篇',
  }), '已筛选 4/12 篇')
  assert.equal(formatCategoryCountLabel({
    selectedId: '7', filteredCount: 0, totalCount: 3, unit: '张',
  }), '已筛选 0/3 张')
  // 非法输入不产生 NaN。
  assert.equal(formatCategoryCountLabel({ totalCount: undefined }), '0')
  assert.equal(formatCategoryCountLabel(), '0')
})

test('公开空间详情页接入分类筛选条与分类展示', () => {
  const source = read('../pages/frontend/PublicSpaceDetailPage.vue')

  // 筛选逻辑来自独立工具模块，页面不再自实现去重/计数。
  assert.match(source, /from '@\/utils\/plazaCategoryFilter'/)
  assert.match(source, /buildCategoryOptions\(/)
  assert.match(source, /filterByCategory\(/)
  assert.match(source, /formatCategoryCountLabel\(/)
  assert.match(source, /resolveActiveCategory\(/)

  // 筛选条必须是可键盘操作的按钮，并暴露按下状态与分组名称。
  assert.match(source, /:aria-pressed="[^"]*"/)
  assert.match(source, /<button[^>]*type="button"/)
  assert.match(source, /<button[^>]*:aria-pressed=/)
  assert.match(source, /aria-label="故事章节筛选"/)
  assert.match(source, /aria-label="照片分类筛选"/)

  // 故事卡片展示章节名，兜底「未分类」；照片卡片展示相册分类名。
  assert.match(source, /chapterName|chapterLabel/)
  assert.match(source, /未分类/)
  assert.match(source, /categoryName|categoryLabel/)
  assert.match(source, /共同回忆/)

  // 横向可滚动：窄屏不换行、不挤压标题。
  assert.match(source, /overflow-x-auto/)
  assert.match(source, /shrink-0/)
})
