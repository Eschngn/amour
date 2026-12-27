import Index from '@/pages/frontend/index.vue'
import AdminLayout from '@/pages/admin/index.vue'
import AdminAuditManage from '@/pages/admin/AdminAuditManage.vue'
import AdminContentGovernance from '@/pages/admin/AdminContentGovernance.vue'
import AdminDashboard from '@/pages/admin/AdminDashboard.vue'
import AdminDictManage from '@/pages/admin/AdminDictManage.vue'
import AdminLogin from '@/pages/admin/AdminLogin.vue'
import AdminOperationLogManage from '@/pages/admin/AdminOperationLogManage.vue'
import AdminSpaceManage from '@/pages/admin/AdminSpaceManage.vue'
import AdminSpaceReviewManage from '@/pages/admin/AdminSpaceReviewManage.vue'
import AdminUserManage from '@/pages/admin/AdminUserManage.vue'
import AnniversaryPage from '@/pages/frontend/AnniversaryPage.vue'
import LovePlazaPage from '@/pages/frontend/LovePlazaPage.vue'
import MessageBoardPage from '@/pages/frontend/MessageBoardPage.vue'
import OurStoryPage from '@/pages/frontend/OurStoryPage.vue'
import PublicSpaceDetailPage from '@/pages/frontend/PublicSpaceDetailPage.vue'
import PublicStoryDetailPage from '@/pages/frontend/PublicStoryDetailPage.vue'
import SpaceSetupPage from '@/pages/frontend/SpaceSetupPage.vue'
import SpaceStudioPage from '@/pages/frontend/SpaceStudioPage.vue'
import StoryDetail from '@/pages/frontend/StoryDetail.vue'
import FrontendLogin from '@/pages/frontend/FrontendLogin.vue'
import UserProfilePage from '@/pages/frontend/UserProfilePage.vue'
import PhotoAlbumPage from '@/pages/frontend/PhotoAlbumPage.vue'
import {
  ADMIN_PERMISSIONS,
  hasAdminPermission,
  hasAdminPermissionsLoaded,
  isAdminAuthenticated,
  resolveAdminEntryPath,
  setAdminPermissions,
} from '@/utils/adminAuth.js'
import { fetchAdminPermissions } from '@/api/admin/auth'
import { reportPageView } from '@/api/analytics'
import { clearFrontendSession, hasFrontendQueryPermission, isFrontendAuthenticated, setFrontendProfile } from '@/utils/auth.js'
import { isSpaceReady, isSpaceStatusUnknown, refreshSpaceStatus, spaceStatus } from '@/composables/useFrontendSpace.js'
import { ensurePlazaSwitch } from '@/utils/plazaSwitch.js'
import { canAccessSpaceModules, canEditSpaceContent } from '@/utils/spaceState.js'
import { createPageViewTracker } from '@/utils/pageViewTracker.js'
import api from '@/axios'
import { createRouter, createWebHistory } from 'vue-router'

const routes = [
  {
    path: '/',
    component: Index,
    meta: { title: '恋语间 首页' },
  },
  {
    path: '/plaza',
    name: 'plaza',
    component: LovePlazaPage,
    meta: { title: '恋爱广场 · 恋语间' },
  },
  {
    // 公开故事详情放在公开空间详情之前声明，确保不会被 /plaza/:spaceId 抢先匹配。
    // 匿名可访问，不要求登录与情侣空间权限。
    path: '/plaza/:spaceId/story/:storyId',
    name: 'public-story-detail',
    component: PublicStoryDetailPage,
    meta: { title: '公开故事详情 · 恋语间' },
  },
  {
    path: '/plaza/:spaceId',
    name: 'public-space-detail',
    component: PublicSpaceDetailPage,
    meta: { title: '公开情侣空间 · 恋语间' },
  },
  {
    path: '/space/setup',
    name: 'space-setup',
    component: SpaceSetupPage,
    // 要求登录；只有带 ?token= 的邀请深链接允许未登录预览（见守卫中的 allowsFrontendGuest）。
    // 该页面同时承载创建/绑定、空间状态、邀请管理、空间设置与解绑。
    meta: { title: '情侣空间 · 恋语间', requiresFrontendAuth: true, allowsFrontendGuest: true },
  },
  {
    // 等待绑定与正常状态下都可以进入的空间内容编辑页。
    path: '/space/studio',
    name: 'space-studio',
    component: SpaceStudioPage,
    meta: {
      title: '布置情侣空间 · 恋语间',
      requiresFrontendAuth: true,
      requiresSpaceStudio: true,
    },
  },
  {
    // 旧入口兼容：空间状态与空间设置已合并到 /space/setup，保留查询参数与锚点。
    path: '/space/settings',
    redirect: to => ({
      path: '/space/setup',
      query: to.query,
      hash: to.hash,
    }),
  },
  {
    path: '/story',
    component: OurStoryPage,
    meta: { title: '我们的故事 · 恋语间', requiresFrontendAuth: true, requiresCoupleSpace: true },
  },
  {
    path: '/story/:id',
    component: StoryDetail,
    meta: { title: '故事详情 · 恋语间', requiresFrontendAuth: true, requiresCoupleSpace: true },
  },
  {
    path: '/message',
    component: MessageBoardPage,
    meta: {
      title: '留言板 · 恋语间',
      requiresFrontendAuth: true,
      requiresCoupleSpace: true,
      allowsWaitingSpace: true,
    },
  },
  {
    path: '/photo',
    component: PhotoAlbumPage,
    meta: {
      title: '相册 · 恋语间',
      requiresFrontendAuth: true,
      requiresCoupleSpace: true,
      allowsWaitingSpace: true,
    },
  },
  {
    path: '/anniversary',
    component: AnniversaryPage,
    meta: {
      title: '纪念日 · 恋语间',
      requiresFrontendAuth: true,
      requiresCoupleSpace: true,
      allowsWaitingSpace: true,
    },
  },
  {
    path: '/login',
    component: FrontendLogin,
    meta: { title: '登录 · 恋语间' },
  },
  {
    path: '/profile',
    component: UserProfilePage,
    meta: { title: '个人设置 · 恋语间', requiresFrontendAuth: true },
  },
  {
    path: '/admin/login',
    name: 'admin-login',
    component: AdminLogin,
    meta: { title: '后台登录 · 恋语间' },
  },
  {
    path: '/admin',
    component: AdminLayout,
    redirect: '/admin/dashboard',
    meta: { title: '后台管理 · 恋语间' },
    children: [
      {
        path: 'dashboard',
        name: 'admin-dashboard',
        component: AdminDashboard,
        meta: {
          title: '工作台 · 后台',
          pageTitle: '工作台',
          adminPermission: ADMIN_PERMISSIONS.DASHBOARD_QUERY,
        },
      },
      {
        path: 'space',
        name: 'admin-space',
        component: AdminSpaceManage,
        meta: {
          title: '空间管理 · 后台',
          pageTitle: '空间管理',
          adminPermission: ADMIN_PERMISSIONS.SPACE_QUERY,
        },
      },
      {
        path: 'space-review',
        name: 'admin-space-review',
        component: AdminSpaceReviewManage,
        meta: {
          title: '空间审核 · 后台',
          pageTitle: '空间审核',
          adminPermission: ADMIN_PERMISSIONS.SPACE_REVIEW_QUERY,
        },
      },
      {
        path: 'content',
        redirect: '/admin/story',
      },
      {
        path: 'story',
        name: 'admin-story',
        component: AdminContentGovernance,
        meta: {
          title: '故事治理 · 后台',
          pageTitle: '故事治理',
          contentType: 'story',
          adminPermission: ADMIN_PERMISSIONS.CONTENT_QUERY,
        },
      },
      {
        path: 'photo',
        name: 'admin-photo',
        component: AdminContentGovernance,
        meta: {
          title: '照片治理 · 后台',
          pageTitle: '照片治理',
          contentType: 'photo',
          adminPermission: ADMIN_PERMISSIONS.CONTENT_QUERY,
        },
      },
      {
        path: 'message',
        name: 'admin-message',
        component: AdminContentGovernance,
        meta: {
          title: '留言治理 · 后台',
          pageTitle: '留言治理',
          contentType: 'message',
          adminPermission: ADMIN_PERMISSIONS.CONTENT_QUERY,
        },
      },
      {
        path: 'anniversary',
        name: 'admin-anniversary',
        component: AdminContentGovernance,
        meta: {
          title: '纪念日治理 · 后台',
          pageTitle: '纪念日治理',
          contentType: 'anniversary',
          adminPermission: ADMIN_PERMISSIONS.CONTENT_QUERY,
        },
      },
      {
        path: 'audit',
        name: 'admin-audit',
        component: AdminAuditManage,
        meta: {
          title: '操作审计 · 后台',
          pageTitle: '操作审计',
          adminPermission: ADMIN_PERMISSIONS.AUDIT_QUERY,
        },
      },
      {
        path: 'operation-log',
        name: 'admin-operation-log',
        component: AdminOperationLogManage,
        meta: {
          title: '操作日志 · 后台',
          pageTitle: '操作日志',
          adminPermission: ADMIN_PERMISSIONS.AUDIT_QUERY,
        },
      },
      {
        path: 'dict',
        name: 'admin-dict',
        component: AdminDictManage,
        meta: {
          title: '平台配置 · 后台',
          pageTitle: '平台配置',
          adminPermission: ADMIN_PERMISSIONS.DICT_QUERY,
        },
      },
      {
        path: 'user',
        name: 'admin-user',
        component: AdminUserManage,
        meta: {
          title: '用户管理 · 后台',
          pageTitle: '用户管理',
          adminPermission: ADMIN_PERMISSIONS.USER_QUERY,
        },
      },
    ],
  },
]

const router = createRouter({
  history: createWebHistory(),
  routes,
})

/**
 * 用户侧页面浏览采集：只上报白名单路由键，fire-and-forget。
 * 失败静默丢弃，不阻塞路由跳转，也不弹提示。
 *
 * 渠道由采集器固定标记为 web（见 pageViewTracker 的 clientType），
 * 管理后台路由、登录页和静态页不会上报；小程序端使用自己的采集模块。
 */
const pageViewTracker = createPageViewTracker({
  send: (payload) => {
    reportPageView(payload).catch(() => {})
  },
})

let frontendAuthCheck = null
let adminPermissionCheck = null

async function ensureAdminPermissions() {
  if (hasAdminPermissionsLoaded()) return true
  if (adminPermissionCheck) return adminPermissionCheck
  adminPermissionCheck = fetchAdminPermissions()
    .then(({ data }) => {
      if (data?.success && Array.isArray(data.data?.permissions)) {
        setAdminPermissions(data.data.permissions)
        return true
      }
      return false
    })
    .catch(() => false)
    .finally(() => {
      adminPermissionCheck = null
    })
  return adminPermissionCheck
}

async function validateFrontendSession() {
  if (!isFrontendAuthenticated()) return true
  if (frontendAuthCheck) return frontendAuthCheck
  frontendAuthCheck = api.post('/login/status')
    .then(async (response) => {
      const valid = response.data?.success !== false && response.data?.data !== false
      if (!valid) {
        clearFrontendSession()
        return false
      }
      try {
        const profile = await api.post('/user/profile')
        if (profile.data?.success && profile.data.data) setFrontendProfile(profile.data.data)
      } catch {
        // 网络波动时保留当前会话和已有权限缓存。
      }
      return true
    })
    .catch((error) => {
      // 网络异常不清除本地登录态，避免暂时断网导致误退出。
      return true
    })
    .finally(() => {
      frontendAuthCheck = null
    })
  return frontendAuthCheck
}

/**
 * 深链接里是否带有可预览的邀请 token。
 *
 * 只用它决定“是否允许游客停留预览”，不读取、不存储 token 本身；
 * token 始终只存在于 URL 与页面内存中。
 */
function hasInvitationToken(query) {
  const raw = query?.token
  const token = Array.isArray(raw) ? raw[0] : raw
  return typeof token === 'string' && token.trim().length > 0
}

/**
 * 需要情侣空间的页面（故事/相册等）在进入前的检查。
 *
 * 返回 true 表示放行；false 表示确实没有可用空间，应引导去 setup。
 * 网络失败时不能返回 false —— 那会把“暂时连不上”误判成“没有空间”，
 * 这里改为抛出故障，交给调用方原样放行并保留 spaceError。
 *
 * allowsWaitingSpace=true 的页面（相册/留言板/纪念日）在等待另一半加入时也可预览；
 * 故事等其它页面仍要求 status=1。
 */
async function ensureCoupleSpaceReady(allowsWaitingSpace = false) {
  const canAccess = () => (
    allowsWaitingSpace
      ? canAccessSpaceModules(spaceStatus.value)
      : isSpaceReady.value
  )

  if (canAccess()) return true
  await refreshSpaceStatus()
  if (canAccess()) return true
  // 状态无法确认（网络/服务异常）：保留错误，不要重定向到 setup。
  if (isSpaceStatusUnknown.value) return true
  return false
}

router.beforeEach(async (to) => {
  const hadFrontendSession = isFrontendAuthenticated()
  const frontendSessionValid = await validateFrontendSession()
  const frontendSessionExpired = hadFrontendSession && !frontendSessionValid
  // allowsFrontendGuest：带邀请 token 的深链接允许未登录预览，
  // 其它情况（包括不带 token 的 /space/setup）仍然要求登录。
  const guestInvitationPreview = Boolean(to.meta?.allowsFrontendGuest) && hasInvitationToken(to.query)
  const requiresAuth = to.meta?.requiresFrontendAuth && !guestInvitationPreview
  if (requiresAuth && (!hadFrontendSession || !frontendSessionValid || frontendSessionExpired)) {
    return {
      path: '/login',
      query: {
        ...(frontendSessionExpired ? { expired: '1' } : {}),
        redirect: to.fullPath,
      },
    }
  }
  if (!to.path.startsWith('/admin')) {
    // 恋爱广场总开关关闭时，Web 端公开入口下线：
    // - 未登录访客进入首页 / 或 /plaza 及其详情子路径直接跳转登录页（保留 redirect）；
    // - 已登录用户访问 /plaza* 回到首页，首页 / 本身仍可正常进入
    //   （有空间时展示情侣空间首页，无空间时由页面展示关闭提示），
    //   避免登录成功后回跳首页又被守卫送回登录页形成死循环。
    // ensurePlazaSwitch 有 60 秒缓存，请求失败时默认返回开启，保持可用性。
    const isPlazaRoute = to.path === '/plaza' || to.path.startsWith('/plaza/')
    if (to.path === '/' || isPlazaRoute) {
      const plazaSwitchOn = await ensurePlazaSwitch()
      if (!plazaSwitchOn) {
        if (!isFrontendAuthenticated()) {
          return {
            path: '/login',
            query: {
              ...(frontendSessionExpired ? { expired: '1' } : {}),
              redirect: to.fullPath,
            },
          }
        }
        if (isPlazaRoute) return { path: '/' }
      }
    }

    if (to.meta?.requiresCoupleSpace && !(await ensureCoupleSpaceReady(to.meta?.allowsWaitingSpace === true))) {
      return {
        path: '/space/setup',
        query: { redirect: to.fullPath },
      }
    }

    // 空间内容编辑页：等待绑定（status=0）与正常（status=1）都允许进入，
    // 但必须是有效成员；状态无法确认时放行，由页面展示重试提示。
    if (to.meta?.requiresSpaceStudio) {
      await refreshSpaceStatus()
      if (isSpaceStatusUnknown.value) return true
      if (!canEditSpaceContent(spaceStatus.value)) {
        return {
          path: '/space/setup',
          query: { redirect: to.fullPath },
        }
      }
    }

    // 个人设置只依赖登录态，不参与模块权限控制（后端也未下发 frontend:profile:query）。
    const moduleByPath = { '/story': 'story', '/message': 'message', '/photo': 'photo', '/anniversary': 'anniversary' }
    const module = Object.entries(moduleByPath).find(([path]) => to.path === path || to.path.startsWith(`${path}/`))?.[1]
    if (module && !hasFrontendQueryPermission(module)) return { path: '/' }
    return true
  }
  if (to.path === '/admin/login') {
    if (isAdminAuthenticated()) {
      const loaded = await ensureAdminPermissions()
      if (loaded) {
        const entry = resolveAdminEntryPath()
        if (entry !== '/admin/login') {
          return { path: entry }
        }
      }
    }
    return true
  }
  if (!isAdminAuthenticated()) {
    return {
      path: '/admin/login',
      query: { redirect: to.fullPath },
    }
  }
  const permissionsLoaded = await ensureAdminPermissions()
  if (!permissionsLoaded) {
    return { path: '/admin/login', query: { expired: '1', redirect: to.fullPath } }
  }
  const requiredPermission = to.meta?.adminPermission
  if (requiredPermission && !hasAdminPermission(requiredPermission)) {
    const entry = resolveAdminEntryPath()
    if (entry === '/admin/login' || entry === to.path) {
      return { path: '/admin/login', query: { expired: '1' } }
    }
    return { path: entry }
  }
  return true
})

router.afterEach((to, from) => {
  const t = to.meta?.title
  if (typeof t === 'string' && t.length) {
    document.title = t
  }
  pageViewTracker.track(to, from)
})

export default router
