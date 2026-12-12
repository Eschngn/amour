import type {
  GallerySpaceCard,
  GallerySpaceDetail,
  GallerySpaceMember,
  GalleryStoryDetail,
  SpaceAnniversaryView,
  SpaceCardView,
  SpaceCategoryOption,
  SpaceDetailView,
  SpaceMemberView,
  SpacePhotoDetailView,
  SpacePhotoView,
  SpaceStatView,
  SpaceStoryDetailView,
  SpaceStoryView,
} from '../types/plaza'
import {
  collectContentImages,
  countStoryWords,
  formatStoryDate,
  formatStoryReadTime,
  parseStoryContent,
} from './story-content'
import { MAX_PHOTO_IMAGES, normalizePhotoImages } from './space-content-rules'

/**
 * 恋爱广场数据适配层。
 *
 * 职责：把后端 GallerySpaceCardVO / GallerySpaceDetailVO / GalleryStoryDetailVO
 * 转换成扁平、可直接渲染的视图模型。
 * - 这里是唯一处理日期格式、图片地址、可选字段和统计值的地方；
 * - 缺失字段不编造：没有头像 / 封面 / 简介 / 开始时间时返回空值，由组件展示占位或直接省略；
 * - 公开故事正文的 Markdown 解析复用 utils/story-content，与私有故事详情保持一致；
 * - 不做任何网络请求，纯函数便于单测。
 */

const DEFAULT_SPACE_NAME = '未命名的空间'
const MAX_DESCRIPTION_LENGTH = 240
const DAY_MS = 86400000

/** 只接受后端下发的正整数空间标识。 */
export function normalizeSpaceId(value: unknown): string {
  const text = String(value === null || value === undefined ? '' : value).trim()
  if (!/^\d+$/.test(text)) return ''
  const numeric = Number(text)
  if (!Number.isSafeInteger(numeric) || numeric <= 0) return ''
  return String(numeric)
}

/** 合并空白字符：卡片里的简介、标题统一压成单行。 */
export function normalizeText(value: unknown): string {
  if (typeof value !== 'string') return ''
  return value.replace(/\s+/g, ' ').trim()
}

/** 多行文本保留换行，只去掉首尾空白和行内多余空格。 */
export function normalizeMultilineText(value: unknown): string {
  if (typeof value !== 'string') return ''
  return value
    .replace(/\r\n?/g, '\n')
    .split('\n')
    .map(line => line.replace(/[ \t]+/g, ' ').trim())
    .join('\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim()
}

/**
 * 图片地址归一化。
 *
 * 后端只会下发两种地址：OSS 绝对地址，或迁移遗留的站内相对路径（/assets/...）。
 * 小程序 <image> 无法加载相对路径，这里只保留 http(s) 绝对地址；
 * 其余一律返回空字符串，让卡片稳定回退到设计好的占位样式，避免破图。
 */
export function normalizeImageUrl(value: unknown): string {
  if (typeof value !== 'string') return ''
  const text = value.trim()
  if (!text) return ''
  if (/^https?:\/\//i.test(text)) return text
  if (text.indexOf('//') === 0) return `https:${text}`
  return ''
}

/** 头像 / 昵称占位文字：英文取前两个词首字母，中文取首个字符。 */
export function initialOf(name: unknown): string {
  const text = normalizeText(name)
  if (!text) return ''
  const graphemes = Array.from(text)
  const words = text.split(' ').filter(Boolean)
  if (words.length >= 2 && /^[a-z]/i.test(words[0])) {
    return (words[0][0] + words[1][0]).toUpperCase()
  }
  return graphemes[0] ? graphemes[0].toUpperCase() : ''
}

interface DateParts {
  year: number
  month: number
  day: number
}

/**
 * 解析后端 LocalDateTime / LocalDate 字符串（yyyy-MM-dd HH:mm:ss / yyyy-MM-dd）。
 *
 * 不直接 new Date('2024-05-20 19:30:00')，因为该格式在部分 iOS / 小程序环境解析结果不稳定。
 * 只关心年月日，时间部分允许缺省。
 */
export function parseDateParts(value: unknown): DateParts | null {
  if (typeof value !== 'string') return null
  const match = value.trim().match(/^(\d{4})-(\d{1,2})-(\d{1,2})(?:[ T]\d{1,2}:\d{1,2}(?::\d{1,2})?)?/)
  if (!match) return null
  const year = Number(match[1])
  const month = Number(match[2])
  const day = Number(match[3])
  if (month < 1 || month > 12 || day < 1 || day > 31) return null
  const utc = Date.UTC(year, month - 1, day)
  const check = new Date(utc)
  if (check.getUTCFullYear() !== year || check.getUTCMonth() !== month - 1 || check.getUTCDate() !== day) {
    return null
  }
  return { year, month, day }
}

function pad2(value: number): string {
  return String(value).padStart(2, '0')
}

function todayParts(now: number): DateParts {
  const date = new Date(now)
  return { year: date.getFullYear(), month: date.getMonth() + 1, day: date.getDate() }
}

function dayStamp(parts: DateParts): number {
  return Date.UTC(parts.year, parts.month - 1, parts.day)
}

/** 按自然日计算相伴天数；开始时间缺失、非法或晚于今天时返回 null。 */
export function getTogetherDays(startTime: unknown, now: number = Date.now()): number | null {
  const start = parseDateParts(startTime)
  if (!start) return null
  const diff = dayStamp(todayParts(now)) - dayStamp(start)
  if (!Number.isFinite(diff) || diff < 0) return null
  return Math.floor(diff / DAY_MS)
}

/** “今天开始” / “相伴 128 天”；无有效开始时间返回空字符串。 */
export function formatTogetherDays(startTime: unknown, now: number = Date.now()): string {
  const days = getTogetherDays(startTime, now)
  if (days === null) return ''
  return days === 0 ? '今天开始' : `相伴 ${days} 天`
}

/** “始于 2024.05.20”；无有效开始时间返回空字符串。 */
export function formatStartDate(startTime: unknown): string {
  const parts = parseDateParts(startTime)
  if (!parts) return ''
  return `始于 ${parts.year}.${pad2(parts.month)}.${pad2(parts.day)}`
}

/** 日期展示为 2024.05.20，非法时返回空字符串。 */
export function formatDate(value: unknown): string {
  const parts = parseDateParts(value)
  if (!parts) return ''
  return `${parts.year}.${pad2(parts.month)}.${pad2(parts.day)}`
}

/** 只接受真实的非负数字（或数字字符串）；否则返回 null，不强行补 0。 */
export function toOptionalCount(value: unknown): number | null {
  if (typeof value === 'number') {
    return Number.isFinite(value) && value >= 0 ? Math.floor(value) : null
  }
  if (typeof value === 'string' && /^\d+$/.test(value.trim())) {
    return Number(value.trim())
  }
  return null
}

function buildStats(raw: GallerySpaceCard): SpaceStatView[] {
  const defs: Array<{ key: string; label: string; value: unknown }> = [
    { key: 'story', label: '公开故事', value: raw.publicStoryCount },
    { key: 'photo', label: '公开照片', value: raw.publicPhotoCount },
    { key: 'anniversary', label: '公开纪念日', value: raw.publicAnniversaryCount },
  ]
  const stats: SpaceStatView[] = []
  defs.forEach((item) => {
    const count = toOptionalCount(item.value)
    if (count === null) return
    stats.push({ key: item.key, label: item.label, value: String(count) })
  })
  return stats
}

function buildMembers(rawMembers: GallerySpaceMember[] | null | undefined): SpaceMemberView[] {
  if (!Array.isArray(rawMembers)) return []
  const members: SpaceMemberView[] = []
  rawMembers.slice(0, 2).forEach((member, index) => {
    if (!member || typeof member !== 'object') return
    const name = normalizeText(member.displayName)
    const avatarUrl = normalizeImageUrl(member.avatar)
    // 既没有昵称也没有头像的成员没有任何可展示信息，直接跳过，不生成空壳。
    if (!name && !avatarUrl) return
    members.push({
      key: `member-${index}`,
      name,
      avatarUrl,
      initial: initialOf(name),
    })
  })
  return members
}

function buildMemberSummary(members: SpaceMemberView[]): string {
  const names = members.map(member => member.name).filter(Boolean)
  return names.join(' · ')
}

function buildRecentText(raw: GallerySpaceCard): string {
  const storyTitle = raw.latestStory && typeof raw.latestStory === 'object'
    ? normalizeText(raw.latestStory.title)
    : ''
  if (storyTitle) return `最近更新 · ${storyTitle}`

  const photos = Array.isArray(raw.latestPhotos) ? raw.latestPhotos : []
  const photoTitle = photos.length ? normalizeText(photos[0] && photos[0].title) : ''
  if (photoTitle) return `最新照片 · ${photoTitle}`

  const anniversaries = Array.isArray(raw.latestAnniversaries) ? raw.latestAnniversaries : []
  const anniversaryTitle = anniversaries.length
    ? normalizeText(anniversaries[0] && anniversaries[0].title)
    : ''
  if (anniversaryTitle) return `纪念日 · ${anniversaryTitle}`

  return ''
}

/**
 * 列表卡片适配。
 *
 * 返回 null 表示这条记录没有可用空间标识，无法导航，直接丢弃而不是渲染不可点击的卡片。
 */
export function adaptSpaceCard(raw: GallerySpaceCard | null | undefined, now: number = Date.now()): SpaceCardView | null {
  if (!raw || typeof raw !== 'object') return null
  const spaceId = normalizeSpaceId(raw.spaceId)
  if (!spaceId) return null

  const spaceName = normalizeText(raw.spaceName) || DEFAULT_SPACE_NAME
  const description = normalizeText(raw.description).slice(0, MAX_DESCRIPTION_LENGTH)
  const coverUrl = normalizeImageUrl(raw.coverImage)
  const members = buildMembers(raw.members)
  const memberSummary = buildMemberSummary(members)
  const stats = buildStats(raw)

  return {
    spaceId,
    spaceName,
    description,
    coverUrl,
    members,
    memberSummary,
    togetherDays: formatTogetherDays(raw.loveStartTime, now),
    startDateText: formatStartDate(raw.loveStartTime),
    stats,
    recentText: buildRecentText(raw),
    ariaLabel: memberSummary ? `查看${spaceName}的公开空间，${memberSummary}` : `查看${spaceName}的公开空间`,
  }
}

/** 把分页记录批量适配，并按 spaceId 去重（保留首次出现的顺序）。 */
export function adaptSpaceCards(records: unknown, now: number = Date.now()): SpaceCardView[] {
  if (!Array.isArray(records)) return []
  const seen: Record<string, true> = {}
  const cards: SpaceCardView[] = []
  records.forEach((record) => {
    const card = adaptSpaceCard(record as GallerySpaceCard, now)
    if (!card || seen[card.spaceId]) return
    seen[card.spaceId] = true
    cards.push(card)
  })
  return cards
}

/* ============================ 详情页适配 ============================ */

/**
 * 分类筛选项中「全部」的固定 key。
 *
 * 用非空字面量而不是空串：它会同时作为 WXML 的 `wx:key` 与 `data-key`，
 * 空串在小程序里既不适合做 key，也无法和「事件没带 dataset」区分开。
 * 取值不会与后端的正整数分类 id 冲突。
 */
export const CATEGORY_ALL_KEY = 'all'
/** 缺失分类（或分类名已失效）时的归并 key。 */
export const CATEGORY_UNCATEGORIZED_KEY = 'uncategorized'
const CATEGORY_ALL_LABEL = '全部'
const CATEGORY_UNCATEGORIZED_LABEL = '未分类'

/** 从展示模型里取分类 id / 分类名的取值器。 */
export interface CategoryFieldSpec<T> {
  id: (item: T) => unknown
  label: (item: T) => unknown
}

/**
 * 分类归属 key。
 *
 * 只有「既有正数 id 又有名字」的条目才算独立分类：后端章节/相册分类被删除后
 * 会返回保留 id 但名字为空串的记录，这类条目在界面上没有分类标签，
 * 必须和真正未分类的条目归到同一组，否则会出现两个名字相同的「未分类」chip。
 */
export function resolveCategoryKey(id: unknown, label: unknown): string {
  const categoryId = normalizeSpaceId(id)
  if (!categoryId) return CATEGORY_UNCATEGORIZED_KEY
  if (!normalizeText(label)) return CATEGORY_UNCATEGORIZED_KEY
  return categoryId
}

/**
 * 生成分类筛选项：「全部」+ 去重分类（按后端下发顺序，带条目计数）。
 *
 * - 首项固定为「全部」，count 为条目总数，key 为 CATEGORY_ALL_KEY；
 * - 同 id 的条目合并成一个 chip，顺序以第一次出现的为准；
 * - 未分类（无 id 或名字失效）的条目统一归入末尾的「未分类」；
 *   但只有存在真实分类时才追加它——整个空间都没有分类时，
 *   「全部」和「未分类」是同一批条目，多一个 chip 只会制造噪音。
 */
export function buildCategoryOptions<T>(
  items: readonly T[] | null | undefined,
  spec: CategoryFieldSpec<T>,
): SpaceCategoryOption[] {
  const list = Array.isArray(items) ? items : []
  const options: SpaceCategoryOption[] = [
    { key: CATEGORY_ALL_KEY, label: CATEGORY_ALL_LABEL, count: list.length },
  ]
  const indexByKey: Record<string, number> = {}
  let uncategorizedCount = 0
  list.forEach((item) => {
    if (!item || typeof item !== 'object') return
    const label = normalizeText(spec.label ? spec.label(item) : '')
    const key = resolveCategoryKey(spec.id ? spec.id(item) : '', label)
    if (key === CATEGORY_UNCATEGORIZED_KEY) {
      uncategorizedCount += 1
      return
    }
    const existing = indexByKey[key]
    if (existing !== undefined) {
      options[existing].count += 1
      return
    }
    indexByKey[key] = options.length
    options.push({ key, label, count: 1 })
  })
  // options.length > 1 表示至少有一个真实分类，此时「未分类」才有区分意义。
  if (uncategorizedCount > 0 && options.length > 1) {
    options.push({
      key: CATEGORY_UNCATEGORIZED_KEY,
      label: CATEGORY_UNCATEGORIZED_LABEL,
      count: uncategorizedCount,
    })
  }
  return options
}

/** 条目是否命中当前筛选：activeKey 为「全部」或为空时一律命中。 */
export function matchesCategory(id: unknown, label: unknown, activeKey: string): boolean {
  if (!activeKey || activeKey === CATEGORY_ALL_KEY) return true
  return resolveCategoryKey(id, label) === activeKey
}

/**
 * 按当前选中分类过滤条目。
 *
 * 返回新数组（「全部」时也是浅拷贝），避免调用方直接改到展示模型的原始列表；
 * 条目顺序保持后端下发顺序，不做二次排序。
 */
export function filterByCategory<T>(
  items: readonly T[] | null | undefined,
  spec: CategoryFieldSpec<T>,
  activeKey: string,
): T[] {
  const list = Array.isArray(items) ? items : []
  if (!activeKey || activeKey === CATEGORY_ALL_KEY) return list.slice()
  return list.filter((item) => {
    if (!item || typeof item !== 'object') return false
    const label = normalizeText(spec.label ? spec.label(item) : '')
    const id = spec.id ? spec.id(item) : ''
    return matchesCategory(id, label, activeKey)
  })
}

function buildStories(raw: GallerySpaceDetail): SpaceStoryView[] {
  const list = Array.isArray(raw.stories) ? raw.stories : []
  const stories: SpaceStoryView[] = []
  list.forEach((story) => {
    if (!story || typeof story !== 'object') return
    const storyId = normalizeSpaceId(story.storyId)
    if (!storyId) return
    const contentPreview = normalizeText(story.contentPreview)
    const summary = normalizeText(story.summary) || contentPreview
    const contentLength = toOptionalCount(story.contentLength)
    stories.push({
      storyId,
      title: normalizeText(story.title) || '未命名故事',
      summary,
      dateText: formatDate(story.happenedTime),
      location: normalizeText(story.location),
      tagLabel: normalizeText(story.tagLabel),
      coverUrl: normalizeImageUrl(story.coverImage),
      // hasContent 缺失时用正文长度兜底，两者都没有才认为没有正文入口。
      hasContent: typeof story.hasContent === 'boolean'
        ? story.hasContent
        : (contentLength === null ? Boolean(contentPreview) : contentLength > 0),
      contentPreview,
      contentLength: contentLength === null ? 0 : contentLength,
      // 章节 id 保留后端原值（非法值归一化为空串），章节名只做空白压缩。
      chapterId: normalizeSpaceId(story.chapterId),
      chapterName: normalizeText(story.chapterName),
    })
  })
  return stories
}

function buildPhotos(raw: GallerySpaceDetail): SpacePhotoView[] {
  const list = Array.isArray(raw.photos) ? raw.photos : []
  const photos: SpacePhotoView[] = []
  list.forEach((photo) => {
    if (!photo || typeof photo !== 'object') return
    const photoId = normalizeSpaceId(photo.photoId)
    // 统一契约：images 有序（images[0] 即封面），空则回退 url 单图（兼容旧数据）。
    // 复用 space-content-rules 的 normalizePhotoImages，避免出现第二套归一化。
    const images = normalizePhotoImages({ images: photo.images, url: photo.url })
      .map(normalizeImageUrl)
      .filter(Boolean)
    // 只丢弃「既没有可用图片也没有编号」的记录：多图笔记即使 url 为空也要保留。
    if (!photoId || images.length === 0) return
    photos.push({
      photoId,
      title: normalizeText(photo.title) || '未命名照片',
      description: normalizeText(photo.description),
      url: images[0],
      images: images.slice(0, MAX_PHOTO_IMAGES),
      takenTime: normalizeDateTimeText(photo.takenTime),
      dateText: formatDate(photo.takenTime),
      location: normalizeText(photo.location),
      // 相册分类 id 保留后端原值（非法值归一化为空串），分类名只做空白压缩。
      photoCategoryId: normalizeSpaceId(photo.photoCategoryId),
      categoryName: normalizeText(photo.categoryName),
    })
  })
  return photos
}

/** 保留后端下发的 LocalDateTime 原文（去除首尾空白），供详情页精确格式化。 */
function normalizeDateTimeText(value: unknown): string {
  if (typeof value !== 'string') return ''
  return value.trim()
}

function buildAnniversaries(raw: GallerySpaceDetail): SpaceAnniversaryView[] {
  const list = Array.isArray(raw.anniversaries) ? raw.anniversaries : []
  const anniversaries: SpaceAnniversaryView[] = []
  list.forEach((item) => {
    if (!item || typeof item !== 'object') return
    const anniversaryId = normalizeSpaceId(item.anniversaryId)
    if (!anniversaryId) return
    anniversaries.push({
      anniversaryId,
      title: normalizeText(item.title) || '未命名纪念日',
      description: normalizeText(item.description),
      dateText: formatDate(item.anniversaryDate),
      location: normalizeText(item.location),
    })
  })
  return anniversaries
}

/** 详情适配：卡片字段复用列表适配逻辑，再补充公开故事 / 照片 / 纪念日。 */
export function adaptSpaceDetail(raw: GallerySpaceDetail | null | undefined, now: number = Date.now()): SpaceDetailView | null {
  if (!raw || typeof raw !== 'object') return null
  const spaceId = normalizeSpaceId(raw.spaceId)
  if (!spaceId) return null
  const spaceName = normalizeText(raw.spaceName) || DEFAULT_SPACE_NAME
  const members = buildMembers(raw.members)
  const memberSummary = buildMemberSummary(members)
  const stories = buildStories(raw)
  const photos = buildPhotos(raw)

  return {
    spaceId,
    spaceName,
    description: normalizeMultilineText(raw.description).slice(0, MAX_DESCRIPTION_LENGTH),
    coverUrl: normalizeImageUrl(raw.coverImage),
    members,
    memberSummary,
    togetherDays: formatTogetherDays(raw.loveStartTime, now),
    startDateText: formatStartDate(raw.loveStartTime),
    stats: buildStats(raw),
    stories,
    photos,
    anniversaries: buildAnniversaries(raw),
    // 分类项只由展示模型推导：即使后端未下发分类字段，也只会得到一项「全部」。
    storyCategories: buildCategoryOptions(stories, {
      id: story => story.chapterId,
      label: story => story.chapterName,
    }),
    photoCategories: buildCategoryOptions(photos, {
      id: photo => photo.photoCategoryId,
      label: photo => photo.categoryName,
    }),
  }
}

/* ============================ 公开详情页适配 ============================ */

/**
 * 公开故事详情适配。
 *
 * 详情接口返回的是完整正文，这里复用列表项的故事字段归一化逻辑，
 * 并把正文解析成渲染块。spaceId 由调用方传入（详情响应里没有空间字段），
 * 保证详情页始终知道自己属于哪个公开空间，返回时能回到对应空间。
 */
export function adaptStoryDetail(
  raw: GalleryStoryDetail | null | undefined,
  spaceId: unknown,
): SpaceStoryDetailView | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null
  const normalizedSpaceId = normalizeSpaceId(spaceId)
  const storyId = normalizeSpaceId(raw.storyId)
  if (!storyId) return null

  const content = typeof raw.content === 'string' ? raw.content : ''
  const blocks = parseStoryContent(content)
  const totalWords = countStoryWords(content)
  const summary = normalizeText(raw.summary)

  return {
    spaceId: normalizedSpaceId,
    story: {
      storyId,
      title: normalizeText(raw.title) || '未命名故事',
      summary,
      dateText: formatDate(raw.happenedTime),
      location: normalizeText(raw.location),
      tagLabel: normalizeText(raw.tagLabel),
      coverUrl: normalizeImageUrl(raw.coverImage),
      hasContent: totalWords > 0,
      contentPreview: summary,
      contentLength: totalWords,
    },
    content,
    blocks,
    contentImages: collectContentImages(blocks),
    totalWords,
    readTime: formatStoryReadTime(totalWords),
    formattedDate: formatStoryDate(raw.happenedTime),
  }
}

/**
 * 公开照片详情适配：在空间详情照片列表里按 photoId 精确匹配。
 *
 * 不依赖列表索引：即使列表顺序、分页或缓存发生变化，
 * 只要 photoId 仍在该空间的公开照片内，就能定位到正确的那一张。
 *
 * @returns 匹配不到时返回 null，由页面展示“照片已不可见”并给出返回入口。
 */
export function adaptPhotoDetail(
  raw: GallerySpaceDetail | null | undefined,
  spaceId: unknown,
  photoId: unknown,
): SpacePhotoDetailView | null {
  if (!raw || typeof raw !== 'object') return null
  const normalizedSpaceId = normalizeSpaceId(spaceId) || normalizeSpaceId(raw.spaceId)
  const targetPhotoId = normalizeSpaceId(photoId)
  if (!targetPhotoId) return null

  const photos = buildPhotos(raw)
  const index = photos.findIndex(photo => photo.photoId === targetPhotoId)
  if (index < 0) return null
  const photo = photos[index]

  return {
    spaceId: normalizedSpaceId,
    photo,
    photos,
    index,
    formattedDateTime: formatPhotoDateTime(photo.takenTime),
  }
}

/** 照片拍摄时间展示为 2024年05月20日 09:00；缺失时返回项目既有文案。 */
export function formatPhotoDateTime(value: unknown): string {
  const text = normalizeDateTimeText(value)
  if (!text) return '拍摄时间未记录'
  const [datePart, timePart = ''] = text.split(/[ T]/)
  const parts = datePart.split('-')
  const date = parts.length === 3 ? `${parts[0]}年${parts[1]}月${parts[2]}日` : datePart
  const clock = timePart.slice(0, 5)
  return clock ? `${date} ${clock}` : date
}

