<template>
  <section class="border-b border-stone-100 px-5 py-6" aria-labelledby="studio-home-cover">
    <div class="flex flex-wrap items-start justify-between gap-3">
      <div class="min-w-0">
        <h3 id="studio-home-cover" class="font-display text-base font-bold text-stone-900">空间封面照片</h3>
        <p class="mt-1 text-xs leading-5 text-stone-500">
          封面会展示在空间首页头图与恋爱广场卡片；公开空间更换后需要审核，广场先继续展示旧封面。
        </p>
      </div>
      <div class="flex shrink-0 flex-wrap items-center gap-2">
        <span v-if="dirty" class="text-[11px] font-medium text-amber-700" role="status">封面有未保存的修改</span>
        <button
          v-if="canEdit && !editing"
          type="button"
          class="btn-secondary"
          :data-cover-action="hasCover ? 'replace' : 'set'"
          @click="startEditing"
        >
          {{ hasCover ? '更换封面照片' : '设置封面照片' }}
        </button>
      </div>
    </div>

    <!-- 只读态：展示当前封面；未设置时给明确空态而不是空白区域 -->
    <div v-if="!editing" class="mt-5">
      <div
        class="relative overflow-hidden rounded-xl border border-stone-200 bg-stone-50"
        :class="hasCover ? 'aspect-[16/9] w-full max-w-md' : 'flex h-32 w-full max-w-md items-center justify-center'"
      >
        <img
          v-if="hasCover && !coverFailed"
          :src="coverUrl"
          alt="空间封面照片"
          class="h-full w-full object-cover"
          @error="coverFailed = true"
        >
        <p v-if="hasCover && coverFailed" class="px-4 text-center text-xs leading-5 text-stone-500">
          封面照片无法加载，请重新上传。
        </p>
        <p v-if="!hasCover" class="px-4 text-center text-xs leading-5 text-stone-400">
          还没有设置封面照片，默认使用空间照片墙的第一张照片。
        </p>
      </div>

      <p
        v-if="!canEdit && readOnlyReason"
        class="mt-3 max-w-md rounded-lg border border-stone-200 bg-stone-50/80 px-3.5 py-2.5 text-xs leading-5 text-stone-600"
        role="status"
      >
        {{ readOnlyReason }}
      </p>
    </div>

    <!-- 编辑态：上传 → 预览 → 保存 / 取消 -->
    <form v-else class="mt-5 max-w-md" novalidate @submit.prevent="submit">
      <SpaceImageField
        v-model="draftCover"
        input-id="studio-home-cover-file"
        label="封面照片"
        hint="建议使用横图（16:9）；支持 JPG、PNG、WebP、GIF，最大 5MB。"
        :disabled="busy"
        @uploading="onUploadingChange"
      />

      <p
        v-if="saveError"
        class="mt-3 rounded-lg border border-rose-200 bg-rose-50/80 px-3 py-2 text-xs leading-5 text-rose-700"
        role="alert"
      >
        {{ saveError }}
      </p>

      <div class="mt-4 flex flex-wrap items-center gap-2">
        <button
          type="submit"
          class="btn-primary"
          :disabled="busy || locked || uploading"
          :aria-busy="saving ? 'true' : 'false'"
        >
          {{ saving ? '保存中…' : '保存封面' }}
        </button>
        <button type="button" class="btn-secondary" :disabled="busy" @click="cancelEditing">
          取消
        </button>
        <span class="text-[11px] text-stone-400">取消不会上传，也不会改变已保存的封面。</span>
      </div>

      <p
        v-if="syncNotice"
        class="mt-3 flex flex-wrap items-center justify-between gap-2 rounded-lg border border-amber-200/80 bg-amber-50/85 px-3.5 py-2.5 text-xs leading-5 text-amber-800"
        role="status"
      >
        <span>{{ syncNotice }}</span>
        <button
          type="button"
          class="shrink-0 rounded px-2 py-1 font-semibold text-amber-900 underline underline-offset-2 transition hover:bg-amber-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-amber-400 disabled:cursor-not-allowed disabled:opacity-55"
          :disabled="busy"
          @click="retrySync"
        >
          {{ retryingSync ? '同步中…' : '只重试同步' }}
        </button>
      </p>
    </form>
  </section>
</template>

<script setup>
/**
 * 「设置 / 更换封面照片」区块（空间编辑 → 首页）。
 *
 * 封面照片保存在 couple_space.cover_image，是空间级唯一事实来源：
 * - 写入走 POST /space/home/cover/save，服务端自己会接入公开审核；
 * - 本组件只负责预览、上传草稿、保存与取消，不碰上级表单的其他字段；
 * - 上传复用 SpaceImageField，提交锁复用 useSpaceSettingsWriteLock，
 *   与空间设置页其他写操作共用同一把锁，避免交叉写。
 *
 * 准入条件与后端接口一致：由父组件按 canEditSpaceContent 传入 canEdit，
 * 服务端仍会二次校验成员关系与空间状态。
 */
import { computed, ref, watch } from 'vue'
import SpaceImageField from '@/components/frontend/space-studio/SpaceImageField.vue'
import { useFrontendSpace } from '@/composables/useFrontendSpace'
import { useSpaceSettingsWriteLock } from '@/composables/useSpaceSettingsWriteLock'
import { saveSpaceCover } from '@/api/spaceContent'
import { isSafeImageUrl } from '@/utils/spaceContent'
import { readSpaceErrorMessage } from '@/utils/spaceState'
import { SAVE_FEEDBACK_KIND } from '@/utils/saveFeedback'

/** SpaceHomeVO 只有 reviewPending / reviewRestored / reviewMessage，这里映射成页面级反馈。 */
function coverFeedback(saved) {
  const restored = saved?.reviewRestored === true
  const pending = saved?.reviewPending === true
  const message = String(saved?.reviewMessage || '').trim()
  if (restored) {
    return {
      message: message || '封面已恢复为当前公开版本，本次未产生新的审核项',
      kind: SAVE_FEEDBACK_KIND.RESTORED,
      reviewStatus: '',
    }
  }
  if (pending) {
    return {
      message: message || '封面照片已保存，等待审核通过后才会在广场展示',
      kind: SAVE_FEEDBACK_KIND.STALE,
      reviewStatus: 'PENDING',
      published: true,
    }
  }
  return {
    message: message || '封面照片已更新',
    kind: SAVE_FEEDBACK_KIND.SUCCESS,
    reviewStatus: '',
  }
}

const props = defineProps({
  /** 是否允许设置/更换封面（由父组件按 canEditSpaceContent 计算）。 */
  canEdit: { type: Boolean, default: false },
  /** 只读原因：允许编辑时为空字符串。 */
  readOnlyReason: { type: String, default: '' },
})

const emit = defineEmits(['saved', 'update:dirty'])

const {
  spaceStatus,
  refreshSpaceStatusAfterLifecycleAction,
  spaceError,
} = useFrontendSpace()
const { isLocked, begin, end } = useSpaceSettingsWriteLock()

const editing = ref(false)
const saving = ref(false)
const retryingSync = ref(false)
const uploading = ref(false)
const saveError = ref('')
const syncNotice = ref('')
const coverFailed = ref(false)
/** 编辑态草稿：只由用户上传/清除改变，后台刷新不覆盖。 */
const draftCover = ref('')

const busy = computed(() => saving.value || retryingSync.value)
const locked = computed(() => isLocked())
/** 已保存的封面（服务端确认值），用于入口文案与只读展示。 */
const savedCover = computed(() => {
  const value = String(spaceStatus.value?.coverImage || '').trim()
  return isSafeImageUrl(value) ? value : ''
})
const hasCover = computed(() => savedCover.value !== '')
const coverUrl = computed(() => savedCover.value)
/** 编辑态草稿与已保存值不一致时，页面级 dirty 必须亮起，离开时才会被拦截。 */
const dirty = computed(() => editing.value
  && String(draftCover.value || '').trim() !== savedCover.value)

watch(dirty, value => emit('update:dirty', value), { immediate: true })

watch(
  () => spaceStatus.value?.spaceId,
  () => {
    editing.value = false
    saveError.value = ''
    syncNotice.value = ''
    coverFailed.value = false
  },
)

watch(savedCover, () => {
  coverFailed.value = false
})

/** 服务端已不允许编辑（另一半加入 / 状态变化）时立刻退出编辑态。 */
watch(
  () => props.canEdit,
  (allowed) => {
    if (allowed) return
    editing.value = false
    saveError.value = ''
  },
)

function startEditing() {
  if (!props.canEdit || editing.value) return
  saveError.value = ''
  syncNotice.value = ''
  // 编辑草稿从「已保存的封面」重建，不沿用上一次未保存的改动。
  draftCover.value = savedCover.value
  editing.value = true
}

function cancelEditing() {
  if (saving.value) return
  draftCover.value = savedCover.value
  editing.value = false
  saveError.value = ''
  syncNotice.value = ''
}

/** 供父组件「重置」使用：把草稿恢复为服务端确认值。 */
function reset() {
  draftCover.value = savedCover.value
  saveError.value = ''
  syncNotice.value = ''
}

function onUploadingChange(value) {
  uploading.value = Boolean(value)
}

async function retrySync() {
  if (busy.value) return
  retryingSync.value = true
  try {
    await refreshSpaceStatusAfterLifecycleAction({ force: true })
    syncNotice.value = spaceError.value === '' ? '' : '封面已保存，但状态同步仍然失败，请检查网络后再试。'
  } finally {
    retryingSync.value = false
  }
}

async function submit() {
  if (!props.canEdit) {
    saveError.value = '当前状态不允许修改封面照片，请刷新空间状态后再试。'
    return
  }
  if (busy.value || uploading.value || !begin('space-cover')) return
  saveError.value = ''
  syncNotice.value = ''

  const nextCover = String(draftCover.value || '').trim()
  if (nextCover && !isSafeImageUrl(nextCover)) {
    saveError.value = '封面图片地址无效，请重新上传。'
    end()
    return
  }
  // 未修改时不发无意义请求：直接退出编辑态。
  if (nextCover === savedCover.value) {
    editing.value = false
    end()
    return
  }

  saving.value = true
  try {
    const { data } = await saveSpaceCover({ coverImage: nextCover })
    if (!data?.success) {
      saveError.value = data?.message || '封面保存失败，请稍后重试'
      return
    }

    const saved = data.data && typeof data.data === 'object' ? data.data : null
    if (saved && typeof saved.coverImage === 'string') {
      draftCover.value = String(saved.coverImage || '').trim()
    }
    await refreshSpaceStatusAfterLifecycleAction({ force: true })
    if (spaceError.value === '') {
      editing.value = false
      // 公开空间的封面修改会进入审核：交给页面级保存提示说明「广场仍展示旧版本」。
      emit('saved', { ...coverFeedback(saved), dirtyAfterSave: dirty.value })
    } else {
      // 保存明确成功、只是后续查询失败：不能说成保存失败，也不能自动重发。
      syncNotice.value = '封面照片已保存，但状态同步失败。你看到的内容可能需要刷新后才会更新。'
      emit('saved', {
        message: '封面照片已保存，但状态同步失败',
        kind: SAVE_FEEDBACK_KIND.STALE,
        dirtyAfterSave: dirty.value,
      })
    }
  } catch (error) {
    saveError.value = readSpaceErrorMessage(error, '封面保存失败，请稍后重试')
  } finally {
    saving.value = false
    end()
  }
}

/** 供父组件判断是否存在未保存草稿（切换栏目 / 离开页面时拦截）。 */
function hasUnsavedChanges() {
  return dirty.value
}

defineExpose({
  startEditing,
  cancelEditing,
  reset,
  hasUnsavedChanges,
  isEditing: () => editing.value,
})
</script>
