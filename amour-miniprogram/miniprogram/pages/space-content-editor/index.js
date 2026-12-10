/**
 * 空间内容新增 / 编辑页。
 *
 * 故事、相册、纪念日等内容的表单从空间工作台拆出，避免在工作台内联展开。
 * 编辑模式只接收 id，并按 id 重新查询服务端数据，不依赖列表缓存。
 */
const { guardPageReady } = require('../../utils/access-control')
const { hasFrontendQueryPermission } = require('../../utils/auth')
const sessionState = require('../../utils/session-state')
const {
  SESSION_STATUS,
  SPACE_STUDIO_ROUTE,
} = require('../../utils/session-constants')
const api = require('../../utils/space-content-api')
const rules = require('../../utils/space-content-rules')

const PHOTO_QUERY_PAGE_SIZE = 100

const KIND_CONFIG = Object.freeze({
  chapter: { module: 'story', noun: '章节' },
  story: { module: 'story', noun: '故事' },
  category: { module: 'photo', noun: '分类' },
  photo: { module: 'photo', noun: '照片' },
  anniversary: { module: 'anniversary', noun: '纪念日' },
})

const EMPTY_FORMS = Object.freeze({
  chapter: { id: null, name: '', isVisible: true },
  story: {
    id: null,
    chapterId: 0,
    title: '',
    summary: '',
    content: '',
    happenedDate: '',
    happenedTime: '',
    showTime: true,
    location: '',
    coverImage: '',
    tagLabel: '',
    isMilestone: false,
    visibility: 0,
    baselineHappenedTime: '',
  },
  category: { id: null, categoryName: '', remark: '', isEnabled: true },
  photo: {
    id: null,
    photoCategoryId: 0,
    title: '',
    description: '',
    // 统一契约：images 为有序字符串数组（images[0] 即封面，最多 9 张）；
    // url 由 images[0] 派生，仅用于兼容既有单图字段与展示。
    images: [],
    url: '',
    takenDate: '',
    takenTime: '',
    location: '',
    isCover: false,
    visibility: 0,
    baselineTakenTime: '',
  },
  anniversary: {
    id: null,
    title: '',
    description: '',
    anniversaryDate: '',
    repeatType: 1,
    category: 'love',
    location: '',
    visibility: 0,
  },
})

const REPEAT_OPTIONS = Object.freeze(['仅此一次', '每年重复'])

function emptyForm(kind) {
  return JSON.parse(JSON.stringify(EMPTY_FORMS[kind]))
}

function parsePositiveId(value) {
  const parsed = Number(value)
  return Number.isInteger(parsed) && parsed > 0 ? parsed : 0
}

function splitDateTime(value) {
  const text = typeof value === 'string' ? value.trim() : ''
  const match = /^(\d{4})-(\d{2})-(\d{2})[ T](\d{2}):(\d{2})/.exec(text)
  if (!match) return { date: '', time: '' }
  return { date: `${match[1]}-${match[2]}-${match[3]}`, time: `${match[4]}:${match[5]}` }
}

function pageTitleFor(kind, editing) {
  const noun = KIND_CONFIG[kind] ? KIND_CONFIG[kind].noun : '内容'
  return `${editing ? '编辑' : '新建'}${noun}`
}

function readPageDepth() {
  try {
    const pages = typeof getCurrentPages === 'function' ? getCurrentPages() : []
    return Array.isArray(pages) && pages.length ? pages.length : 1
  } catch (error) {
    return 1
  }
}

function confirmDiscard() {
  return new Promise((resolve) => {
    wx.showModal({
      title: '放弃未保存的修改？',
      content: '返回后本次填写的内容不会保留。',
      confirmText: '放弃返回',
      cancelText: '继续编辑',
      confirmColor: '#b85060',
      success: result => resolve(Boolean(result && result.confirm)),
      fail: () => resolve(false),
    })
  })
}

function selectedIndex(options, value, key) {
  const index = (Array.isArray(options) ? options : [])
    .findIndex(option => String(option[key]) === String(value))
  return index < 0 ? 0 : index
}

const MAX_PHOTO_IMAGES = rules.MAX_PHOTO_IMAGES || 9

/** 多选图片：优先 chooseMedia，降级 chooseImage；失败 / 取消都解析为空数组。 */
function pickImagePaths(count) {
  const limit = Math.max(1, Number(count) || 1)
  return new Promise((resolve) => {
    if (typeof wx.chooseMedia === 'function') {
      wx.chooseMedia({
        count: limit,
        mediaType: ['image'],
        sourceType: ['album', 'camera'],
        success: (result) => {
          const files = (result && result.tempFiles) || []
          resolve(files.map(file => file && file.tempFilePath).filter(Boolean))
        },
        fail: () => resolve([]),
      })
      return
    }
    if (typeof wx.chooseImage === 'function') {
      wx.chooseImage({
        count: limit,
        success: (result) => {
          const paths = result && result.tempFilePaths
          resolve(Array.isArray(paths) ? paths.filter(Boolean) : [])
        },
        fail: () => resolve([]),
      })
      return
    }
    resolve([])
  })
}

/** 在已测量的缩略图矩形里找落点：优先命中矩形，其次取中心距离最近的一项。 */
function resolveRectIndex(rects, x, y) {
  if (!Array.isArray(rects) || !rects.length) return -1
  for (let index = 0; index < rects.length; index += 1) {
    const rect = rects[index]
    if (!rect) continue
    const left = Number(rect.left)
    const top = Number(rect.top)
    const width = Number(rect.width)
    const height = Number(rect.height)
    if (x >= left && x <= left + width && y >= top && y <= top + height) return index
  }
  let nearest = -1
  let nearestDistance = Infinity
  for (let index = 0; index < rects.length; index += 1) {
    const rect = rects[index]
    if (!rect) continue
    const cx = Number(rect.left) + Number(rect.width) / 2
    const cy = Number(rect.top) + Number(rect.height) / 2
    const distance = Math.abs(cx - x) + Math.abs(cy - y)
    if (distance < nearestDistance) {
      nearestDistance = distance
      nearest = index
    }
  }
  return nearest
}

function reorderImages(list, from, to) {
  const source = Array.isArray(list) ? list.slice() : []
  const start = Number(from)
  const end = Number(to)
  if (!Number.isInteger(start) || !Number.isInteger(end)) return source
  if (start < 0 || start >= source.length || end < 0 || end >= source.length) return source
  const [item] = source.splice(start, 1)
  source.splice(end, 0, item)
  return source
}

function saveToast(kind, result) {
  if (result && result.reviewStatus === 'PENDING') return '已提交审核'
  const noun = KIND_CONFIG[kind] ? KIND_CONFIG[kind].noun : '内容'
  return `${noun}已保存`
}

Page({
  data: {
    loading: true,
    pageReady: false,
    pageError: '',
    pageTitle: '编辑内容',
    kind: '',
    itemId: 0,
    canPublish: false,
    form: {},
    saving: false,
    uploading: false,
    // 相册多图编辑状态：张数统计、逐张上传进度与失败明细、长按拖动排序
    photoMaxImages: MAX_PHOTO_IMAGES,
    photoImageCount: 0,
    photoCanAdd: MAX_PHOTO_IMAGES,
    photoUploadingIndex: 0,
    photoUploadTotal: 0,
    photoUploadFailed: [],
    imageDragging: false,
    imageDragFrom: -1,
    imageDragTo: -1,
    formError: '',
    blockedReason: '',
    chapterOptions: [],
    chapterIndex: 0,
    categoryOptions: [],
    categoryIndex: 0,
    visibilityOptions: [],
    visibilityIndex: 0,
    repeatOptions: REPEAT_OPTIONS,
    anniversaryCategoryOptions: rules.ANNIVERSARY_CATEGORIES,
    anniversaryCategoryIndex: 0,
  },

  onLoad(query) {
    this.pageDisposed = false
    this.dirty = false
    this.navConfirming = false
    this.uploadingField = ''
    this.imageDragRects = []
    this.imageDragSnapshot = null
    const kind = String((query && query.kind) || '')
    const itemId = parsePositiveId(query && query.id)
    this.routeQuery = query || {}
    this.setData({
      kind,
      itemId,
      pageTitle: pageTitleFor(kind, Boolean(itemId)),
    })
    this.bootstrap()
  },

  onUnload() {
    this.pageDisposed = true
    // 页面卸载后不再接收上传回来的图片，也不保留拖动排序的临时状态
    this.resetImageDragState()
  },

  onHide() {
    // 拖动排序中途被打断（来电、切后台、预览图片）时收不到 touchend/touchcancel，
    // 这里兜底复位；否则外层 scroll-view 的 scroll-y="{{!imageDragging}}" 会被永久锁死。
    this.resetImageDragState()
  },

  /** 清空拖动排序的临时状态，并把 imageDragging 复位为 false。 */
  resetImageDragState() {
    this.imageDragRects = []
    this.imageDragSnapshot = null
    if (!this.data.imageDragging) return
    this.setData({ imageDragging: false, imageDragFrom: -1, imageDragTo: -1 })
  },

  async bootstrap() {
    if (this.pageDisposed) return
    this.setData({ loading: true, pageError: '', formError: '', blockedReason: '' })
    const allowed = await guardPageReady('pages/space-content-editor/index', { silent: true })
    if (!allowed || this.pageDisposed) return

    const kind = this.data.kind
    const config = KIND_CONFIG[kind]
    if (!config) {
      this.setData({ loading: false, pageReady: true, pageError: '无法识别要编辑的内容类型' })
      return
    }

    const snapshot = await sessionState.ensureSessionReady()
      .catch(() => sessionState.getSnapshot())
    if (this.pageDisposed) return
    const space = snapshot && snapshot.status === SESSION_STATUS.AUTHENTICATED_WITH_SPACE
      ? snapshot.space
      : null
    if (!rules.canEditSpaceContent(space)) {
      this.setData({
        loading: false,
        pageReady: true,
        pageError: '当前空间状态不允许编辑内容',
      })
      return
    }
    if (!hasFrontendQueryPermission(config.module)) {
      this.setData({
        loading: false,
        pageReady: true,
        pageError: `当前账号没有${config.noun}管理权限`,
      })
      return
    }

    const canPublish = rules.canPublishContent(space)
    this.setData({
      pageReady: true,
      canPublish,
      visibilityOptions: rules.buildVisibilityOptions(canPublish),
    })
    try {
      await this.loadForm()
    } catch (error) {
      if (this.pageDisposed) return
      this.setData({
        loading: false,
        pageError: this.errorMessage(error, '内容加载失败，请稍后重试'),
      })
    }
  },

  async loadForm() {
    const kind = this.data.kind
    if (kind === 'chapter') await this.loadChapter()
    else if (kind === 'story') await this.loadStory()
    else if (kind === 'category') await this.loadCategory()
    else if (kind === 'photo') await this.loadPhoto()
    else if (kind === 'anniversary') await this.loadAnniversary()
    if (this.pageDisposed) return
    this.dirty = false
    this.setData({ loading: false })
  },

  async loadChapter() {
    const list = await api.fetchStoryChapters()
    if (this.pageDisposed) return
    const item = this.data.itemId
      ? list.find(record => Number(record.id) === this.data.itemId)
      : null
    if (this.data.itemId && !item) throw new Error('章节不存在或已被删除')
    this.setData({
      form: item ? {
        id: item.id,
        name: item.name || '',
        isVisible: item.isVisible !== false,
      } : emptyForm('chapter'),
    })
  },

  async loadStory() {
    const [chapters, nodes] = await Promise.all([
      api.fetchStoryChapters(),
      api.fetchStoryNodes(),
    ])
    if (this.pageDisposed) return
    const chapterOptions = (Array.isArray(chapters) ? chapters : []).map(chapter => ({
      id: chapter.id,
      name: chapter.name || '未命名章节',
    }))
    const item = this.data.itemId
      ? nodes.find(record => Number(record.id) === this.data.itemId)
      : null
    if (this.data.itemId && !item) throw new Error('故事不存在或已被删除')

    let chapterId = item ? Number(item.chapterId) : parsePositiveId(this.routeQuery.chapterId)
    if (!chapterOptions.some(option => Number(option.id) === chapterId)) {
      chapterId = chapterOptions.length ? Number(chapterOptions[0].id) : 0
    }
    const happened = item ? splitDateTime(item.happenedTime) : { date: '', time: '' }
    const form = item ? {
      id: item.id,
      chapterId,
      title: item.title || '',
      summary: item.summary || '',
      content: item.content || '',
      happenedDate: happened.date,
      happenedTime: happened.time,
      showTime: rules.normalizeShowTime(item.showTime),
      location: item.location || '',
      coverImage: item.coverImage || '',
      tagLabel: item.tagLabel || '',
      isMilestone: item.isMilestone === true,
      visibility: Number(item.visibility) || 0,
      baselineHappenedTime: item.happenedTime || '',
    } : {
      ...emptyForm('story'),
      chapterId,
    }
    this.setData({
      chapterOptions,
      chapterIndex: selectedIndex(chapterOptions, chapterId, 'id'),
      visibilityIndex: selectedIndex(this.data.visibilityOptions, form.visibility, 'value'),
      form,
      blockedReason: chapterOptions.length ? '' : '请先在空间编辑中创建一个故事章节',
    })
  },

  async loadCategory() {
    const list = await api.fetchPhotoCategories()
    if (this.pageDisposed) return
    const item = this.data.itemId
      ? list.find(record => Number(record.id) === this.data.itemId)
      : null
    if (this.data.itemId && !item) throw new Error('相册分类不存在或已被删除')
    this.setData({
      form: item ? {
        id: item.id,
        categoryName: item.categoryName || '',
        remark: item.remark || '',
        isEnabled: item.isEnabled !== false,
      } : emptyForm('category'),
    })
  },

  async findPhoto(id) {
    let current = 1
    let totalPages = 1
    while (current <= totalPages) {
      const result = (await api.fetchPhotoManagePage(current, PHOTO_QUERY_PAGE_SIZE, 0)) || {}
      const records = Array.isArray(result.records) ? result.records : []
      const found = records.find(record => Number(record.id) === Number(id))
      if (found) return found
      const total = Number(result.total) || 0
      totalPages = Math.max(1, Math.ceil(total / PHOTO_QUERY_PAGE_SIZE))
      current += 1
    }
    return null
  },

  async loadPhoto() {
    const categories = await api.fetchPhotoCategories()
    if (this.pageDisposed) return
    const categoryOptions = (Array.isArray(categories) ? categories : []).map(category => ({
      id: category.id,
      categoryName: category.categoryName || '未命名分类',
    }))
    const item = this.data.itemId ? await this.findPhoto(this.data.itemId) : null
    if (this.pageDisposed) return
    if (this.data.itemId && !item) throw new Error('照片不存在或已被删除')

    let categoryId = item ? Number(item.photoCategoryId) : parsePositiveId(this.routeQuery.categoryId)
    if (!categoryOptions.some(option => Number(option.id) === categoryId)) {
      categoryId = categoryOptions.length ? Number(categoryOptions[0].id) : 0
    }
    const taken = item ? splitDateTime(item.takenTime) : { date: '', time: '' }
    // 编辑回填：优先 images 数组，历史单图数据回退为 [url]
    const images = item ? rules.normalizePhotoImages(item) : []
    const form = item ? {
      id: item.id,
      photoCategoryId: categoryId,
      title: item.title || '',
      description: item.description || '',
      images,
      url: images[0] || item.url || '',
      takenDate: taken.date,
      takenTime: taken.time,
      location: item.location || '',
      isCover: item.isCover === true,
      visibility: Number(item.visibility) || 0,
      baselineTakenTime: item.takenTime || '',
    } : {
      ...emptyForm('photo'),
      photoCategoryId: categoryId,
    }
    this.setData({
      categoryOptions,
      categoryIndex: selectedIndex(categoryOptions, categoryId, 'id'),
      visibilityIndex: selectedIndex(this.data.visibilityOptions, form.visibility, 'value'),
      form,
      photoImageCount: images.length,
      photoCanAdd: Math.max(0, MAX_PHOTO_IMAGES - images.length),
      photoUploadingIndex: 0,
      photoUploadTotal: 0,
      photoUploadFailed: [],
      blockedReason: categoryOptions.length ? '' : '请先在空间编辑中创建一个相册分类',
    })
  },

  async loadAnniversary() {
    const list = await api.fetchAnniversaries()
    if (this.pageDisposed) return
    const item = this.data.itemId
      ? list.find(record => Number(record.id) === this.data.itemId)
      : null
    if (this.data.itemId && !item) throw new Error('纪念日不存在或已被删除')
    const form = item ? {
      id: item.id,
      title: item.title || '',
      description: item.description || '',
      anniversaryDate: item.anniversaryDate || '',
      repeatType: Number(item.repeatType) === 0 ? 0 : 1,
      category: item.category || 'other',
      location: item.location || '',
      visibility: Number(item.visibility) || 0,
    } : emptyForm('anniversary')
    this.setData({
      form,
      visibilityIndex: selectedIndex(this.data.visibilityOptions, form.visibility, 'value'),
      anniversaryCategoryIndex: selectedIndex(
        this.data.anniversaryCategoryOptions,
        form.category,
        'value',
      ),
    })
  },

  onRetryPage() {
    this.bootstrap()
  },

  markDirty() {
    this.dirty = true
  },

  onInput(event) {
    const field = String(event.currentTarget.dataset.field || '')
    if (!field) return
    this.setData({ [`form.${field}`]: event.detail.value })
    this.markDirty()
  },

  onSwitchChange(event) {
    const field = String(event.currentTarget.dataset.field || '')
    if (!field) return
    this.setData({ [`form.${field}`]: Boolean(event.detail.value) })
    this.markDirty()
  },

  onDateChange(event) {
    const field = String(event.currentTarget.dataset.field || '')
    if (!field) return
    this.setData({ [`form.${field}`]: event.detail.value })
    this.markDirty()
  },

  onShowTimeChange(event) {
    const value = event.currentTarget.dataset.showTime
    this.setData({ 'form.showTime': value === true || value === 'true' })
    this.markDirty()
  },

  onClearTime(event) {
    const field = String(event.currentTarget.dataset.field || '')
    if (!field) return
    this.setData({ [`form.${field}`]: '' })
    this.markDirty()
  },

  onClearDate(event) {
    const dateField = String(event.currentTarget.dataset.dateField || '')
    const timeField = String(event.currentTarget.dataset.timeField || '')
    if (!dateField || !timeField) return
    this.setData({ [`form.${dateField}`]: '', [`form.${timeField}`]: '' })
    this.markDirty()
  },

  onChapterChange(event) {
    const index = Number(event.detail.value) || 0
    const option = this.data.chapterOptions[index]
    if (!option) return
    this.setData({ chapterIndex: index, 'form.chapterId': option.id })
    this.markDirty()
  },

  onCategoryChange(event) {
    const index = Number(event.detail.value) || 0
    const option = this.data.categoryOptions[index]
    if (!option) return
    this.setData({ categoryIndex: index, 'form.photoCategoryId': option.id })
    this.markDirty()
  },

  onVisibilityChange(event) {
    const index = Number(event.detail.value) || 0
    const option = this.data.visibilityOptions[index]
    if (!option) return
    const error = rules.validateVisibility(option.value, this.data.canPublish)
    if (error) {
      wx.showToast({ title: error, icon: 'none', duration: 2200 })
      return
    }
    this.setData({ visibilityIndex: index, 'form.visibility': option.value })
    this.markDirty()
  },

  onRepeatChange(event) {
    const value = Number(event.detail.value) === 0 ? 0 : 1
    this.setData({ 'form.repeatType': value })
    this.markDirty()
  },

  onAnniversaryCategoryChange(event) {
    const index = Number(event.detail.value) || 0
    const option = this.data.anniversaryCategoryOptions[index]
    if (!option) return
    this.setData({ anniversaryCategoryIndex: index, 'form.category': option.value })
    this.markDirty()
  },

  async onChooseImage() {
    if (this.data.kind === 'photo') {
      await this.choosePhotoImages()
      return
    }
    if (this.data.uploading) return
    this.setData({ uploading: true, formError: '' })
    const upload = (filePath) => {
      if (!filePath) {
        this.setData({ uploading: false })
        return
      }
      api.uploadSpaceImage(filePath).then((url) => {
        if (this.pageDisposed) return
        const field = this.data.kind === 'story' ? 'coverImage' : 'url'
        this.setData({ [`form.${field}`]: url, uploading: false })
        this.markDirty()
        wx.showToast({ title: '图片已上传', icon: 'success' })
      }).catch((error) => {
        if (this.pageDisposed) return
        this.setData({
          uploading: false,
          formError: this.errorMessage(error, '图片上传失败，请稍后重试'),
        })
      })
    }
    const paths = await pickImagePaths(1)
    upload(paths[0] || '')
  },

  /**
   * 相册笔记多图上传：一次最多补满 9 张，逐张上传并回报进度与失败明细。
   * 已上传成功的图片立即写入 form.images，后续某张失败不会影响前面的结果。
   */
  async choosePhotoImages() {
    if (this.data.uploading) return
    const current = Array.isArray(this.data.form.images) ? this.data.form.images.slice() : []
    const remaining = MAX_PHOTO_IMAGES - current.length
    if (remaining <= 0) {
      wx.showToast({ title: `最多上传 ${MAX_PHOTO_IMAGES} 张照片`, icon: 'none' })
      return
    }
    const paths = await pickImagePaths(remaining)
    if (this.pageDisposed || !paths.length) return
    this.setData({
      uploading: true,
      formError: '',
      photoUploadFailed: [],
      photoUploadTotal: paths.length,
      photoUploadingIndex: 0,
    })
    const images = current.slice()
    const failed = []
    for (let index = 0; index < paths.length; index += 1) {
      this.setData({ photoUploadingIndex: index + 1 })
      try {
        const url = await api.uploadSpaceImage(paths[index])
        if (this.pageDisposed) return
        if (!url) throw new Error('图片上传成功，但没有返回可用地址')
        images.push(url)
        this.setData({
          'form.images': images.slice(),
          'form.url': images[0] || '',
          photoImageCount: images.length,
          photoCanAdd: Math.max(0, MAX_PHOTO_IMAGES - images.length),
        })
        // 每张成功即标记为脏数据：中途退出也不会误以为没有改动
        this.markDirty()
      } catch (error) {
        const message = this.errorMessage(error, '图片上传失败，请稍后重试')
        failed.push({ index: index + 1, message })
        this.setData({ photoUploadFailed: failed.map(item => `第 ${item.index} 张：${item.message}`) })
      }
    }
    if (this.pageDisposed) return
    this.setData({
      uploading: false,
      photoUploadingIndex: 0,
      photoUploadTotal: 0,
      formError: failed.length
        ? `${failed.length} 张图片上传失败，可删除后重新添加`
        : this.data.formError,
    })
    if (!failed.length) wx.showToast({ title: '图片已上传', icon: 'success' })
  },

  onClearImage() {
    if (this.data.kind === 'photo') {
      this.removePhotoImage(0, true)
      return
    }
    const field = this.data.kind === 'story' ? 'coverImage' : 'url'
    this.setData({ [`form.${field}`]: '' })
    this.markDirty()
  },

  removePhotoImage(index, all) {
    const images = Array.isArray(this.data.form.images) ? this.data.form.images.slice() : []
    const next = all ? [] : images.filter((item, position) => position !== Number(index))
    this.setData({
      'form.images': next,
      'form.url': next[0] || '',
      photoImageCount: next.length,
      photoCanAdd: Math.max(0, MAX_PHOTO_IMAGES - next.length),
    })
    this.markDirty()
  },

  onRemoveImage(event) {
    if (this.data.uploading) return
    const index = Number(event.currentTarget.dataset.index)
    if (!Number.isInteger(index) || index < 0) return
    this.removePhotoImage(index, false)
  },

  onPreviewImage(event) {
    const images = Array.isArray(this.data.form.images) ? this.data.form.images : []
    if (!images.length) return
    const index = Number(event.currentTarget.dataset.index) || 0
    const current = images[index] || images[0]
    wx.previewImage({ current, urls: images.slice() })
  },

  /** 备用排序入口：长按拖动之外，上移 / 下移按钮同样可以调整顺序（触控无障碍）。 */
  onMoveImage(event) {
    if (this.data.uploading || this.data.imageDragging) return
    const index = Number(event.currentTarget.dataset.index)
    const direction = String(event.currentTarget.dataset.direction || '')
    const images = Array.isArray(this.data.form.images) ? this.data.form.images : []
    if (!Number.isInteger(index) || index < 0 || index >= images.length) return
    const target = direction === 'up' ? index - 1 : index + 1
    if (target < 0 || target >= images.length) return
    this.applyImageOrder(reorderImages(images, index, target))
  },

  applyImageOrder(list) {
    const images = Array.isArray(list) ? list.slice() : []
    this.setData({
      'form.images': images,
      'form.url': images[0] || '',
      imageDragging: false,
      imageDragFrom: -1,
      imageDragTo: -1,
    })
    this.markDirty()
  },

  /** 长按缩略图进入拖动排序；只拖动本笔记内的图片顺序，不影响其他字段。 */
  onImageLongPress(event) {
    if (this.data.imageDragging || this.data.uploading) return
    const images = Array.isArray(this.data.form.images) ? this.data.form.images : []
    if (images.length <= 1) {
      wx.showToast({ title: '至少保留 1 张照片', icon: 'none' })
      return
    }
    const index = Number(event.currentTarget.dataset.index)
    if (!Number.isInteger(index) || index < 0 || index >= images.length) return
    this.imageDragSnapshot = images.slice()
    this.imageDragRects = []
    this.setData({ imageDragging: true, imageDragFrom: index, imageDragTo: index })
    this.measureImageRects()
    if (typeof wx.vibrateShort === 'function') {
      try {
        wx.vibrateShort({ type: 'light' })
      } catch (error) {
        // 部分基础库不支持震动，忽略即可
      }
    }
  },

  measureImageRects() {
    if (typeof wx === 'undefined' || typeof wx.createSelectorQuery !== 'function') return
    try {
      const query = wx.createSelectorQuery().in(this)
      if (!query || typeof query.selectAll !== 'function') return
      const selector = query.selectAll('.image-cell')
      if (!selector || typeof selector.boundingClientRect !== 'function') return
      selector.boundingClientRect((rects) => {
        if (!this.data.imageDragging || !Array.isArray(rects)) return
        this.imageDragRects = rects
      })
      query.exec()
    } catch (error) {
      this.imageDragRects = []
    }
  },

  onImageDragMove(event) {
    if (!this.data.imageDragging) return
    const touch = event.touches && event.touches[0]
    if (!touch) return
    const target = resolveRectIndex(this.imageDragRects, touch.clientX, touch.clientY)
    if (target < 0 || target === Number(this.data.imageDragTo)) return
    const snapshot = this.imageDragSnapshot || []
    const next = reorderImages(snapshot, Number(this.data.imageDragFrom), target)
    this.setData({
      'form.images': next,
      imageDragTo: target,
      'form.url': next[0] || '',
    })
  },

  onImageDragEnd(event) {
    if (!this.data.imageDragging) return
    const snapshot = this.imageDragSnapshot || []
    const touch = event && event.changedTouches && event.changedTouches[0]
    const fallback = Number(this.data.imageDragTo)
    const target = touch
      ? resolveRectIndex(this.imageDragRects, touch.clientX, touch.clientY)
      : fallback
    const from = Number(this.data.imageDragFrom)
    const resolved = target < 0 ? fallback : target
    const next = reorderImages(snapshot, from, resolved)
    this.imageDragSnapshot = null
    this.imageDragRects = []
    this.applyImageOrder(next)
  },

  onImageTouchEnd(event) {
    // touchend / touchcancel 共用：拖拽中先落定顺序并复位 imageDragging，
    // 否则外层 scroll-view 的 scroll-y="{{!imageDragging}}" 会被永久锁死。
    if (!this.data.imageDragging) return
    this.onImageDragEnd(event)
  },

  validateForm(form) {
    const kind = this.data.kind
    if (kind === 'chapter') return rules.validateChapterForm(form)
    if (kind === 'story') return rules.validateNodeForm(form)
    if (kind === 'category') return rules.validateCategoryForm(form)
    if (kind === 'photo') return rules.validatePhotoForm(form)
    if (kind === 'anniversary') return rules.validateAnniversaryForm(form)
    return '无法识别要保存的内容类型'
  },

  buildPayload(form) {
    const kind = this.data.kind
    if (kind === 'chapter') return rules.buildChapterPayload(form)
    if (kind === 'story') return rules.buildNodePayload(form)
    if (kind === 'category') return rules.buildCategoryPayload(form)
    if (kind === 'photo') return rules.buildPhotoPayload(form)
    return rules.buildAnniversaryPayload(form)
  },

  saveRequest(payload) {
    const kind = this.data.kind
    if (kind === 'chapter') return api.saveStoryChapter(payload)
    if (kind === 'story') return api.saveStoryNode(payload)
    if (kind === 'category') return api.savePhotoCategory(payload)
    if (kind === 'photo') return api.savePhoto(payload)
    return api.saveAnniversary(payload)
  },

  async onSave() {
    if (this.data.saving || this.data.uploading || this.data.blockedReason) return
    // 兜底：拖拽期间若仍触发保存，先复位拖拽态，避免 scroll-y="{{!imageDragging}}" 被锁死。
    // 此时 form.images 已是 onImageDragMove 实时调整后的顺序，直接保存即可。
    this.resetImageDragState()
    const needsVisibility = ['story', 'photo', 'anniversary'].includes(this.data.kind)
    const form = {
      ...this.data.form,
      canPublish: this.data.canPublish,
    }
    const validationError = this.validateForm(form)
    if (validationError) {
      this.setData({ formError: validationError })
      return
    }
    if (needsVisibility) {
      const visibilityError = rules.validateVisibility(form.visibility, this.data.canPublish)
      if (visibilityError) {
        this.setData({ formError: visibilityError })
        return
      }
    }

    this.setData({ saving: true, formError: '' })
    try {
      const result = await this.saveRequest(this.buildPayload(form))
      if (this.pageDisposed) return
      this.dirty = false
      this.setData({ saving: false })
      wx.showToast({ title: saveToast(this.data.kind, result), icon: 'success' })
      this.leavePage()
    } catch (error) {
      if (this.pageDisposed) return
      if (rules.isContentConflict(error)) {
        sessionState.refreshAfterSpaceChange('space-content-editor:conflict')
          .catch(() => undefined)
      }
      this.setData({
        saving: false,
        formError: this.errorMessage(error, '保存失败，请稍后重试'),
      })
    }
  },

  async onNavBack() {
    if (this.data.saving || this.navConfirming) return
    if (this.data.uploading) {
      wx.showToast({ title: '图片正在上传，请稍候', icon: 'none' })
      return
    }
    if (!this.dirty) {
      this.leavePage()
      return
    }
    this.navConfirming = true
    const confirmed = await confirmDiscard()
    this.navConfirming = false
    if (confirmed && !this.pageDisposed) this.leavePage()
  },

  leavePage() {
    if (readPageDepth() > 1) {
      wx.navigateBack({
        delta: 1,
        fail: () => wx.reLaunch({ url: SPACE_STUDIO_ROUTE }),
      })
      return
    }
    wx.reLaunch({ url: SPACE_STUDIO_ROUTE })
  },

  errorMessage(error, fallback) {
    return rules.buildContentErrorMessage(error, fallback)
  },
})
