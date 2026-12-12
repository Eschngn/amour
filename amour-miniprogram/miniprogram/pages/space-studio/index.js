/**
 * 空间内容编辑工作台（小程序）。
 *
 * 一个页面承载首页 / 故事 / 留言 / 相册 / 纪念日五类编辑能力：
 * - 页面访问级别为 SPACE：由 guardPageReady 复用统一会话检查，深链 / 分享同样受控；
 * - 栏目按 frontend:<module>:query 权限过滤，首页沿用 Web 现有做法（有效成员即可）；
 * - 所有写操作只调用后端已存在接口，目标空间由服务端按登录态推导；
 * - 等待绑定（status=0）允许创建者提前布置私密内容；显式公开必须在 status=1 时由服务端放行；
 * - 空间状态变化 / 权限冲突时刷新全局状态，不在本地伪造结果。
 */
const { guardPageReady } = require('../../utils/access-control')
const { withPageViewTracking } = require('../../utils/page-view-lifecycle')
const { hasFrontendQueryPermission } = require('../../utils/auth')
const sessionState = require('../../utils/session-state')
const { SESSION_STATUS, PROFILE_ROUTE } = require('../../utils/session-constants')
const api = require('../../utils/space-content-api')
const rules = require('../../utils/space-content-rules')

const MESSAGE_PAGE_SIZE = 8
const PHOTO_PAGE_SIZE = 10
const SPACE_CONTENT_EDITOR_ROUTE = '/pages/space-content-editor/index'
// 松手落位动画时长（毫秒），与 index.less 中 .is-drag-landing 的过渡时长保持一致。
const DRAG_LANDING_DURATION = 200

const EMPTY_HOME_FORM = {
  spaceName: '',
  description: '',
  loveDate: '',
  boyName: '',
  girlName: '',
  heroPhoto1: '',
  heroPhoto2: '',
  coverImage: '',
}

function formatDateTime(value, showTime) {
  return rules.formatContentDateTime(value, showTime)
}

function initials(name) {
  const text = String(name || '').trim()
  return text ? text.slice(0, 1).toUpperCase() : '恋'
}

function confirmModal(title, content, confirmText) {
  return new Promise((resolve) => {
    wx.showModal({
      title,
      content,
      confirmText: confirmText || '确定',
      cancelText: '取消',
      confirmColor: '#b85060',
      success: result => resolve(Boolean(result && result.confirm)),
      fail: () => resolve(false),
    })
  })
}

function firstTouch(event) {
  const touches = event && (event.touches && event.touches.length
    ? event.touches
    : event.changedTouches)
  return touches && touches.length ? touches[0] : null
}

function reorderList(list, from, to) {
  const source = Array.isArray(list) ? list.slice() : []
  const start = Number(from)
  const end = Number(to)
  if (!Number.isInteger(start) || !Number.isInteger(end)) return source
  if (start < 0 || start >= source.length || end < 0 || end >= source.length) return source
  const [item] = source.splice(start, 1)
  source.splice(end, 0, item)
  return source
}

Page(withPageViewTracking({
  data: {
    /* 会话 / 页面状态 */
    loading: true,
    pageReady: false,
    pageError: '',
    space: null,
    spaceName: '',
    canEditContent: false,
    canPublish: false,
    editBlockedReason: '',
    tabs: [],
    activeTab: '',
    draftDirty: false,
    feedback: null,
    visibilityOptions: [],
    swipeKey: '',
    dragging: false,
    dragKind: '',
    dragItemId: 0,
    dragFromIndex: -1,
    dragToIndex: -1,
    dragListSnapshot: null,
    /* 拖动排序纯视觉状态：列表数据在拖动过程中不重排，只按行写位移与类名，
       松手落位后才写回新顺序，避免实时重排带来的跳变与闪烁。 */
    dragRowStyles: [],
    dragRowClasses: [],
    sortSaving: false,
    deleting: false,
    /* 删除/排序失败的操作类错误：anchor 标记属于哪个列表，展示在对应列表正下方，
       与加载失败错误分开，避免误挂出"重新加载"按钮。 */
    actionError: null,

    /* 公开审核：默认只展示一行摘要，展开后再看驳回原因与详情 */
    review: null,
    reviewLoading: false,
    reviewError: '',
    reviewExpanded: false,
    reviewSummary: '',
    reviewNeedsAttention: false,
    resubmitting: false,

    /* 首页 */
    homeLoading: true,
    homeError: '',
    homeSaving: false,
    homeLoaded: false,
    homeForm: { ...EMPTY_HOME_FORM },
    homeUploadingField: '',
    /** 首页保存成功但全局空间状态刷新失败：只提示并允许重试同步，不重复提交保存 */
    homeSyncError: '',
    homeSyncing: false,
    /** 空间封面照片：独立于首页表单单独保存（只写 couple_space.cover_image） */
    coverSaving: false,
    coverError: '',
    /** 封面草稿与服务端已确认值是否不同，决定「保存封面」是否可点 */
    coverDirty: false,

    /* 故事 */
    storyLoading: true,
    storyError: '',
    chapters: [],
    nodes: [],
    visibleNodes: [],
    chapterOptions: [{ id: 0, name: '全部章节' }],
    chapterFilterIndex: 0,
    chapterFilterId: 0,

    /* 相册 */
    photoLoading: true,
    photoError: '',
    photoCategories: [],
    photoFilterOptions: [{ id: 0, categoryName: '全部分类' }],
    photoFilterIndex: 0,
    photoFilterId: 0,
    photos: [],
    photoCurrent: 1,
    photoTotal: 0,
    photoTotalPages: 1,
    photoSize: PHOTO_PAGE_SIZE,

    /* 纪念日 */
    anniversaryLoading: true,
    anniversaryError: '',
    anniversaries: [],

    /* 留言 */
    messageLoading: true,
    messageError: '',
    messages: [],
    messageCurrent: 1,
    messageTotal: 0,
    messageTotalPages: 1,
    messageSize: MESSAGE_PAGE_SIZE,
    messageDraft: '',
    messageDraftLength: 0,
    publishing: false,
    replyTargetId: '',
    replyDraft: '',
    replyDraftLength: 0,
    replying: false,
    messageActionError: '',
  },

  onLoad(query) {
    this.pageDisposed = false
    this.requestedTab = query && typeof query.tab === 'string' ? query.tab : ''
    this.loadedTabs = {}
    this.loadedSpaceId = null
    this.homeBaselineForm = { ...EMPTY_HOME_FORM }
    this.reviewRequestSeq = 0
    this.photoPageSeq = 0
    this.messagePageSeq = 0
    this.draftDirty = false
    this.editorOpen = false
    this.touchStartX = 0
    this.touchStartY = 0
    this.touchAxis = ''
    this.suppressTapUntil = 0
    this.dragStartY = 0
    this.dragRects = []
    this.dragRowHeight = 88
    this.bootstrap()
    this.unsubscribe = sessionState.subscribe(snapshot => this.applySession(snapshot))
  },

  async onShow() {
    if (!this.pageReady) return
    let refreshTask = null
    if (this.editorOpen) {
      this.editorOpen = false
      const key = this.data.activeTab
      if (key) {
        delete this.loadedTabs[key]
        // 返回时静默刷新当前栏目：保留列表内容，滚动容器与位置保持不动。
        refreshTask = Promise.all([this.loadTab(key, { silent: true }), this.loadReview()])
      }
    }
    // 从图片选择 / 其它页面返回时重新对齐空间状态；不重复拉取已加载的列表。
    const snapshot = sessionState.getSnapshot()
    if (snapshot.status !== SESSION_STATUS.LOADING) this.applySession(snapshot)
    if (refreshTask) await refreshTask
  },

  onUnload() {
    this.pageDisposed = true
    if (typeof this.unsubscribe === 'function') this.unsubscribe()
    this.unsubscribe = undefined
    if (this.dragLandingTimer) {
      clearTimeout(this.dragLandingTimer)
      this.dragLandingTimer = null
    }
  },

  /* ===================== 状态与导航 ===================== */

  async bootstrap() {
    this.setData({ loading: true, pageError: '' })
    const allowed = await guardPageReady('pages/space-studio/index', { silent: true })
    if (this.pageDisposed) return
    if (!allowed) return
    const snapshot = await sessionState.ensureSessionReady().catch(() => sessionState.getSnapshot())
    if (this.pageDisposed) return
    this.pageReady = true
    this.applySession(snapshot)
  },

  async onRetryPage() {
    this.setData({ loading: true, pageError: '' })
    const snapshot = await sessionState.refreshSession({ force: true, reason: 'space-studio:retry' })
      .catch(() => sessionState.getSnapshot())
    if (this.pageDisposed) return
    this.applySession(snapshot)
  },

  /**
   * 应用会话快照。
   *
   * 只在这里决定栏目可见性、可编辑性与是否重新加载，避免各模块重复判断状态。
   */
  applySession(snapshot) {
    if (!snapshot || this.pageDisposed) return
    if (snapshot.status === SESSION_STATUS.LOADING) {
      this.setData({ loading: true })
      return
    }
    // 守卫尚未确认访问资格前不渲染受限内容，避免无空间用户先看到编辑界面再被踢走。
    if (!this.pageReady) return
    const hasSpace = snapshot.status === SESSION_STATUS.AUTHENTICATED_WITH_SPACE
    const space = hasSpace ? (snapshot.space || null) : null
    const tabs = rules.resolveContentTabs(hasFrontendQueryPermission)
    // 首次进入用 URL 指定的栏目；之后状态刷新必须保留用户当前所在栏目。
    const requested = this.data.activeTab || this.requestedTab
    const activeTab = rules.resolveActiveContentTab(requested, tabs)
    const canEditContent = rules.canEditSpaceContent(space)
    const canPublish = rules.canPublishContent(space)
    const visibilityOptions = rules.buildVisibilityOptions(canPublish)
    let editBlockedReason = ''
    if (!hasSpace) {
      editBlockedReason = '当前没有可编辑的情侣空间'
    } else if (!canEditContent) {
      editBlockedReason = '当前空间状态不允许编辑内容。冻结或归档需要先恢复；解绑或销毁后请重新创建空间。'
    } else if (!tabs.length) {
      editBlockedReason = '当前账号没有可用的内容管理权限'
    }
    const pageError = snapshot.status === SESSION_STATUS.ERROR
      ? (snapshot.spaceError || snapshot.authError || '情侣空间状态暂时无法确认')
      : ''

    const patch = {
      loading: false,
      pageReady: true,
      pageError,
      space,
      spaceName: space && typeof space.spaceName === 'string' ? space.spaceName : '',
      canEditContent,
      canPublish,
      editBlockedReason,
      tabs,
      activeTab,
      visibilityOptions,
    }
    this.setData(patch)

    if (!canEditContent || !activeTab) return

    const spaceId = space && space.spaceId
    if (spaceId !== this.loadedSpaceId) {
      // 切换空间：丢弃旧空间的列表与草稿，重新加载当前栏目与审核状态。
      this.loadedSpaceId = spaceId
      this.loadedTabs = {}
      this.draftDirty = false
      // 让旧空间在途的审核状态响应失效，避免覆盖新空间。
      this.reviewRequestSeq += 1
      this.setData({
        draftDirty: false,
        feedback: null,
        review: null,
        reviewError: '',
        reviewExpanded: false,
        reviewSummary: '',
        reviewNeedsAttention: false,
        homeSyncError: '',
      })
      this.loadReview()
      this.loadTab(activeTab)
      return
    }
    if (!this.loadedTabs[activeTab]) this.loadTab(activeTab)
  },

  loadTab(tab, options) {
    if (this.pageDisposed) return Promise.resolve()
    const key = String(tab || '')
    if (!key || this.loadedTabs[key]) return Promise.resolve()
    this.loadedTabs[key] = true
    if (key === 'home') {
      return this.loadHome()
    } else if (key === 'story') {
      return this.loadStory(options)
    } else if (key === 'photo') {
      return this.loadPhoto(options)
    } else if (key === 'anniversary') {
      return this.loadAnniversary(options)
    } else if (key === 'message') {
      return this.loadMessages(1)
    }
    return Promise.resolve()
  },

  onSwitchTab(event) {
    const key = String(event.currentTarget.dataset.key || '')
    if (!key || key === this.data.activeTab) return
    if (!rules.isContentTabAllowed(key, this.data.tabs)) return
    if (this.draftDirty) {
      wx.showModal({
        title: '放弃未保存的修改？',
        content: '切换栏目会丢失当前未保存的修改。',
        confirmText: '放弃切换',
        cancelText: '继续编辑',
        confirmColor: '#b85060',
        success: (result) => {
          if (result && result.confirm) this.activateTab(key)
        },
      })
      return
    }
    this.activateTab(key)
  },

  activateTab(key) {
    if (this.pageDisposed) return
    const hadDraft = this.draftDirty
    const wasHome = this.data.activeTab === 'home'
    this.draftDirty = false
    const patch = {
      activeTab: key,
      draftDirty: false,
      feedback: null,
      swipeKey: '',
      replyTargetId: '',
      replyDraft: '',
      replyDraftLength: 0,
    }
    if (hadDraft && (key === 'home' || wasHome) && this.homeBaselineForm) {
      // 用户确认放弃草稿后，首页内联表单恢复到最近一次服务端确认的内容。
      patch.homeForm = { ...this.homeBaselineForm }
      patch.homeError = ''
    }
    this.setData(patch)
    this.loadTab(key)
  },

  onNavBack() {
    if (this.navConfirming) return
    if (!this.draftDirty) {
      this.leavePage()
      return
    }
    this.navConfirming = true
    wx.showModal({
      title: '放弃未保存的修改？',
      content: '返回后当前未保存的修改不会保留。',
      // showModal 的按钮文案最多 4 个字符，超长会导致返回确认无法回调。
      confirmText: '放弃返回',
      cancelText: '继续编辑',
      confirmColor: '#b85060',
      success: (result) => {
        this.navConfirming = false
        if (result && result.confirm) this.leavePage()
      },
      fail: () => { this.navConfirming = false },
    })
  },

  /** 有上一页时保留页面栈返回；栈底或返回失败时兜底到「我的」。 */
  leavePage() {
    if (this.pageDisposed) return
    wx.navigateBack({
      delta: 1,
      fail: () => {
        if (!this.pageDisposed) wx.reLaunch({ url: PROFILE_ROUTE })
      },
    })
  },

  markDirty() {
    this.draftDirty = true
    if (!this.data.draftDirty) this.setData({ draftDirty: true })
  },

  clearDraft() {
    this.draftDirty = false
    if (this.data.draftDirty) this.setData({ draftDirty: false })
  },

  showFeedback(kind, message) {
    if (!message) return
    this.setData({ feedback: { kind, message, id: Date.now() } })
  },

  onCloseFeedback() {
    this.setData({ feedback: null })
  },

  /** 统一错误提示：冲突类错误强制刷新空间状态。 */
  handleContentError(error, fallback) {
    const message = rules.buildContentErrorMessage(error, fallback)
    if (rules.isContentConflict(error)) {
      sessionState.refreshAfterSpaceChange('space-studio:content-conflict')
        .then(snapshot => this.applySession(snapshot))
        .catch(() => undefined)
    }
    return message
  },

  /* ===================== 公开审核 ===================== */

  async loadReview() {
    const requestId = ++this.reviewRequestSeq
    this.setData({ reviewLoading: true, reviewError: '' })
    try {
      const review = await api.fetchSpaceReviewStatus()
      if (this.pageDisposed || requestId !== this.reviewRequestSeq) return
      const summary = rules.describeReview(review)
      this.setData({
        reviewLoading: false,
        review,
        reviewSummary: summary.summary,
        reviewNeedsAttention: summary.needsAttention,
      })
    } catch (error) {
      if (this.pageDisposed || requestId !== this.reviewRequestSeq) return
      this.setData({
        reviewLoading: false,
        reviewError: this.handleContentError(error, '公开审核状态加载失败，请稍后重试'),
      })
    }
  },

  onRetryReview() {
    this.loadReview()
  },

  /** 审核摘要展开 / 收起：详细原因按需查看，待审核与驳回状态始终在摘要中可见。 */
  onToggleReview() {
    this.setData({ reviewExpanded: !this.data.reviewExpanded })
  },

  async onResubmitReview() {
    if (this.data.resubmitting) return
    if (!this.data.review || this.data.review.canResubmit !== true) return
    // 使旧的审核状态查询失效，避免它在新结果之后覆盖界面。
    this.reviewRequestSeq += 1
    this.setData({ resubmitting: true, reviewLoading: false, reviewError: '' })
    try {
      const review = await api.resubmitSpaceReview()
      if (this.pageDisposed) return
      const summary = rules.describeReview(review)
      this.setData({
        resubmitting: false,
        review,
        reviewSummary: summary.summary,
        reviewNeedsAttention: summary.needsAttention,
      })
      const message = (review && (review.reviewMessage || review.message))
        || '已重新提交公开审核'
      this.showFeedback(review && review.changed === false ? 'stale' : 'success', message)
    } catch (error) {
      if (this.pageDisposed) return
      this.setData({
        resubmitting: false,
        reviewError: this.handleContentError(error, '重新提交审核失败，请稍后重试'),
      })
    }
  },

  /* ===================== 通用表单输入 ===================== */

  onFormInput(event) {
    const dataset = event.currentTarget.dataset || {}
    const form = String(dataset.form || '')
    const field = String(dataset.field || '')
    if (!form || !field) return
    this.setData({ [`${form}.${field}`]: event.detail.value })
    this.markDirty()
  },

  onFormSwitch(event) {
    const dataset = event.currentTarget.dataset || {}
    const form = String(dataset.form || '')
    const field = String(dataset.field || '')
    if (!form || !field) return
    this.setData({ [`${form}.${field}`]: Boolean(event.detail.value) })
    this.markDirty()
  },

  onFormDateTimeChange(event) {
    const dataset = event.currentTarget.dataset || {}
    const form = String(dataset.form || '')
    const field = String(dataset.field || '')
    if (!form || !field) return
    this.setData({ [`${form}.${field}`]: event.detail.value })
    this.markDirty()
  },

  /** 选择并按现有 /space/media/upload 上传图片，成功后写入真实 URL。 */
  onChooseImage(event) {
    const dataset = event.currentTarget.dataset || {}
    const form = String(dataset.form || '')
    const field = String(dataset.field || '')
    if (!form || !field) return
    const uploadingKey = dataset.uploading || ''
    // 同一字段上传期间不再重复唤起选择 / 上传，避免写入旧地址或重复提交。
    if (uploadingKey && this.data[uploadingKey]) return
    const handleFile = async (filePath) => {
      if (!filePath) return
      if (uploadingKey) this.setData({ [uploadingKey]: true })
      try {
        const url = await api.uploadSpaceImage(filePath)
        if (this.pageDisposed) return
        this.setData({ [`${form}.${field}`]: url }, () => this.syncCoverDirty())
        this.markDirty()
        wx.showToast({ title: '图片已上传', icon: 'success' })
      } catch (error) {
        if (this.pageDisposed) return
        wx.showToast({
          title: this.handleContentError(error, '图片上传失败，请稍后重试'),
          icon: 'none',
          duration: 2400,
        })
      } finally {
        if (uploadingKey && !this.pageDisposed) this.setData({ [uploadingKey]: false })
      }
    }

    if (typeof wx.chooseMedia === 'function') {
      wx.chooseMedia({
        count: 1,
        mediaType: ['image'],
        sourceType: ['album', 'camera'],
        success: (result) => {
          const file = result && result.tempFiles && result.tempFiles[0]
          handleFile(file && file.tempFilePath)
        },
      })
      return
    }
    if (typeof wx.chooseImage === 'function') {
      wx.chooseImage({
        count: 1,
        success: (result) => {
          const list = result && result.tempFilePaths
          handleFile(Array.isArray(list) ? list[0] : '')
        },
      })
      return
    }
    wx.showToast({ title: '当前环境不支持选择图片', icon: 'none' })
  },

  onClearImage(event) {
    const dataset = event.currentTarget.dataset || {}
    const form = String(dataset.form || '')
    const field = String(dataset.field || '')
    if (!form || !field) return
    this.setData({ [`${form}.${field}`]: '' }, () => this.syncCoverDirty())
    this.markDirty()
  },

  /* ===================== 首页 ===================== */

  async loadHome() {
    this.setData({ homeLoading: true, homeError: '' })
    try {
      const home = await api.querySpaceHome()
      if (this.pageDisposed) return
      const form = rules.buildHomeForm(home)
      this.homeBaselineForm = { ...form }
      this.setData({
        homeLoading: false,
        homeLoaded: true,
        homeForm: form,
      }, () => this.syncCoverDirty())
      this.clearDraft()
    } catch (error) {
      if (this.pageDisposed) return
      this.setData({
        homeLoading: false,
        homeError: this.handleContentError(error, '空间首页加载失败，请稍后重试'),
      })
    }
  },

  onRetryHome() {
    if (!this.draftDirty) {
      this.loadHome()
      return
    }
    confirmModal('放弃未保存的修改？', '重新加载会恢复为上次保存的首页内容。', '重新加载').then((confirmed) => {
      if (confirmed) this.loadHome()
    })
  },

  /**
   * 封面草稿是否与已确认值不同。
   *
   * `homeBaselineForm.coverImage` 只在 loadHome / 保存成功后更新，
   * 因此这里比较的是「用户刚选的封面」与「服务端已有封面」。
   */
  syncCoverDirty() {
    const current = String((this.data.homeForm && this.data.homeForm.coverImage) || '').trim()
    const baseline = String((this.homeBaselineForm && this.homeBaselineForm.coverImage) || '').trim()
    const dirty = current !== baseline
    if (this.data.coverDirty !== dirty) this.setData({ coverDirty: dirty })
  },

  /**
   * 单独保存空间封面照片。
   *
   * 不复用 onSaveHome：首页保存会把空间名称 / 简介 / 恋爱开始时间一并覆盖，
   * 而换封面不应顺带提交用户还没改完的其它字段。这里只调
   * POST /space/home/cover/save，传空字符串表示清除封面。
   */
  async onSaveCover() {
    if (!this.data.canEditContent || this.data.coverSaving) return
    if (this.data.homeUploadingField === 'coverImage') {
      this.setData({ coverError: '封面正在上传，请等上传完成后再保存' })
      return
    }
    if (!this.data.coverDirty) return
    const coverImage = String((this.data.homeForm && this.data.homeForm.coverImage) || '').trim()
    this.setData({ coverSaving: true, coverError: '' })
    try {
      const result = await api.saveSpaceCover({ coverImage })
      if (this.pageDisposed) return
      const saved = String((result && result.coverImage) || '').trim()
      this.homeBaselineForm = { ...(this.homeBaselineForm || {}), coverImage: saved }
      // 保存成功后同步全局空间状态（封面也出现在 SpaceStatusVO 中）；
      // 同步失败只提示，不把已成功的保存说成失败，也不重发保存。
      this.syncCoverStateAfterSave()
      this.setData({
        coverSaving: false,
        coverError: '',
        'homeForm.coverImage': saved,
        coverDirty: false,
      })
      const pendingReview = Boolean(result && (
        result.reviewStatus === 'PENDING'
        || result.reviewPending === true
      ))
      wx.showToast({ title: pendingReview ? '封面已提交审核' : '封面已保存', icon: 'success' })
    } catch (error) {
      if (this.pageDisposed) return
      this.setData({
        coverSaving: false,
        coverError: this.handleContentError(error, '封面保存失败，请稍后重试'),
      })
    }
  },

  /**
   * 封面保存成功后的全局状态同步。
   *
   * 与写请求严格分开：只刷新 /space/status，失败时提示可重试，
   * 绝不重复提交 /space/home/cover/save。
   */
  async syncCoverStateAfterSave() {
    try {
      await sessionState.refreshAfterSpaceChange('space-studio:cover-saved')
    } catch (error) {
      if (this.pageDisposed) return
      this.setData({ homeSyncError: '封面已保存，状态同步失败' })
    }
  },

  async onSaveHome() {
    if (!this.data.canEditContent || this.data.homeSaving) return
    // 上传期间保存会把旧地址写回服务端，这里直接阻止并提示等待。
    if (this.data.homeUploadingField) {
      this.setData({ homeError: '图片正在上传，请等上传完成后再保存' })
      return
    }
    // 封面不在首页保存的 payload 里，保存首页会把封面草稿还原成服务端值，这里先拦住。
    if (this.data.coverDirty) {
      this.setData({ homeError: '封面照片有未保存的修改，请先点「保存封面」' })
      return
    }
    const validationError = rules.validateHomeForm(this.data.homeForm)
    if (validationError) {
      this.setData({ homeError: validationError })
      return
    }
    this.setData({ homeSaving: true, homeError: '', homeSyncError: '' })
    try {
      const result = await api.saveSpaceHome(
        rules.buildHomePayload(this.data.homeForm),
      )
      if (this.pageDisposed) return
      const nextForm = rules.buildHomeForm(result)
      this.homeBaselineForm = { ...nextForm }
      this.setData({
        homeSaving: false,
        homeForm: nextForm,
        feedback: null,
      }, () => this.syncCoverDirty())
      this.clearDraft()
      // 与其他内容编辑页保持一致：轻提示反馈后立即返回上一级，不阻塞用户操作。
      const pendingReview = Boolean(result && (
        result.reviewStatus === 'PENDING'
        || result.reviewPending === true
      ))
      // 空间名称 / 简介变化会影响全局空间上下文：刷新失败单独提示，不误报保存失败。
      this.syncHomeStateAfterSave()
      wx.showToast({
        title: pendingReview ? '已提交审核' : '首页已保存',
        icon: 'success',
      })
      this.leavePage()
    } catch (error) {
      if (this.pageDisposed) return
      this.setData({
        homeSaving: false,
        homeError: this.handleContentError(error, '空间首页保存失败，请稍后重试'),
      })
    }
  },

  /**
   * 首页保存成功后的全局状态同步。
   *
   * 与保存写请求严格分开：失败只提示「已保存，状态同步失败」并提供重试，
   * 绝不把已成功的保存说成失败，也不要求用户重新提交 /space/home/save。
   */
  async syncHomeStateAfterSave() {
    if (this.data.homeSyncing) return
    this.setData({ homeSyncing: true })
    try {
      const snapshot = await sessionState.refreshAfterSpaceChange('space-studio:home-saved')
      if (this.pageDisposed) return
      if (!snapshot || snapshot.status === SESSION_STATUS.ERROR) {
        this.setData({ homeSyncing: false, homeSyncError: '已保存，状态同步失败' })
        return
      }
      this.setData({ homeSyncing: false, homeSyncError: '' })
      this.applySession(snapshot)
    } catch (error) {
      if (this.pageDisposed) return
      this.setData({ homeSyncing: false, homeSyncError: '已保存，状态同步失败' })
    }
  },

  /** 只重试状态同步，不重新提交首页保存。 */
  async onRetryHomeSync() {
    if (this.data.homeSyncing) return
    this.setData({ homeSyncError: '', homeSyncing: true })
    try {
      const snapshot = await sessionState.refreshAfterSpaceChange('space-studio:home-sync-retry')
      if (this.pageDisposed) return
      if (!snapshot || snapshot.status === SESSION_STATUS.ERROR) {
        this.setData({ homeSyncing: false, homeSyncError: '已保存，状态同步失败' })
        return
      }
      this.setData({ homeSyncing: false })
      wx.showToast({ title: '状态已同步', icon: 'success', duration: 1200 })
      this.applySession(snapshot)
    } catch (error) {
      if (this.pageDisposed) return
      this.setData({ homeSyncing: false, homeSyncError: '已保存，状态同步失败' })
    }
  },

  /* ===================== 故事 ===================== */

  async loadStory(options) {
    const silent = Boolean(options && options.silent)
    this.setData(silent
      ? { storyError: '', actionError: null }
      : { storyLoading: true, storyError: '', actionError: null })
    try {
      const [chapters, nodes] = await Promise.all([
        api.fetchStoryChapters(),
        api.fetchStoryNodes(),
      ])
      if (this.pageDisposed) return
      const decoratedChapters = chapters.map(chapter => ({
        ...chapter,
        nodeCount: Number(chapter.nodeCount) || 0,
        statusText: chapter.isVisible === false ? '隐藏' : '展示中',
      }))
      const decoratedNodes = nodes.map(node => ({
        ...node,
        happenedText: formatDateTime(node.happenedTime, node.showTime),
        visibilityText: rules.visibilityLabel(node.visibility),
        reviewText: rules.reviewStatusLabel(node.reviewStatus),
        milestoneText: node.isMilestone === true ? '里程碑' : '',
      }))
      const chapterOptions = [{ id: 0, name: '全部章节' }].concat(
        decoratedChapters.map(chapter => ({ id: chapter.id, name: chapter.name || '未命名章节' })),
      )
      const existingIndex = chapterOptions.findIndex(
        option => Number(option.id) === Number(this.data.chapterFilterId),
      )
      const filterIndex = existingIndex >= 0 ? existingIndex : 0
      this.setData({
        storyLoading: false,
        chapters: decoratedChapters,
        nodes: decoratedNodes,
        chapterOptions,
        chapterFilterIndex: filterIndex,
      })
      this.applyChapterFilter(filterIndex)
    } catch (error) {
      if (this.pageDisposed) return
      const message = this.handleContentError(error, '故事内容加载失败，请稍后重试')
      if (silent && this.data.chapters.length) {
        // 静默刷新失败：保留当前列表与滚动位置，不用错误态替换内容。
        console.warn('故事内容静默刷新失败', message)
        this.setData({ storyLoading: false })
        return
      }
      this.setData({ storyLoading: false, storyError: message })
    }
  },

  onRetryStory() {
    this.loadStory()
  },

  applyChapterFilter(index) {
    const options = this.data.chapterOptions || []
    const safeIndex = Math.min(Math.max(0, Number(index) || 0), Math.max(0, options.length - 1))
    const option = options[safeIndex] || { id: 0 }
    const filterId = Number(option.id) || 0
    const visibleNodes = filterId
      ? (this.data.nodes || []).filter(node => Number(node.chapterId) === filterId)
      : (this.data.nodes || []).slice()
    this.setData({
      chapterFilterIndex: safeIndex,
      chapterFilterId: filterId,
      visibleNodes,
    })
  },

  onChapterFilterChange(event) {
    this.applyChapterFilter(Number(event.detail.value) || 0)
  },

  openEditor(kind, extra) {
    if (!kind || this.data.sortSaving || this.data.deleting) return
    const parts = [`kind=${encodeURIComponent(kind)}`]
    if (extra && extra.id) parts.push(`id=${encodeURIComponent(extra.id)}`)
    if (extra && extra.chapterId) {
      parts.push(`chapterId=${encodeURIComponent(extra.chapterId)}`)
    }
    if (extra && extra.categoryId) {
      parts.push(`categoryId=${encodeURIComponent(extra.categoryId)}`)
    }
    this.editorOpen = true
    wx.navigateTo({
      url: `${SPACE_CONTENT_EDITOR_ROUTE}?${parts.join('&')}`,
      fail: () => {
        this.editorOpen = false
      },
    })
  },

  onNewChapter() {
    this.openEditor('chapter')
  },

  onNewNode() {
    if (!(this.data.chapters || []).length) {
      wx.showToast({ title: '请先创建章节', icon: 'none', duration: 2200 })
      return
    }
    this.openEditor('story', { chapterId: this.data.chapterFilterId })
  },

  onNewCategory() {
    this.openEditor('category')
  },

  onNewPhoto() {
    if (!(this.data.photoCategories || []).length) {
      wx.showToast({ title: '请先创建一个相册分类', icon: 'none', duration: 2200 })
      return
    }
    this.openEditor('photo', { categoryId: this.data.photoFilterId })
  },

  onNewAnniversary() {
    this.openEditor('anniversary')
  },

  onOpenItem(event) {
    if (this.data.dragging || this.data.sortSaving || this.data.deleting) return
    if (Date.now() < this.suppressTapUntil) return
    if (this.data.swipeKey) {
      this.setData({ swipeKey: '' })
      return
    }
    const dataset = event.currentTarget.dataset || {}
    const kind = String(dataset.kind || '')
    const id = Number(dataset.id)
    if (!kind || !id) return
    this.openEditor(kind, { id })
  },

  onRowTouchStart(event) {
    if (this.data.dragging || this.data.sortSaving) return
    const touch = firstTouch(event)
    if (!touch) return
    this.touchStartX = Number(touch.clientX) || 0
    this.touchStartY = Number(touch.clientY) || 0
    this.touchAxis = ''
  },

  onRowTouchMove(event) {
    if (this.data.dragging) {
      this.onDragMove(event)
      return
    }
    if (this.data.sortSaving) return
    const touch = firstTouch(event)
    if (!touch) return
    const deltaX = (Number(touch.clientX) || 0) - this.touchStartX
    const deltaY = (Number(touch.clientY) || 0) - this.touchStartY
    if (!this.touchAxis) {
      if (Math.max(Math.abs(deltaX), Math.abs(deltaY)) < 10) return
      this.touchAxis = Math.abs(deltaX) > Math.abs(deltaY) ? 'x' : 'y'
    }
    if (this.touchAxis !== 'x') return
    this.suppressTapUntil = Date.now() + 300
    const dataset = event.currentTarget.dataset || {}
    const kind = String(dataset.kind || '')
    const id = Number(dataset.id)
    if (!kind || !id) return
    const key = `${kind}:${id}`
    if (deltaX < -48) {
      if (this.data.swipeKey !== key) this.setData({ swipeKey: key })
    } else if (deltaX > 24 && this.data.swipeKey === key) {
      this.setData({ swipeKey: '' })
    }
  },

  onRowTouchEnd(event) {
    if (this.data.dragging) {
      this.touchAxis = ''
      return this.onDragEnd(event)
    }
    if (this.touchAxis === 'x') this.suppressTapUntil = Date.now() + 300
    this.touchAxis = ''
  },

  /** 长按整条记录即可进入拖动排序，不再依赖右侧手柄。 */
  onRowLongPress(event) {
    if (this.data.dragging || this.data.sortSaving || this.data.deleting) return
    // 长按即使因列表只有一条而不能排序，也不能在松手时误触进入编辑页。
    this.suppressTapUntil = Date.now() + 600
    const dataset = (event && event.currentTarget && event.currentTarget.dataset) || {}
    const list = this.getDragList(String(dataset.kind || ''))
    if (list.length <= 1) return
    this.onDragStart(event)
  },

  getDragList(kind) {
    const lists = {
      chapter: this.data.chapters,
      story: this.data.visibleNodes,
      category: this.data.photoCategories,
      photo: this.data.photos,
      anniversary: this.data.anniversaries,
    }
    const list = lists[kind]
    return Array.isArray(list) ? list.slice() : []
  },

  setDragList(kind, list, toIndex) {
    const keys = {
      chapter: 'chapters',
      story: 'visibleNodes',
      category: 'photoCategories',
      photo: 'photos',
      anniversary: 'anniversaries',
    }
    const key = keys[kind]
    if (!key) return
    this.setData({ [key]: list, dragToIndex: toIndex })
  },

  /**
   * 拖动中的行位移：拖动期间列表数据不重排，只给每一行写 translateY 与类名。
   * 被拖项严格跟手并放大浮起（.is-drag-active 无过渡），其余项整行让位（.is-drag-animated 带过渡）。
   * 位移写在 .swipe-row 上而不是 .swipe-content 上，避免和左滑的 translateX 互相覆盖，
   * 也因此不会出现 wx:key 节点复用导致的跳变与闪烁。
   */
  computeDragRowLayout(from, to, followOffset) {
    const layout = { styles: [], classes: [] }
    const list = this.data.dragListSnapshot || []
    const count = Array.isArray(list) ? list.length : 0
    if (!count || !Number.isInteger(from)) return layout
    const rowHeight = Math.max(32, Number(this.dragRowHeight) || 88)
    const follow = Number(followOffset) || 0
    for (let index = 0; index < count; index += 1) {
      let offset = 0
      let lift = ''
      let className = 'is-drag-animated'
      if (index === from) {
        // 被拖项直接跟手：位移等于手指相对按下点的位移，并放大浮起。
        offset = follow
        lift = ' scale(1.02)'
        className = 'is-drag-active'
      } else if (from < to && index > from && index <= to) {
        offset = -rowHeight
      } else if (from > to && index >= to && index < from) {
        offset = rowHeight
      }
      layout.styles.push(`transform: translateY(${Math.round(offset)}px)${lift};`)
      layout.classes.push(className)
    }
    return layout
  },

  measureDragRects(kind) {
    if (!kind) return
    if (typeof wx === 'undefined' || typeof wx.createSelectorQuery !== 'function') return
    try {
      const query = wx.createSelectorQuery().in(this)
      if (!query || typeof query.selectAll !== 'function' || typeof query.exec !== 'function') return
      const selector = query.selectAll(`.drag-item-${kind}`)
      if (!selector || typeof selector.boundingClientRect !== 'function') return
      selector.boundingClientRect((rects) => {
        if (!this.data.dragging || !Array.isArray(rects)) return
        this.dragRects = rects
        if (rects[0] && Number(rects[0].height) > 0) {
          this.dragRowHeight = Number(rects[0].height)
        }
      })
      query.exec()
    } catch (error) {
      this.dragRects = []
    }
  },

  resolveDragTarget(clientY) {
    const from = Number(this.data.dragFromIndex)
    const list = this.data.dragListSnapshot || []
    if (!Number.isInteger(from) || !list.length) return from
    const max = list.length - 1
    const y = Number(clientY)
    if (!Number.isFinite(y)) return Math.min(Math.max(0, from), max)
    const rects = this.dragRects || []
    if (rects.length === list.length) {
      let target = 0
      let nearest = Number.POSITIVE_INFINITY
      rects.forEach((rect, index) => {
        const center = (Number(rect.top) + Number(rect.bottom)) / 2
        const distance = Math.abs(center - y)
        if (distance < nearest) {
          nearest = distance
          target = index
        }
      })
      return target
    }
    const rowHeight = Math.max(32, Number(this.dragRowHeight) || 88)
    const delta = Math.round((y - this.dragStartY) / rowHeight)
    return Math.min(max, Math.max(0, from + delta))
  },

  onDragStart(event) {
    if (this.data.sortSaving || this.data.deleting) return
    const dataset = event.currentTarget.dataset || {}
    const kind = String(dataset.kind || '')
    const index = Number(dataset.index)
    const list = this.getDragList(kind)
    const item = list[index]
    if (list.length <= 1 || !item || !item.id) return
    if (this.dragLandingTimer) {
      // 上一次落位动画还没走完就开始新的拖动：先把定时器收掉，避免它清掉新拖动状态。
      clearTimeout(this.dragLandingTimer)
      this.dragLandingTimer = null
    }
    const touch = firstTouch(event)
    this.dragStartY = touch ? (Number(touch.clientY) || 0) : (Number(this.touchStartY) || 0)
    this.touchAxis = 'drag'
    this.dragRects = []
    this.suppressTapUntil = Date.now() + 600
    const patch = {
      dragging: true,
      dragKind: kind,
      dragItemId: Number(item.id) || 0,
      dragFromIndex: index,
      dragToIndex: index,
      dragListSnapshot: list,
      swipeKey: '',
    }
    if (kind === 'chapter' || kind === 'story') patch.storyError = ''
    else if (kind === 'category' || kind === 'photo') patch.photoError = ''
    else if (kind === 'anniversary') patch.anniversaryError = ''
    const layout = this.computeDragRowLayout(index, index, 0)
    patch.dragRowStyles = layout.styles
    patch.dragRowClasses = layout.classes
    this.setData(patch)
    this.measureDragRects(kind)
  },

  onDragMove(event) {
    if (!this.data.dragging) return
    const touch = firstTouch(event)
    if (!touch) return
    const from = Number(this.data.dragFromIndex)
    const target = this.resolveDragTarget(touch.clientY)
    const follow = (Number(touch.clientY) || 0) - (Number(this.dragStartY) || 0)
    this.dragLastFollow = follow
    // 拖动中只更新位移与类名，不动列表数据：被拖项跟手，其余项平滑换位。
    const layout = this.computeDragRowLayout(from, target, follow)
    const patch = {
      dragRowStyles: layout.styles,
      dragRowClasses: layout.classes,
    }
    if (target !== Number(this.data.dragToIndex)) patch.dragToIndex = target
    this.setData(patch)
  },

  async onDragEnd(event) {
    if (!this.data.dragging) return
    const kind = this.data.dragKind
    const from = Number(this.data.dragFromIndex)
    const snapshot = this.data.dragListSnapshot || []
    const touch = firstTouch(event)
    const to = touch ? this.resolveDragTarget(touch.clientY) : Number(this.data.dragToIndex)
    const next = reorderList(snapshot, from, to)
    const rowHeight = Math.max(32, Number(this.dragRowHeight) || 88)
    const follow = touch
      ? (Number(touch.clientY) || 0) - (Number(this.dragStartY) || 0)
      : (Number(this.dragLastFollow) || 0)
    const keys = {
      chapter: 'chapters',
      story: 'visibleNodes',
      category: 'photoCategories',
      photo: 'photos',
      anniversary: 'anniversaries',
    }
    const listKey = keys[kind]
    const rowCount = Array.isArray(next) ? next.length : 0
    // FLIP 落位：先一次性换序，同时给被拖项补一个「残余位移」。
    // 换序会让它在文档流里平移 (to - from) 个行高，残余位移正好抵消这段平移，
    // 于是这一帧画面不动；下一帧再把残余位移过渡回 0，落位就是滑过去的，不会先跳一下。
    const residual = Math.round(follow - (to - from) * rowHeight)
    const landingStyles = []
    for (let index = 0; index < rowCount; index += 1) {
      landingStyles.push(index === to ? `transform: translateY(${residual}px) scale(1.02);` : '')
    }
    const patch = {
      dragging: false,
      dragItemId: 0,
      dragFromIndex: -1,
      dragToIndex: -1,
      dragListSnapshot: null,
      dragRowStyles: landingStyles,
      // 落位这一帧不能带过渡：换序是瞬时的，带过渡会把「文档流平移」也做成动画而露馅。
      dragRowClasses: [],
      // dragKind 先保留，落位动画结束后再清空（模板按它决定是否套用行位移）。
    }
    if (listKey) patch[listKey] = next
    this.setData(patch)
    this.dragRects = []
    this.dragRowHeight = 88
    this.dragLastFollow = 0
    this.touchAxis = ''
    this.suppressTapUntil = Date.now() + 350
    this.playDragLanding(to, rowCount)
    if (typeof wx !== 'undefined' && typeof wx.vibrateShort === 'function') {
      try {
        wx.vibrateShort({ type: 'light' })
      } catch (error) {
        // 部分基础库不支持震动，忽略即可
      }
    }
    if (!listKey || from === to || !snapshot.length) return
    await this.commitSort(kind, snapshot, next)
  },

  /**
   * 松手后的落位过渡。
   * 第 1 帧只挂过渡类（此时位移不变，不会触发动画）；
   * 第 2 帧把残余位移清空，被拖项就从松手位置平滑滑进新位置，浮起效果同步收回。
   * 第 3 帧（动画结束后）再清掉 dragKind 与行内联样式，避免残留下一次拖动。
   */
  playDragLanding(toIndex, rowCount) {
    const classes = []
    for (let index = 0; index < rowCount; index += 1) {
      classes.push(index === toIndex ? 'is-drag-landing' : 'is-drag-landing-quiet')
    }
    const styles = []
    for (let index = 0; index < rowCount; index += 1) styles.push('')
    const nextFrame = (callback) => {
      if (typeof wx !== 'undefined' && typeof wx.nextTick === 'function') wx.nextTick(callback)
      else setTimeout(callback, 16)
    }
    if (this.dragLandingTimer) {
      clearTimeout(this.dragLandingTimer)
      this.dragLandingTimer = null
    }
    nextFrame(() => {
      if (this.pageDisposed || this.data.dragging) return
      this.setData({ dragRowClasses: classes })
      nextFrame(() => {
        if (this.pageDisposed || this.data.dragging) return
        this.setData({ dragRowStyles: styles })
        if (typeof setTimeout !== 'function') return
        this.dragLandingTimer = setTimeout(() => {
          this.dragLandingTimer = null
          if (this.pageDisposed || this.data.dragging) return
          this.setData({ dragKind: '', dragRowStyles: [], dragRowClasses: [] })
        }, DRAG_LANDING_DURATION)
      })
    })
  },

  async commitSort(kind, snapshot, nextList) {
    if (this.data.sortSaving) return
    const sortableKinds = ['chapter', 'story', 'category', 'photo', 'anniversary']
    if (!sortableKinds.includes(kind)) return
    this.setData({ sortSaving: true, actionError: null })
    try {
      if (kind === 'chapter') {
        await api.saveStoryChapterOrder(rules.buildOrderItems(nextList))
      } else if (kind === 'story') {
        const chapterId = Number(this.data.chapterFilterId) || 0
        const items = rules.buildOrderItems(nextList)
        if (chapterId) await api.saveStoryNodeOrder(chapterId, items)
        else await api.saveStoryNodeGlobalOrder(items)
      } else if (kind === 'category') {
        await api.savePhotoCategoryOrder(rules.buildOrderItems(nextList))
      } else if (kind === 'anniversary') {
        await api.saveAnniversaryOrder(rules.buildOrderItems(nextList))
      } else if (kind === 'photo') {
        const categoryId = Number(this.data.photoFilterId) || 0
        const sortList = await api.fetchPhotoSortList(categoryId)
        const fullList = Array.isArray(sortList) ? sortList.slice() : []
        const positions = snapshot.map((item) => {
          return fullList.findIndex(record => Number(record.id) === Number(item.id))
        })
        if (positions.some(index => index < 0)) {
          throw new Error('照片排序列表已变化，请重试')
        }
        const nextIds = nextList.map(item => item.id)
        positions.forEach((position, index) => {
          fullList[position] = { ...fullList[position], id: nextIds[index] }
        })
        const items = rules.buildOrderItems(fullList)
        if (categoryId) await api.savePhotoOrder(categoryId, items)
        else await api.savePhotoGlobalOrder(items)
      }
      if (this.pageDisposed) return
      this.setData({ sortSaving: false })
    } catch (error) {
      if (this.pageDisposed) return
      // 回滚：先把落位动画的残留状态收干净，再恢复顺序，避免行位移与新顺序叠在一起错位。
      if (this.dragLandingTimer) {
        clearTimeout(this.dragLandingTimer)
        this.dragLandingTimer = null
      }
      this.setDragList(kind, snapshot, -1)
      this.setData({
        dragKind: '',
        dragRowStyles: [],
        dragRowClasses: [],
        sortSaving: false,
        actionError: { anchor: kind, message: this.handleContentError(error, '排序保存失败，请稍后重试') },
      })
    }
  },

  async onDeleteItem(event) {
    if (this.data.deleting) return
    const dataset = event.currentTarget.dataset || {}
    const kind = String(dataset.kind || '')
    const id = Number(dataset.id)
    if (!kind || !id) return
    const copies = {
      chapter: {
        title: '删除章节？', content: '章节下仍有故事时无法删除。删除后不可恢复。', toast: '章节已删除',
      },
      story: {
        title: '删除故事？', content: '删除后该故事不再展示，且无法恢复。', toast: '故事已删除',
      },
      category: {
        title: '删除分类？', content: '分类下仍有照片时无法删除。删除后不可恢复。', toast: '分类已删除',
      },
      photo: {
        title: '删除照片？', content: '删除后照片不再展示，且无法恢复。', toast: '照片已删除',
      },
      anniversary: {
        title: '删除纪念日？', content: '删除后不再展示，且无法恢复。', toast: '纪念日已删除',
      },
    }
    const copy = copies[kind]
    if (!copy) return
    const confirmed = await confirmModal(copy.title, copy.content, '删除')
    if (!confirmed || this.pageDisposed) return
    this.setData({ deleting: true, swipeKey: '', actionError: null })
    try {
      if (kind === 'chapter') await api.deleteStoryChapter(id)
      else if (kind === 'story') await api.deleteStoryNode(id)
      else if (kind === 'category') await api.deletePhotoCategory(id)
      else if (kind === 'photo') await api.deletePhoto(id)
      else await api.deleteAnniversary(id)
      if (this.pageDisposed) return
      this.setData({ deleting: false })
      wx.showToast({ title: copy.toast, icon: 'success' })
      if (kind === 'chapter' || kind === 'story') await this.loadStory()
      else if (kind === 'category' || kind === 'photo') await this.loadPhoto()
      else await this.loadAnniversary()
    } catch (error) {
      if (this.pageDisposed) return
      this.setData({
        deleting: false,
        actionError: { anchor: kind, message: this.handleContentError(error, '删除失败，请稍后重试') },
      })
    }
  },

  /* ===================== 相册 ===================== */

  async loadPhoto(options) {
    const silent = Boolean(options && options.silent)
    this.setData(silent
      ? { photoError: '', actionError: null }
      : { photoLoading: true, photoError: '', actionError: null })
    try {
      await this.loadPhotoCategories()
      if (this.pageDisposed) return
      await this.loadPhotoPage(this.data.photoCurrent || 1)
    } catch (error) {
      if (this.pageDisposed) return
      const message = this.handleContentError(error, '相册加载失败，请稍后重试')
      if (silent && this.data.photos.length) {
        // 静默刷新失败：保留当前列表与滚动位置，不用错误态替换内容。
        console.warn('相册静默刷新失败', message)
        this.setData({ photoLoading: false })
        return
      }
      this.setData({ photoLoading: false, photoError: message })
    }
  },

  async loadPhotoCategories() {
    const categories = await api.fetchPhotoCategories()
    if (this.pageDisposed) return
    const filterOptions = [{ id: 0, categoryName: '全部分类' }].concat(categories.map(category => ({
      id: category.id,
      categoryName: category.categoryName || '未命名分类',
    })))
    const existingIndex = filterOptions.findIndex(
      option => Number(option.id) === Number(this.data.photoFilterId),
    )
    const filterIndex = existingIndex >= 0 ? existingIndex : 0
    const filterOption = filterOptions[filterIndex] || filterOptions[0]
    this.setData({
      photoCategories: categories,
      photoFilterOptions: filterOptions,
      photoFilterIndex: filterIndex,
      photoFilterId: Number(filterOption.id) || 0,
    })
  },

  async loadPhotoPage(page) {
    const current = Math.max(1, Number(page) || 1)
    const categoryId = Number(this.data.photoFilterId) || 0
    const requestId = ++this.photoPageSeq
    const result = (await api.fetchPhotoManagePage(current, PHOTO_PAGE_SIZE, categoryId)) || {}
    if (this.pageDisposed || requestId !== this.photoPageSeq) return
    const records = Array.isArray(result.records) ? result.records : []
    const total = Number(result.total) || 0
    const totalPages = Math.max(1, Math.ceil(total / PHOTO_PAGE_SIZE))
    const resolvedCurrent = Math.max(1, Number(result.current) || current)
    if (total > 0 && resolvedCurrent > totalPages) {
      await this.loadPhotoPage(totalPages)
      return
    }
    this.setData({
      photoLoading: false,
      photos: records.map((photo) => {
        // 统一契约：images 有序数组，空则回退 [url]；列表封面取首图
        const images = rules.normalizePhotoImages(photo)
        return {
          ...photo,
          images,
          coverUrl: images[0] || '',
          imageCountText: images.length > 1 ? `${images.length} 张` : '',
          takenText: formatDateTime(photo.takenTime, photo.showTime),
          visibilityText: rules.visibilityLabel(photo.visibility),
          reviewText: rules.reviewStatusLabel(photo.reviewStatus),
          coverText: photo.isCover === true ? '封面' : '',
        }
      }),
      photoCurrent: resolvedCurrent,
      photoTotal: total,
      photoTotalPages: totalPages,
    })
  },

  onRetryPhoto() {
    this.loadPhoto()
  },

  onPhotoFilterChange(event) {
    const index = Number(event.detail.value) || 0
    const option = this.data.photoFilterOptions[index] || { id: 0 }
    this.setData({ photoFilterIndex: index, photoFilterId: Number(option.id) || 0 })
    this.setData({ photoLoading: true, photoError: '', actionError: null })
    this.loadPhotoPage(1).catch((error) => {
      if (this.pageDisposed) return
      this.setData({
        photoLoading: false,
        photoError: this.handleContentError(error, '相册加载失败，请稍后重试'),
      })
    })
  },

  onPhotoPage(event) {
    if (this.data.photoLoading) return
    const direction = String(event.currentTarget.dataset.direction || '')
    const totalPages = Math.max(1, Math.ceil((this.data.photoTotal || 0) / PHOTO_PAGE_SIZE))
    const next = direction === 'prev' ? this.data.photoCurrent - 1 : this.data.photoCurrent + 1
    if (next < 1 || next > totalPages) return
    this.setData({ photoLoading: true, photoError: '', actionError: null })
    this.loadPhotoPage(next).catch((error) => {
      if (this.pageDisposed) return
      this.setData({
        photoLoading: false,
        photoError: this.handleContentError(error, '相册加载失败，请稍后重试'),
      })
    })
  },

  /* ===================== 纪念日 ===================== */

  async loadAnniversary(options) {
    const silent = Boolean(options && options.silent)
    this.setData(silent
      ? { anniversaryError: '', actionError: null }
      : { anniversaryLoading: true, anniversaryError: '', actionError: null })
    try {
      const list = await api.fetchAnniversaries()
      if (this.pageDisposed) return
      this.setData({
        anniversaryLoading: false,
        anniversaries: list.map(item => ({
          ...item,
          dateText: rules.formatContentDate(item.anniversaryDate),
          repeatText: Number(item.repeatType) === 0 ? '仅此一次' : '每年重复',
          categoryText: rules.anniversaryCategoryLabel(item.category),
          visibilityText: rules.visibilityLabel(item.visibility),
          reviewText: rules.reviewStatusLabel(item.reviewStatus),
        })),
      })
    } catch (error) {
      if (this.pageDisposed) return
      const message = this.handleContentError(error, '纪念日加载失败，请稍后重试')
      if (silent && this.data.anniversaries.length) {
        // 静默刷新失败：保留当前列表与滚动位置，不用错误态替换内容。
        console.warn('纪念日静默刷新失败', message)
        this.setData({ anniversaryLoading: false })
        return
      }
      this.setData({ anniversaryLoading: false, anniversaryError: message })
    }
  },

  onRetryAnniversary() {
    this.loadAnniversary()
  },

  /* ===================== 留言 ===================== */

  async loadMessages(page) {
    const current = Math.max(1, Number(page) || 1)
    const requestId = ++this.messagePageSeq
    this.setData({ messageLoading: true, messageError: '' })
    try {
      const result = (await api.fetchMessagePage(current, MESSAGE_PAGE_SIZE)) || {}
      if (this.pageDisposed || requestId !== this.messagePageSeq) return
      const records = Array.isArray(result.records) ? result.records : []
      const total = Number(result.total) || 0
      const totalPages = Math.max(1, Math.ceil(total / MESSAGE_PAGE_SIZE))
      const resolvedCurrent = Math.max(1, Number(result.current) || current)
      if (total > 0 && resolvedCurrent > totalPages) {
        await this.loadMessages(totalPages)
        return
      }
      this.setData({
        messageLoading: false,
        messageCurrent: resolvedCurrent,
        messageTotal: total,
        messageTotalPages: totalPages,
        messages: records.map(message => ({
          ...message,
          initials: initials(message.userName),
          displayTime: formatDateTime(message.createTime) || '时间未记录',
          replies: (Array.isArray(message.replies) ? message.replies : []).map(reply => ({
            ...reply,
            initials: initials(reply.fromUserName),
            displayTime: formatDateTime(reply.createTime) || '时间未记录',
          })),
        })),
      })
    } catch (error) {
      if (this.pageDisposed || requestId !== this.messagePageSeq) return
      this.setData({
        messageLoading: false,
        messageError: this.handleContentError(error, '留言加载失败，请稍后重试'),
      })
    }
  },

  onRetryMessage() {
    this.loadMessages(this.data.messageCurrent)
  },

  onMessagePage(event) {
    if (this.data.messageLoading) return
    const direction = String(event.currentTarget.dataset.direction || '')
    const totalPages = Math.max(1, Math.ceil((this.data.messageTotal || 0) / MESSAGE_PAGE_SIZE))
    const next = direction === 'prev' ? this.data.messageCurrent - 1 : this.data.messageCurrent + 1
    if (next < 1 || next > totalPages) return
    this.loadMessages(next)
  },

  onMessageDraftInput(event) {
    const value = String(event.detail.value || '')
    this.setData({ messageDraft: value, messageDraftLength: value.length })
  },

  async onPublishMessage() {
    if (this.data.publishing) return
    const validationError = rules.validateMessageContent(this.data.messageDraft)
    if (validationError) {
      this.setData({ messageActionError: validationError })
      return
    }
    this.setData({ publishing: true, messageActionError: '' })
    try {
      await api.publishMessage(this.data.messageDraft.trim())
      if (this.pageDisposed) return
      this.setData({
        publishing: false,
        messageDraft: '',
        messageDraftLength: 0,
      })
      this.clearDraft()
      wx.showToast({ title: '留言已发布', icon: 'success' })
      await this.loadMessages(1)
    } catch (error) {
      if (this.pageDisposed) return
      this.setData({
        publishing: false,
        messageActionError: this.handleContentError(error, '留言发布失败，请稍后重试'),
      })
    }
  },

  onReplyTap(event) {
    const messageId = String(event.currentTarget.dataset.id || '')
    if (!messageId) return
    this.setData({
      replyTargetId: messageId,
      replyDraft: '',
      replyDraftLength: 0,
      messageActionError: '',
    })
  },

  onReplyCancel() {
    this.setData({ replyTargetId: '', replyDraft: '', replyDraftLength: 0 })
  },

  onReplyInput(event) {
    const value = String(event.detail.value || '')
    this.setData({ replyDraft: value, replyDraftLength: value.length })
  },

  async onReplySubmit(event) {
    if (this.data.replying) return
    const messageId = String(event.currentTarget.dataset.id || this.data.replyTargetId || '')
    const content = String(this.data.replyDraft || '').trim()
    const validationError = rules.validateMessageContent(content)
    if (validationError) {
      this.setData({ messageActionError: validationError })
      return
    }
    if (!messageId) return
    this.setData({ replying: true, messageActionError: '' })
    try {
      await api.replyMessage({ messageId, content })
      if (this.pageDisposed) return
      this.setData({ replying: false, replyTargetId: '', replyDraft: '', replyDraftLength: 0 })
      wx.showToast({ title: '回复已发送', icon: 'success' })
      await this.loadMessages(this.data.messageCurrent)
    } catch (error) {
      if (this.pageDisposed) return
      this.setData({
        replying: false,
        messageActionError: this.handleContentError(error, '回复失败，请稍后重试'),
      })
    }
  },

  async onDeleteMessage(event) {
    const messageId = String(event.currentTarget.dataset.id || '')
    if (!messageId) return
    this.setData({ messageActionError: '' })
    const confirmed = await confirmModal('删除留言？', '删除后留言与回复都不再展示。', '删除')
    if (!confirmed || this.pageDisposed) return
    try {
      await api.deleteMessage(messageId)
      if (this.pageDisposed) return
      wx.showToast({ title: '留言已删除', icon: 'success' })
      await this.loadMessages(this.data.messageCurrent)
    } catch (error) {
      if (this.pageDisposed) return
      const message = this.handleContentError(error, '留言删除失败，请稍后重试')
      this.setData({ messageActionError: message })
      if (String((error && error.errorCode) || '') === '20006') {
        this.loadMessages(this.data.messageCurrent)
      }
    }
  },

  async onDeleteReply(event) {
    const replyId = String(event.currentTarget.dataset.id || '')
    if (!replyId) return
    this.setData({ messageActionError: '' })
    const confirmed = await confirmModal('删除回复？', '删除后回复不再展示。', '删除')
    if (!confirmed || this.pageDisposed) return
    try {
      await api.deleteMessageReply(replyId)
      if (this.pageDisposed) return
      wx.showToast({ title: '回复已删除', icon: 'success' })
      await this.loadMessages(this.data.messageCurrent)
    } catch (error) {
      if (this.pageDisposed) return
      const message = this.handleContentError(error, '回复删除失败，请稍后重试')
      this.setData({ messageActionError: message })
      if (String((error && error.errorCode) || '') === '20007') {
        this.loadMessages(this.data.messageCurrent)
      }
    }
  },
}, 'pages/space-studio/index'))
