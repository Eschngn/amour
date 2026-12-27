<template>
  <CouplePageScaffold>
    <main class="relative z-10">
      <div v-if="plazaClosed" class="mx-auto max-w-6xl px-4 py-16 sm:px-6 sm:py-24 lg:px-8">
        <section
          class="rounded-[1.75rem] border border-dashed border-rose-200 bg-white/55 px-6 py-16 text-center sm:py-20"
          aria-labelledby="plaza-closed-heading"
        >
          <div class="mx-auto flex h-16 w-16 items-center justify-center rounded-full bg-rose-50 text-3xl text-rose-300" aria-hidden="true">♡</div>
          <h1 id="plaza-closed-heading" class="mt-5 font-display text-xl font-semibold text-rose-900">恋爱广场已关闭</h1>
          <p class="mx-auto mt-2 max-w-md text-sm leading-6 text-rose-700/55">
            恋爱广场模块暂时下线，公开内容暂停浏览，感谢你的理解。
          </p>
          <div class="mt-5 flex flex-wrap justify-center gap-2">
            <RouterLink
              :to="frontendLoggedIn ? '/space/setup' : '/login'"
              class="rounded-full bg-rose-500 px-4 py-2 text-xs font-semibold text-white transition hover:bg-rose-600"
            >
              {{ frontendLoggedIn ? '创建或绑定情侣空间' : '去登录' }}
            </RouterLink>
          </div>
        </section>
      </div>

      <div v-else class="mx-auto max-w-6xl px-4 py-8 sm:px-6 sm:py-12 lg:px-8 lg:py-16">
        <!--
          顶部提示区：按“访客 / 已登录无空间 / 空间不可用”三种身份各展示一条，
          同一时刻只出现一条，避免堆叠挤压首屏。
        -->
        <section
          v-if="loginPromptVisible"
          class="mb-8 overflow-hidden rounded-2xl border border-rose-100 bg-white/75 px-5 py-4 text-rose-950 shadow-sm shadow-rose-100/50 sm:mb-10 sm:px-6"
          aria-labelledby="plaza-login-prompt"
        >
          <div class="flex flex-col gap-3.5 sm:flex-row sm:items-center sm:justify-between sm:gap-6">
            <div class="flex min-w-0 items-start gap-3">
              <span class="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-rose-50 text-base text-rose-400" aria-hidden="true">♥</span>
              <div class="min-w-0">
                <p id="plaza-login-prompt" class="font-display text-base font-bold leading-6 sm:text-lg">
                  也想拥有一座只属于你们的小宇宙？
                </p>
                <p class="mt-1 text-xs leading-6 text-rose-800/60">
                  用恋爱空间收藏你们的故事、照片和纪念日。
                </p>
              </div>
            </div>
            <RouterLink
              :to="loginTarget"
              class="inline-flex shrink-0 items-center justify-center gap-1.5 self-stretch rounded-full bg-rose-500 px-5 py-2.5 text-xs font-semibold text-white shadow-sm transition hover:bg-rose-600 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-rose-400 focus-visible:ring-offset-2 sm:self-auto"
            >
              登录后开始
              <svg class="h-3.5 w-3.5" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true">
                <path d="M5 12h14m-5-5 5 5-5 5" stroke-linecap="round" stroke-linejoin="round" />
              </svg>
            </RouterLink>
          </div>
        </section>

        <section
          v-else-if="showNoSpacePrompt"
          class="mb-8 overflow-hidden rounded-2xl border border-rose-100 bg-white/75 p-5 shadow-sm shadow-rose-100/50 sm:mb-10 sm:p-6"
          aria-labelledby="no-space-prompt-heading"
        >
          <div class="relative flex flex-col gap-5 lg:flex-row lg:items-center lg:justify-between">
            <div class="flex items-start gap-3">
              <span class="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl bg-rose-50 text-lg text-rose-400" aria-hidden="true">♥</span>
              <div class="min-w-0">
                <p class="text-[10px] font-bold uppercase tracking-[0.18em] text-rose-400">Start Your Space</p>
                <h2 id="no-space-prompt-heading" class="mt-1 break-words font-display text-xl font-bold text-rose-950 sm:text-2xl">
                  还没有恋爱空间，快去创建或绑定一个吧
                </h2>
              </div>
            </div>
            <div class="flex shrink-0 flex-col gap-2 sm:flex-row">
              <RouterLink
                :to="{ path: '/space/setup', query: { action: 'create' } }"
                class="inline-flex items-center justify-center gap-2 rounded-full bg-rose-500 px-5 py-2.5 text-xs font-semibold text-white shadow-sm transition hover:bg-rose-600 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-rose-400 focus-visible:ring-offset-2"
              >
                创建恋爱空间
              </RouterLink>
              <RouterLink
                :to="{ path: '/space/setup', query: { action: 'bind' } }"
                class="inline-flex items-center justify-center rounded-full border border-rose-200 bg-white px-5 py-2.5 text-xs font-semibold text-rose-600 transition hover:bg-rose-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-rose-400 focus-visible:ring-offset-2"
              >
                绑定恋爱空间
              </RouterLink>
            </div>
          </div>
        </section>

        <section
          v-else-if="unavailablePrompt"
          class="mb-8 overflow-hidden rounded-2xl border border-rose-100 bg-white/75 p-5 shadow-sm shadow-rose-100/50 sm:mb-10 sm:p-6"
          :aria-labelledby="`unavailable-prompt-heading`"
        >
          <div class="flex flex-col gap-5 lg:flex-row lg:items-center lg:justify-between">
            <div class="flex items-start gap-3">
              <span
                class="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl text-lg"
                :class="unavailablePrompt.iconClass"
                aria-hidden="true"
              >{{ unavailablePrompt.icon }}</span>
              <div class="min-w-0">
                <p class="text-[10px] font-bold uppercase tracking-[0.18em] text-rose-400">Your Space · {{ unavailablePrompt.badge }}</p>
                <h2 id="unavailable-prompt-heading" class="mt-1 break-words font-display text-xl font-bold text-rose-950 sm:text-2xl">
                  {{ unavailablePrompt.title }}
                </h2>
                <p class="mt-2 max-w-2xl text-xs leading-6 text-rose-800/65 sm:text-sm">
                  {{ unavailablePrompt.description }}
                </p>
              </div>
            </div>
            <div class="flex shrink-0 flex-col gap-2 sm:flex-row">
              <template v-if="unavailablePrompt.canCreate">
                <RouterLink
                  :to="{ path: '/space/setup', query: { action: 'create' } }"
                  class="inline-flex items-center justify-center gap-2 rounded-full bg-rose-500 px-5 py-2.5 text-xs font-semibold text-white shadow-sm transition hover:bg-rose-600 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-rose-400 focus-visible:ring-offset-2"
                >
                  创建情侣空间
                </RouterLink>
                <RouterLink
                  :to="{ path: '/space/setup', query: { action: 'bind' } }"
                  class="inline-flex items-center justify-center rounded-full border border-rose-200 bg-white px-5 py-2.5 text-xs font-semibold text-rose-600 transition hover:bg-rose-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-rose-400 focus-visible:ring-offset-2"
                >
                  绑定情侣空间
                </RouterLink>
              </template>
              <template v-else>
                <RouterLink
                  to="/"
                  class="inline-flex items-center justify-center gap-2 rounded-full bg-rose-500 px-5 py-2.5 text-xs font-semibold text-white shadow-sm transition hover:bg-rose-600 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-rose-400 focus-visible:ring-offset-2"
                >
                  查看空间状态
                </RouterLink>
                <button
                  v-if="unavailablePrompt.canRetry"
                  type="button"
                  class="inline-flex items-center justify-center rounded-full border border-rose-200 bg-white px-5 py-2.5 text-xs font-semibold text-rose-600 transition hover:bg-rose-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-rose-400 focus-visible:ring-offset-2"
                  @click="refreshSpaceStatus"
                >
                  重新读取空间
                </button>
              </template>
            </div>
          </div>
        </section>

        <section aria-labelledby="plaza-heading">
          <header class="mb-5 border-b border-rose-100/80 pb-4 sm:mb-6 sm:pb-5">
            <div class="flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between sm:gap-8">
              <div class="min-w-0">
                <h1 id="plaza-heading" class="font-display text-3xl font-extrabold leading-none tracking-tight text-rose-950 sm:text-4xl">
                  恋爱<span class="accent-text">广场</span>
                </h1>
                <p class="mt-2 max-w-2xl text-xs leading-5 text-rose-800/55 sm:text-sm sm:leading-6">
                  只看得到大家公开的故事、照片和纪念日；留言和私密内容不会出现。
                  <span class="text-rose-700/40">浏览也不会加入对方的空间。</span>
                </p>
              </div>

              <div class="flex flex-wrap items-center gap-2 sm:shrink-0 sm:flex-col sm:items-end">
                <span class="inline-flex items-center gap-2 rounded-full bg-rose-50 px-3.5 py-2 text-xs font-semibold text-rose-600">
                  <span class="h-1.5 w-1.5 rounded-full bg-emerald-400" aria-hidden="true" />
                  {{ loading ? '正在寻找公开空间…' : `${formatCount(total)} 个公开空间` }}
                </span>
                <RouterLink
                  v-if="showMySpaceEntry"
                  to="/"
                  class="group inline-flex items-center gap-1.5 rounded-full border border-rose-200 bg-white px-3.5 py-2 text-xs font-semibold text-rose-600 transition hover:border-rose-300 hover:bg-rose-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-rose-400 focus-visible:ring-offset-2"
                >
                  回到我的恋爱空间
                  <svg class="h-3.5 w-3.5 transition group-hover:translate-x-0.5" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true">
                    <path d="M5 12h14m-5-5 5 5-5 5" stroke-linecap="round" stroke-linejoin="round" />
                  </svg>
                </RouterLink>
              </div>
            </div>
          </header>

          <div v-if="loading" class="grid gap-5 sm:grid-cols-2 xl:grid-cols-3" aria-label="正在加载恋爱广场" aria-busy="true">
            <div v-for="n in 6" :key="n" class="animate-pulse overflow-hidden rounded-[1.75rem] border border-rose-100 bg-white/70">
              <div class="aspect-[16/10] bg-rose-100/80" />
              <div class="space-y-3 p-5 sm:p-6">
                <div class="h-6 w-2/3 rounded-full bg-rose-100" />
                <div class="h-3 w-full rounded-full bg-rose-50" />
                <div class="h-3 w-4/5 rounded-full bg-rose-50" />
                <div class="mt-5 h-16 rounded-2xl bg-rose-50" />
              </div>
            </div>
          </div>

          <section
            v-else-if="loadError"
            class="rounded-[1.75rem] border border-rose-100 bg-white/80 px-6 py-16 text-center shadow-sm shadow-rose-100/40"
            role="alert"
          >
            <div class="mx-auto flex h-14 w-14 items-center justify-center rounded-full bg-rose-50 text-rose-400">
              <svg class="h-7 w-7" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" aria-hidden="true">
                <path d="M12 8v4M12 16h.01" stroke-linecap="round" />
                <path d="M10.3 3.8 2.9 17a2 2 0 0 0 1.7 3h14.8a2 2 0 0 0 1.7-3l-7.4-13.2a2 2 0 0 0-3.4 0Z" />
              </svg>
            </div>
            <h2 class="mt-4 font-display text-xl font-bold text-rose-950">恋爱广场暂时没有加载出来</h2>
            <p class="mx-auto mt-2 max-w-md text-sm leading-6 text-rose-700/55">{{ loadError }}</p>
            <button
              type="button"
              class="mt-5 rounded-full bg-rose-500 px-5 py-2.5 text-xs font-semibold text-white shadow-sm shadow-rose-200 transition hover:bg-rose-600 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-rose-400 focus-visible:ring-offset-2"
              @click="loadPlaza()"
            >
              重新加载
            </button>
          </section>

          <div
            v-else-if="!spaces.length"
            class="rounded-[1.75rem] border border-dashed border-rose-200 bg-white/55 px-6 py-16 text-center sm:py-20"
          >
            <div class="mx-auto flex h-16 w-16 items-center justify-center rounded-full bg-rose-50 text-3xl text-rose-300" aria-hidden="true">♡</div>
            <h2 class="mt-5 font-display text-xl font-semibold text-rose-900">广场还在等待第一束公开的光</h2>
            <p class="mx-auto mt-2 max-w-md text-sm leading-6 text-rose-700/55">
              等有人公开情侣空间时，会出现在这里。
            </p>
            <div class="mt-5 flex flex-wrap justify-center gap-2">
              <button
                type="button"
                class="rounded-full border border-rose-200 bg-white px-4 py-2 text-xs font-semibold text-rose-600 transition hover:bg-rose-50"
                @click="loadPlaza()"
              >
                刷新试试
              </button>
              <RouterLink
                v-if="showMySpaceEntry"
                to="/"
                class="rounded-full border border-rose-200 bg-white px-4 py-2 text-xs font-semibold text-rose-600 transition hover:bg-rose-50"
              >
                回到我的恋爱空间
              </RouterLink>
              <RouterLink
                v-else
                to="/"
                class="rounded-full bg-rose-500 px-4 py-2 text-xs font-semibold text-white transition hover:bg-rose-600"
              >
                回到首页
              </RouterLink>
            </div>
          </div>

          <template v-else>
            <div class="grid gap-5 sm:grid-cols-2 xl:grid-cols-3">
              <PublicSpaceCard v-for="space in spaces" :key="space.spaceId" :space="space" :to="spaceLink(space)" />
            </div>

            <div v-if="hasMore" class="mt-8 flex flex-col items-center gap-3">
              <button
                type="button"
                class="inline-flex items-center justify-center gap-2 rounded-full border border-rose-200 bg-white px-6 py-3 text-sm font-semibold text-rose-600 shadow-sm transition hover:border-rose-300 hover:bg-rose-50 disabled:cursor-not-allowed disabled:opacity-60 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-rose-400 focus-visible:ring-offset-2"
                :disabled="loadingMore"
                @click="loadMore"
              >
                <span
                  v-if="loadingMore"
                  class="h-4 w-4 animate-spin rounded-full border-2 border-rose-200 border-t-rose-500"
                  aria-hidden="true"
                />
                {{ loadingMore ? '正在加载…' : '加载更多公开空间' }}
              </button>
              <p v-if="loadMoreError" class="max-w-md text-center text-xs leading-5 text-rose-500" role="alert">
                {{ loadMoreError }}
                <button type="button" class="ml-1 font-semibold underline underline-offset-2 hover:text-rose-700" @click="loadMore">
                  重试
                </button>
              </p>
            </div>

            <p v-else-if="spaces.length" class="mt-8 text-center text-xs text-rose-400/70">
              已经看完所有公开空间啦，也可以回去继续写自己的故事。
            </p>
          </template>
        </section>
      </div>
    </main>
  </CouplePageScaffold>
</template>

<script setup>
import { computed, nextTick, onBeforeUnmount, onMounted, ref } from 'vue'
import { useRoute } from 'vue-router'
import CouplePageScaffold from '@/components/frontend/CouplePageScaffold.vue'
import PublicSpaceCard from '@/components/frontend/PublicSpaceCard.vue'
import { fetchPublicSpaces } from '@/api/gallery'
import { ensurePlazaSwitch } from '@/utils/plazaSwitch'
import { frontendLoggedIn } from '@/utils/auth'
import { useFrontendSpace } from '@/composables/useFrontendSpace'
import {
  SPACE_STATUS,
  canAccessSpaceModules,
  isUnavailableSpace,
  readSpaceErrorMessage,
} from '@/utils/spaceState'
import { formatCount } from '@/utils/spaceFormat'
import {
  PLAZA_LIST_PATH,
  buildReturnTarget,
  sanitizePlazaPageCount,
  withReturnState,
} from '@/utils/listViewState'
import { restoreScrollPosition } from '@/utils/scrollRestore'
import { useListViewSnapshot } from '@/composables/useListViewSnapshot'

const route = useRoute()
const {
  hasCoupleSpace,
  spaceStatus,
  spaceLoading,
  spaceError,
  refreshSpaceStatus,
} = useFrontendSpace()

/**
 * 空间等待另一半加入时也可预览首页与部分模块，因此同样展示返回入口。
 * 未登录、没有空间、空间冻结或归档都不提供该入口，避免把用户送进不可用空间。
 */
const showMySpaceEntry = computed(() => (
  frontendLoggedIn.value && canAccessSpaceModules(spaceStatus.value)
))

/**
 * 顶部提示条按身份互斥展示，同一时刻只出现一条：
 * 1. 未登录：引导登录后创建空间（原来详情页右侧的第一张卡片）。
 * 2. 已登录但没有空间：引导创建/绑定。
 * 3. 已登录但空间冻结/归档/待绑定，或状态读取失败：提示当前空间状态。
 */
const loginPromptVisible = computed(() => !frontendLoggedIn.value)

const showNoSpacePrompt = computed(() => (
  frontendLoggedIn.value
  && !spaceLoading.value
  && !spaceError.value
  && !hasCoupleSpace.value
))

const loginTarget = computed(() => ({
  path: '/login',
  query: { redirect: route.fullPath },
}))

const unavailablePrompt = computed(() => {
  if (!frontendLoggedIn.value) return null
  if (spaceLoading.value && !spaceStatus.value) return null

  // 网络异常但没有缓存空间：只提示重试，不误判为“没有空间”。
  if (spaceError.value && !spaceStatus.value) {
    return {
      icon: '!',
      iconClass: 'bg-sky-100 text-sky-500',
      badge: 'Unavailable',
      title: '恋爱空间状态暂时没有读取出来',
      description: spaceError.value,
      canRetry: true,
    }
  }

  if (!hasCoupleSpace.value) return null

  // 绑定成功（status=1）后空间就是可用的：此时不该再出现任何“不可用”提示，
  // 入口交给右上角的“回到我的恋爱空间”。这一步必须先于下面的状态兜底判断，
  // 否则正常空间会掉进最后的未映射分支，被误报为 Unavailable。
  if (!isUnavailableSpace(spaceStatus.value)) return null

  const status = Number(spaceStatus.value?.status)
  const spaceName = spaceStatus.value?.spaceName || '你的恋爱空间'

  if (status === SPACE_STATUS.WAITING) {
    return {
      icon: '◷',
      iconClass: 'bg-amber-100 text-amber-500',
      badge: 'Waiting For Partner',
      title: `${spaceName} 还在等待另一半加入`,
      description: '你可以先回到空间预览首页、相册、留言板和纪念日；故事会在对方加入后开放。',
      canRetry: false,
    }
  }
  if (status === SPACE_STATUS.FROZEN) {
    return {
      icon: '❄',
      iconClass: 'bg-sky-100 text-sky-500',
      badge: 'Frozen',
      title: `${spaceName} 已冻结`,
      description: '空间内容暂时不可用。',
      canRetry: true,
    }
  }
  if (status === SPACE_STATUS.ARCHIVED) {
    // 旧 status=3 数据只做兼容提示；用户端不再提供归档入口。
    return {
      icon: '▣',
      iconClass: 'bg-slate-100 text-slate-500',
      badge: 'Archived',
      title: `${spaceName} 已归档`,
      description: '私人内容不再加载，你仍然可以浏览广场里公开的空间。',
      canRetry: false,
    }
  }
  if (status === SPACE_STATUS.DELETED) {
    return {
      icon: '♥',
      iconClass: 'bg-rose-100 text-rose-500',
      badge: 'Unbound',
      title: '情侣空间已解除绑定',
      description: '你们现在都可以重新创建或加入情侣空间。',
      canRetry: false,
      canCreate: true,
    }
  }
  if (status === SPACE_STATUS.DESTROYED) {
    // 已销毁（status=6）对普通用户没有可用操作：只能等管理员从留档恢复，或重新创建/加入。
    return {
      icon: '♡',
      iconClass: 'bg-stone-100 text-stone-500',
      badge: 'Destroyed',
      title: '情侣空间已销毁',
      description: '空间与内容已从用户侧移除，只有平台管理员可以从留档协助恢复。',
      canRetry: false,
      canCreate: true,
    }
  }
  return {
    icon: '!',
    iconClass: 'bg-sky-100 text-sky-500',
    badge: 'Unavailable',
    title: `${spaceName} 暂时不可用`,
    description: '当前空间状态无法进入，你可以到空间页面查看详情，或稍后重试。',
    canRetry: true,
  }
})

const PAGE_SIZE = 9

/** 总开关关闭时整页展示关闭态；独立控制，不进入列表分页状态机。 */
const plazaClosed = ref(false)

const spaces = ref([])
const loading = ref(true)
const loadingMore = ref(false)
const loadError = ref('')
const loadMoreError = ref('')
const total = ref(0)
const current = ref(1)
let requestInFlight = false

/**
 * 广场浏览状态恢复：已加载页数 + 列表滚动位置。
 *
 * 快照只在 /plaza 这一条历史记录上；从公开空间详情返回时，
 * 先按快照补齐分页再还原滚动位置，列表内容与滚动距离保持一致。
 */
const {
  snapshot: savedListView,
  scheduleSave: scheduleListSnapshotSave,
} = useListViewSnapshot({
  route,
  collect: () => ({ loadedPages: current.value }),
})

let cancelScrollRestore = null

const hasMore = computed(() => !loading.value && spaces.value.length < total.value)

function fallbackMessage(error) {
  return readSpaceErrorMessage(error, '恋爱广场加载失败，请稍后重试')
}

async function loadPlaza({ reset = true } = {}) {
  if (requestInFlight) return
  requestInFlight = true

  if (reset) {
    loading.value = true
    loadError.value = ''
    loadMoreError.value = ''
    spaces.value = []
    total.value = 0
    current.value = 1
  } else {
    loadingMore.value = true
    loadMoreError.value = ''
  }

  const target = reset ? 1 : current.value + 1

  try {
    const { data } = await fetchPublicSpaces({ current: target, size: PAGE_SIZE })
    if (!data?.success) {
      throw new Error(data?.message || '恋爱广场加载失败')
    }
    if (!data.data || !Array.isArray(data.data.records)) {
      throw new Error('恋爱广场返回数据格式异常')
    }

    const records = data.data.records
    spaces.value = reset ? records : [...spaces.value, ...records]
    current.value = Number(data.data.current) || target
    total.value = Number(data.data.total) || spaces.value.length
    // 分页变化后记录已加载页数，返回/刷新时可以按同样页数补齐。
    scheduleListSnapshotSave()
  } catch (error) {
    if (reset) {
      loadError.value = fallbackMessage(error)
    } else {
      loadMoreError.value = fallbackMessage(error)
    }
  } finally {
    requestInFlight = false
    loading.value = false
    loadingMore.value = false
  }
}

function loadMore() {
  loadPlaza({ reset: false })
}

/** 打开公开情侣空间时携带来源列表信息，详情页返回后才能回到当前浏览位置。 */
function spaceLink(space) {
  return withReturnState(
    `/plaza/${space.spaceId}`,
    buildReturnTarget(route.fullPath || PLAZA_LIST_PATH),
  )
}

/**
 * 首屏加载：先按快照补齐已加载的页数，再还原滚动位置。
 *
 * 分页必须逐页追加，接口只支持 current/size；补齐失败（网络异常等）
 * 时保留已拿到的内容，滚动位置按实际高度尽力还原，不会卡住页面。
 */
async function init() {
  // 先确认恋爱广场总开关：关闭时直接渲染关闭态，不发起任何列表请求。
  const enabled = await ensurePlazaSwitch()
  if (!enabled) {
    plazaClosed.value = true
    loading.value = false
    return
  }

  const pending = savedListView.value
  const restorePages = sanitizePlazaPageCount(pending?.data?.loadedPages)
  const restoreScrollY = pending?.scrollY || 0

  await loadPlaza()
  if (loadError.value) return

  if (restorePages && restorePages > 1) {
    // 最多补到快照记录的页数；中途失败就停，已加载部分仍然可用。
    while (current.value < restorePages && hasMore.value && !loadMoreError.value) {
      await loadPlaza({ reset: false })
    }
  }

  if (restoreScrollY > 0) {
    await nextTick()
    cancelScrollRestore?.()
    cancelScrollRestore = restoreScrollPosition(restoreScrollY)
  }
}

onMounted(init)

onBeforeUnmount(() => {
  cancelScrollRestore?.()
  cancelScrollRestore = null
})
</script>

<style scoped>
.accent-text {
  background: linear-gradient(105deg, #9f1239 5%, #e11d48 54%, #db2777 100%);
  -webkit-background-clip: text;
  background-clip: text;
  color: transparent;
}
</style>
