<template>
  <CouplePageScaffold>
    <main class="relative z-10">
      <div class="mx-auto w-full max-w-3xl px-4 py-8 sm:px-6 sm:py-10 lg:px-8">
        <FrontendPageHeader
          title="个人设置"
          description="头像、昵称与登录方式。"
          heading-id="profile-page-heading"
        />

        <!-- 情侣空间设置：紧凑的独立入口，沿用现有空间状态与跳转逻辑。 -->
        <section
          class="mt-5 rounded-xl border border-stone-200/80 bg-white px-4 py-3.5 sm:px-5"
          aria-labelledby="profile-space-settings-heading"
        >
          <div class="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between sm:gap-6">
            <div class="min-w-0">
              <h2 id="profile-space-settings-heading" class="text-sm font-semibold text-stone-900">情侣空间设置</h2>
              <p class="mt-1 text-xs leading-5 text-stone-500">{{ spaceSettingsHint }}</p>
            </div>
            <RouterLink
              v-if="hasLiveSpace(spaceStatus)"
              to="/space/setup"
              class="btn-secondary shrink-0"
            >
              打开空间设置
              <svg class="h-3.5 w-3.5" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true">
                <path d="M5 12h14m-5-5 5 5-5 5" stroke-linecap="round" stroke-linejoin="round" />
              </svg>
            </RouterLink>
            <RouterLink v-else to="/space/setup" class="btn-secondary shrink-0">
              创建或绑定情侣空间
            </RouterLink>
          </div>
        </section>

        <div v-if="loading" class="panel mt-5 px-6 py-14 text-center text-sm text-stone-500">
          正在读取个人资料…
        </div>

        <template v-else>
          <!-- 个人资料：只读展示，编辑操作统一收进弹窗。 -->
          <section class="panel mt-5" aria-labelledby="profile-personal-heading">
            <header class="flex flex-wrap items-start justify-between gap-3 border-b border-stone-100 px-5 py-4 sm:px-6">
              <div class="min-w-0">
                <h2 id="profile-personal-heading" class="text-base font-semibold text-stone-900">个人资料</h2>
                <p class="mt-1 text-xs leading-5 text-stone-500">头像、昵称与用户名会显示在情侣空间和公开内容中。</p>
              </div>
              <button
                type="button"
                class="btn-secondary shrink-0"
                @click="openEditDialog"
              >
                编辑资料
              </button>
            </header>

            <div class="flex flex-col gap-5 px-5 py-5 sm:flex-row sm:items-start sm:gap-6 sm:px-6">
              <!-- 有头像图时透明底且不渲染首字母，圆形等非方形头像不会透出红色底色；无图或加载失败回退到首字母占位。 -->
              <div
                class="relative flex h-20 w-20 shrink-0 items-center justify-center overflow-hidden rounded-2xl text-xl font-bold text-white"
                :class="savedAvatarVisible ? 'bg-transparent' : 'bg-rose-600'"
              >
                <template v-if="!savedAvatarVisible">{{ initials(saved.displayName) }}</template>
                <img
                  v-else
                  :src="saved.avatar"
                  alt="当前头像"
                  class="absolute inset-0 h-full w-full object-cover"
                  @error="savedAvatarBroken = true"
                >
              </div>

              <dl class="min-w-0 flex-1 divide-y divide-stone-100">
                <div class="grid gap-1 py-3 first:pt-0 sm:grid-cols-[6rem_minmax(0,1fr)] sm:gap-5">
                  <dt class="text-xs font-semibold text-stone-500">昵称</dt>
                  <dd class="break-words text-sm font-medium text-stone-900">{{ saved.displayName || '未设置' }}</dd>
                </div>
                <div class="grid gap-1 py-3 sm:grid-cols-[6rem_minmax(0,1fr)] sm:gap-5">
                  <dt class="text-xs font-semibold text-stone-500">用户名</dt>
                  <dd class="min-w-0">
                    <p class="break-words text-sm font-medium text-stone-900">{{ saved.username || '未设置' }}</p>
                    <p v-if="usernameChangeLocked" class="mt-1 text-xs leading-5 text-stone-500">
                      下次可编辑日期：{{ usernameChangeAvailableAtText }}
                    </p>
                    <p v-else class="mt-1 text-xs leading-5 text-stone-500">用户名可用于网页登录，30 天可修改一次。</p>
                  </dd>
                </div>
              </dl>
            </div>
          </section>

          <!-- 账号安全：只展示状态与操作入口，具体操作在弹窗内完成。 -->
          <section class="panel mt-5" aria-labelledby="profile-security-heading">
            <header class="border-b border-stone-100 px-5 py-4 sm:px-6">
              <h2 id="profile-security-heading" class="text-base font-semibold text-stone-900">账号安全</h2>
              <p class="mt-1 text-xs leading-5 text-stone-500">邮箱与密码用于登录；修改前需要通过邮箱验证码或当前密码确认。</p>
            </header>

            <div class="divide-y divide-stone-100 px-5 sm:px-6">
              <!-- 邮箱 -->
              <div class="flex flex-col gap-3 py-4 sm:flex-row sm:items-center sm:justify-between sm:gap-6">
                <div class="min-w-0">
                  <p class="text-sm font-semibold text-stone-900">邮箱</p>
                  <p class="mt-0.5 break-all text-sm text-stone-700">{{ saved.email || '未绑定' }}</p>
                  <p class="mt-1 text-xs leading-5 text-stone-500">
                    {{ saved.email ? '可用于邮箱验证码登录。' : '绑定后可以使用邮箱验证码登录。' }}
                  </p>
                </div>
                <div class="flex flex-wrap gap-2 sm:justify-end">
                  <button type="button" class="btn-secondary" @click="openEmailDialog('BIND')">
                    {{ saved.email ? '更换邮箱' : '添加邮箱' }}
                  </button>
                  <button v-if="saved.email" type="button" class="btn-danger" @click="openEmailDialog('CLEAR')">
                    清除邮箱
                  </button>
                </div>
              </div>

              <!-- 密码 -->
              <div class="flex flex-col gap-3 py-4 sm:flex-row sm:items-center sm:justify-between sm:gap-6">
                <div class="min-w-0">
                  <p class="text-sm font-semibold text-stone-900">密码</p>
                  <p class="mt-0.5 text-sm text-stone-700">{{ saved.passwordSet ? '已设置' : '未设置' }}</p>
                  <p class="mt-1 text-xs leading-5 text-stone-500">
                    {{ saved.passwordSet ? '修改密码后需要重新登录。' : '设置后可用用户名或已绑定邮箱加密码登录。' }}
                  </p>
                </div>
                <button
                  type="button"
                  class="btn-secondary shrink-0 self-start sm:self-auto"
                  @click="openPasswordDialog"
                >
                  {{ saved.passwordSet ? '修改密码' : '设置密码' }}
                </button>
              </div>
            </div>
          </section>
        </template>
      </div>
    </main>

    <!-- 编辑资料：昵称、用户名与头像；头像上传独立生效。 -->
    <SpaceStudioDialog
      :model-value="activeDialog === 'PROFILE'"
      title="编辑资料"
      width="min(560px, calc(100vw - 24px))"
      :before-close="done => handleBeforeClose('PROFILE', done)"
      @update:model-value="value => handleDialogToggle('PROFILE', value)"
      @closed="handleDialogClosed('PROFILE')"
    >
      <div class="flex flex-col gap-4 rounded-xl bg-stone-50 p-4 sm:flex-row sm:items-center">
        <div
          class="relative flex h-16 w-16 shrink-0 items-center justify-center overflow-hidden rounded-xl text-lg font-bold text-white"
          :class="draftAvatarVisible ? 'bg-transparent' : 'bg-rose-600'"
        >
          <template v-if="!draftAvatarVisible">{{ initials(profileDraft.displayName || saved.displayName) }}</template>
          <img
            v-else
            :src="profileDraft.avatar"
            alt="当前头像"
            class="absolute inset-0 h-full w-full object-cover"
            @error="draftAvatarBroken = true"
          >
        </div>
        <div class="min-w-0 flex-1">
          <p class="text-sm font-semibold text-stone-900">头像</p>
          <p class="mt-1 text-xs leading-5 text-stone-500">支持 JPG、PNG、WebP、GIF，最大 5MB；上传后立即生效。</p>
          <p v-if="avatarError" class="mt-1 text-xs font-medium text-rose-600" role="alert">{{ avatarError }}</p>
          <p v-else-if="avatarNotice" class="mt-1 text-xs font-medium text-emerald-600" role="status">{{ avatarNotice }}</p>
          <button
            type="button"
            class="btn-secondary mt-2"
            :disabled="avatarUploading || profileSaving"
            @click="avatarInput?.click()"
          >
            {{ avatarUploading ? '上传中…' : '更换头像' }}
          </button>
          <input
            ref="avatarInput"
            class="hidden"
            type="file"
            accept="image/jpeg,image/png,image/webp,image/gif"
            @change="onAvatarSelected"
          >
        </div>
      </div>

      <form id="profile-edit-form" class="mt-4 space-y-4" novalidate @submit.prevent="saveProfile">
        <div>
          <label for="profile-display-name" class="field-label">昵称</label>
          <input
            id="profile-display-name"
            v-model="profileDraft.displayName"
            maxlength="20"
            autocomplete="nickname"
            class="field-input"
            placeholder="请输入昵称"
            :disabled="profileSaving"
          >
          <p class="field-hint">昵称会显示在留言和回复中。</p>
        </div>
        <div>
          <label for="profile-username" class="field-label">用户名</label>
          <input
            id="profile-username"
            v-model="profileDraft.username"
            maxlength="20"
            autocomplete="username"
            autocapitalize="off"
            spellcheck="false"
            class="field-input"
            placeholder="请输入用户名"
            :disabled="profileSaving || usernameChangeLocked"
          >
          <p v-if="usernameChangeLocked" class="field-hint">
            下次可编辑日期：{{ usernameChangeAvailableAtText }}
          </p>
          <p v-else class="field-hint">4-20 位英文字母、数字或下划线，且至少包含一个英文字母；30 天可修改一次。</p>
        </div>
        <p v-if="profileError" class="text-xs font-medium text-rose-600" role="alert">{{ profileError }}</p>
      </form>

      <template #footer>
        <div class="flex w-full flex-wrap justify-end gap-2">
          <button type="button" class="btn-secondary" :disabled="profileSaving || avatarUploading" @click="closeDialog('PROFILE')">
            取消
          </button>
          <button type="submit" form="profile-edit-form" class="btn-primary" :disabled="profileSaving || avatarUploading">
            {{ profileSaving ? '保存中…' : '保存资料' }}
          </button>
        </div>
      </template>
    </SpaceStudioDialog>

    <!-- 邮箱：添加 / 更换与清除共用同一弹窗，按场景切换内容。 -->
    <SpaceStudioDialog
      :model-value="activeDialog === 'EMAIL'"
      :title="emailMode === 'CLEAR' ? '清除邮箱' : (saved.email ? '更换邮箱' : '添加邮箱')"
      width="min(520px, calc(100vw - 24px))"
      :before-close="done => handleBeforeClose('EMAIL', done)"
      @update:model-value="value => handleDialogToggle('EMAIL', value)"
      @closed="handleDialogClosed('EMAIL')"
    >
      <form v-if="emailMode === 'CLEAR'" id="profile-email-form" novalidate @submit.prevent="clearEmail">
        <p class="break-all text-xs leading-5 text-stone-600">
          验证码会发送到当前绑定的 {{ saved.email }}，验证通过后才会清除邮箱。
        </p>
        <div class="mt-3">
          <label for="profile-clear-email-code" class="field-label">验证码</label>
          <div class="mt-2 flex gap-2">
            <input
              id="profile-clear-email-code"
              v-model="clearEmailCode"
              type="text"
              inputmode="numeric"
              autocomplete="one-time-code"
              :maxlength="EMAIL_CODE_LENGTH"
              class="field-input !mt-0 min-w-0 flex-1"
              placeholder="6 位验证码"
              :disabled="emailSaving"
            >
            <button
              type="button"
              class="btn-secondary shrink-0"
              :disabled="emailCodeSending || clearEmailCountdown > 0 || emailSaving"
              @click="sendEmailCode('CLEAR')"
            >
              {{ emailCodeSending ? '发送中…' : formatCountdown(clearEmailCountdown) }}
            </button>
          </div>
        </div>
        <p v-if="emailNotice" class="mt-2 text-xs leading-5 text-stone-500" role="status">{{ emailNotice }}</p>
        <p v-if="emailError" class="mt-2 text-xs font-medium text-rose-600" role="alert">{{ emailError }}</p>
      </form>

      <form v-else id="profile-email-form" novalidate @submit.prevent="bindEmail">
        <div>
          <label for="profile-email" class="field-label">新邮箱</label>
          <input
            id="profile-email"
            v-model="emailForm.email"
            type="email"
            inputmode="email"
            autocomplete="email"
            maxlength="128"
            class="field-input"
            placeholder="请输入邮箱"
            :disabled="emailSaving"
          >
        </div>
        <div class="mt-3">
          <label for="profile-email-code" class="field-label">验证码</label>
          <div class="mt-2 flex gap-2">
            <input
              id="profile-email-code"
              v-model="emailForm.code"
              type="text"
              inputmode="numeric"
              autocomplete="one-time-code"
              :maxlength="EMAIL_CODE_LENGTH"
              class="field-input !mt-0 min-w-0 flex-1"
              placeholder="6 位验证码"
              :disabled="emailSaving"
            >
            <button
              type="button"
              class="btn-secondary shrink-0"
              :disabled="emailCodeSending || emailCountdown > 0 || emailSaving"
              @click="sendEmailCode('BIND')"
            >
              {{ emailCodeSending ? '发送中…' : formatCountdown(emailCountdown) }}
            </button>
          </div>
        </div>
        <p v-if="emailNotice" class="mt-2 text-xs leading-5 text-stone-500" role="status">{{ emailNotice }}</p>
        <p v-if="emailError" class="mt-2 text-xs font-medium text-rose-600" role="alert">{{ emailError }}</p>
      </form>

      <template #footer>
        <div class="flex w-full flex-wrap justify-end gap-2">
          <button type="button" class="btn-secondary" :disabled="emailSaving" @click="closeDialog('EMAIL')">
            取消
          </button>
          <button
            type="submit"
            form="profile-email-form"
            :class="emailMode === 'CLEAR' ? 'btn-danger' : 'btn-primary'"
            :disabled="emailSaving || emailCodeSending"
          >
            {{ emailSaving ? '提交中…' : (emailMode === 'CLEAR' ? '确认清除邮箱' : (saved.email ? '确认更换邮箱' : '确认添加邮箱')) }}
          </button>
        </div>
      </template>
    </SpaceStudioDialog>

    <!-- 密码：首次设置无需当前密码，已设置时验证当前密码。 -->
    <SpaceStudioDialog
      :model-value="activeDialog === 'PASSWORD'"
      :title="saved.passwordSet ? '修改密码' : '设置密码'"
      width="min(520px, calc(100vw - 24px))"
      :before-close="done => handleBeforeClose('PASSWORD', done)"
      @update:model-value="value => handleDialogToggle('PASSWORD', value)"
      @closed="handleDialogClosed('PASSWORD')"
    >
      <form id="profile-password-form" novalidate @submit.prevent="changePassword">
        <div v-if="saved.passwordSet">
          <label for="current-password" class="field-label">当前密码</label>
          <input
            id="current-password"
            v-model="passwordForm.current"
            type="password"
            autocomplete="current-password"
            class="field-input"
            placeholder="请输入当前密码"
            :disabled="passwordSaving"
          >
        </div>
        <div :class="saved.passwordSet ? 'mt-3' : ''">
          <label for="new-password" class="field-label">新密码</label>
          <input
            id="new-password"
            v-model="passwordForm.next"
            type="password"
            minlength="6"
            maxlength="64"
            autocomplete="new-password"
            class="field-input"
            placeholder="6-64 个字符"
            :disabled="passwordSaving"
          >
        </div>
        <div class="mt-3">
          <label for="confirm-password" class="field-label">确认新密码</label>
          <input
            id="confirm-password"
            v-model="passwordForm.confirm"
            type="password"
            minlength="6"
            maxlength="64"
            autocomplete="new-password"
            class="field-input"
            placeholder="请再次输入新密码"
            :disabled="passwordSaving"
          >
        </div>
        <p v-if="passwordError" class="mt-2 text-xs font-medium text-rose-600" role="alert">{{ passwordError }}</p>
        <p v-else class="mt-2 text-xs leading-5 text-stone-500">
          {{ saved.passwordSet ? '修改密码后需要重新登录。' : '设置后可用用户名或已绑定邮箱加密码登录。' }}
        </p>
      </form>

      <template #footer>
        <div class="flex w-full flex-wrap justify-end gap-2">
          <button type="button" class="btn-secondary" :disabled="passwordSaving" @click="closeDialog('PASSWORD')">
            取消
          </button>
          <button type="submit" form="profile-password-form" class="btn-primary" :disabled="passwordSaving">
            {{ passwordSaving ? '保存中…' : (saved.passwordSet ? '确认修改密码' : '确认设置密码') }}
          </button>
        </div>
      </template>
    </SpaceStudioDialog>
  </CouplePageScaffold>
</template>

<script setup>
import { computed, onBeforeUnmount, onMounted, reactive, ref, watch } from 'vue'
import { useRouter } from 'vue-router'
import { ElMessage } from 'element-plus'
import 'element-plus/es/components/message/style/css'
import api from '@/axios'
import CouplePageScaffold from '@/components/frontend/CouplePageScaffold.vue'
import FrontendPageHeader from '@/components/frontend/FrontendPageHeader.vue'
import SpaceStudioDialog from '@/components/frontend/space-studio/SpaceStudioDialog.vue'
import { clearFrontendSession, setFrontendAvatar, setFrontendProfile } from '@/utils/auth'
import { encryptPassword } from '@/utils/loginCrypto'
import { useFrontendSpace } from '@/composables/useFrontendSpace'
import { hasLiveSpace, isDestroyedSpace, isUnboundSpace } from '@/utils/spaceState'
import {
  CODE_LENGTH as EMAIL_CODE_LENGTH,
  RESEND_SECONDS as EMAIL_RESEND_SECONDS,
  formatCountdown,
  isValidEmail,
  isValidUsername,
  normalizeEmail,
} from '@/utils/emailLoginForm'

const router = useRouter()
const { spaceStatus, hasCoupleSpace } = useFrontendSpace()
const spaceSettingsHint = computed(() => {
  if (isUnboundSpace(spaceStatus.value)) {
    return '情侣空间已解除绑定，你可以重新创建或加入情侣空间。'
  }
  if (isDestroyedSpace(spaceStatus.value)) {
    return '情侣空间已销毁，如有需要请联系管理员协助恢复。你也可以重新创建或加入情侣空间。'
  }
  if (hasLiveSpace(spaceStatus.value)) {
    return '查看空间状态、公开设置与解绑申请。'
  }
  return hasCoupleSpace.value
    ? '空间状态正在读取中，稍后即可进入空间设置。'
    : '创建或绑定情侣空间后，可以在这里进入空间设置。'
})

const loading = ref(true)

/** 已保存的服务端资料：页面展示与会话同步都以此为准。 */
const saved = reactive({
  username: '',
  displayName: '',
  avatar: '',
  usernameChangeAvailableAt: '',
  passwordSet: false,
  email: '',
})

/** 编辑资料弹窗中的草稿：只允许通过保存或取消结束，头像独立上传。 */
const profileDraft = reactive({ username: '', displayName: '', avatar: '' })
const avatarUploading = ref(false)
const avatarInput = ref(null)
const profileSaving = ref(false)
const profileError = ref('')
const avatarError = ref('')
const avatarNotice = ref('')

/**
 * 头像图加载失败标记：失败时回退到首字母占位，头像地址变化后清除并重新加载。
 * 有图可展示时容器用透明底且不渲染首字母，圆形等非方形头像不会透出红色底色。
 */
const savedAvatarBroken = ref(false)
const draftAvatarBroken = ref(false)
watch(() => saved.avatar, () => {
  savedAvatarBroken.value = false
})
watch(() => profileDraft.avatar, () => {
  draftAvatarBroken.value = false
})
const savedAvatarVisible = computed(() => Boolean(saved.avatar) && !savedAvatarBroken.value)
const draftAvatarVisible = computed(() => Boolean(profileDraft.avatar) && !draftAvatarBroken.value)

const emailForm = reactive({ email: '', code: '' })
const clearEmailCode = ref('')
const emailSaving = ref(false)
const emailCodeSending = ref(false)
const emailNotice = ref('')
const emailError = ref('')
const emailCountdown = ref(0)
const clearEmailCountdown = ref(0)
const emailTimers = { BIND: null, CLEAR: null }

const passwordForm = reactive({ current: '', next: '', confirm: '' })
const passwordSaving = ref(false)
const passwordError = ref('')

/** 同一时刻只允许一个弹窗：'' | 'PROFILE' | 'EMAIL' | 'PASSWORD'。 */
const activeDialog = ref('')
/** 邮箱弹窗场景：BIND-添加/更换；CLEAR-清除。 */
const emailMode = ref('BIND')
/** 关闭后把焦点交还给触发按钮（Element Plus 默认也会尝试恢复，这里兜底）。 */
let lastTrigger = null

const usernameChangeLocked = computed(() => {
  const timestamp = Date.parse(String(saved.usernameChangeAvailableAt || '').replace(' ', 'T'))
  return Number.isFinite(timestamp) && Date.now() < timestamp
})
const usernameChangeAvailableAtText = computed(() => formatUsernameChangeAvailableAt(saved.usernameChangeAvailableAt))

function initials(name) {
  return String(name || '恋人').trim().slice(0, 2).toUpperCase()
}

function formatUsernameChangeAvailableAt(value) {
  if (!value) return ''
  const text = String(value)
  const dateParts = text.slice(0, 10).split('-')
  if (dateParts.length !== 3) return text
  const year = Number(dateParts[0])
  const month = Number(dateParts[1])
  const day = Number(dateParts[2])
  if (![year, month, day].every(Number.isInteger)) return text.slice(0, 10)
  const displayDate = new Date(year, month - 1, day)
  displayDate.setDate(displayDate.getDate() + 1)
  const displayMonth = String(displayDate.getMonth() + 1).padStart(2, '0')
  const displayDay = String(displayDate.getDate()).padStart(2, '0')
  return `${displayDate.getFullYear()}年${displayMonth}月${displayDay}日`
}

/**
 * 应用服务端资料到只读展示区，并同步会话中的昵称 / 头像。
 *
 * 草稿独立存放，服务端响应永远不会覆盖弹窗里正在编辑的值。
 */
function applySavedProfile(profile) {
  saved.username = profile?.username || ''
  saved.displayName = profile?.displayName || ''
  saved.avatar = profile?.avatar || ''
  saved.usernameChangeAvailableAt = profile?.usernameChangeAvailableAt || ''
  saved.passwordSet = profile?.passwordSet === true
  saved.email = normalizeEmail(profile?.email)
  setFrontendProfile(profile)
}

function rememberTrigger() {
  if (typeof document === 'undefined') return
  lastTrigger = document.activeElement instanceof HTMLElement ? document.activeElement : null
}

function restoreTriggerFocus() {
  if (!lastTrigger || !lastTrigger.isConnected) return
  lastTrigger.focus()
  lastTrigger = null
}

async function loadProfile() {
  loading.value = true
  try {
    const { data } = await api.post('/user/profile')
    if (!data.success || !data.data) throw new Error(data.message || '个人资料加载失败')
    applySavedProfile(data.data)
  } catch (error) {
    ElMessage.error(error.response?.data?.message || error.message || '个人资料加载失败')
  } finally {
    loading.value = false
  }
}

/* ===================== 弹窗通用控制 ===================== */

function isDialogBusy(kind) {
  if (kind === 'PROFILE') return profileSaving.value || avatarUploading.value
  if (kind === 'EMAIL') return emailSaving.value
  if (kind === 'PASSWORD') return passwordSaving.value
  return false
}

/** 保存中不允许 Esc、遮罩或关闭按钮关闭弹窗。 */
function handleBeforeClose(kind, done) {
  if (isDialogBusy(kind)) return
  done()
}

/** 点击取消：与关闭按钮一致，保存中不生效。 */
function closeDialog(kind) {
  if (isDialogBusy(kind)) return
  activeDialog.value = ''
}

/** SpaceStudioDialog 的 el-dialog 自身关闭（Esc / 关闭按钮）时同步单一弹窗状态。 */
function handleDialogToggle(kind, visible) {
  if (visible) {
    activeDialog.value = kind
    return
  }
  if (activeDialog.value === kind) activeDialog.value = ''
}

function handleDialogClosed(kind) {
  if (kind === 'PROFILE') resetProfileDraft()
  if (kind === 'EMAIL') clearEmailDrafts()
  if (kind === 'PASSWORD') clearPasswordDraft()
  if (activeDialog.value === '') restoreTriggerFocus()
}

/* ===================== 编辑资料 ===================== */

function resetProfileDraft() {
  profileDraft.username = saved.username
  profileDraft.displayName = saved.displayName
  profileDraft.avatar = saved.avatar
  // 头像地址没变时 watch 不会触发：每次打开弹窗都重新尝试加载，而不是一直停留在失败占位。
  draftAvatarBroken.value = false
  profileError.value = ''
  avatarError.value = ''
  avatarNotice.value = ''
}

function openEditDialog() {
  rememberTrigger()
  resetProfileDraft()
  activeDialog.value = 'PROFILE'
}

async function saveProfile() {
  profileError.value = ''
  const username = profileDraft.username
  const displayName = profileDraft.displayName.trim()
  const usernameChanged = username !== saved.username
  // 只有实际修改用户名时才套用新规则；保留旧用户名的账号仍可修改昵称。
  if (usernameChanged && !isValidUsername(username)) {
    profileError.value = '用户名需为 4-20 位英文字母、数字或下划线，且至少包含一个英文字母。'
    return
  }
  if (usernameChanged && usernameChangeLocked.value) {
    profileError.value = '用户名修改后 30 天内不能再次修改。'
    return
  }
  if (!displayName) {
    profileError.value = '请输入昵称。'
    return
  }
  if (profileSaving.value) return
  profileSaving.value = true
  try {
    const { data } = await api.post('/user/profile/update', { username, displayName })
    if (!data.success || !data.data) throw new Error(data.message || '保存失败')
    applySavedProfile(data.data)
    activeDialog.value = ''
    ElMessage.success('资料已保存')
  } catch (error) {
    profileError.value = error.response?.data?.message || error.message || '保存失败，请稍后重试。'
  } finally {
    profileSaving.value = false
  }
}

async function onAvatarSelected(event) {
  const input = event.target
  const file = input.files?.[0]
  input.value = ''
  avatarError.value = ''
  avatarNotice.value = ''
  if (!file) return
  if (!['image/jpeg', 'image/png', 'image/webp', 'image/gif'].includes(file.type) || file.size > 5 * 1024 * 1024) {
    avatarError.value = '请选择 5MB 以内的 JPG、PNG、WebP 或 GIF 图片。'
    return
  }
  const body = new FormData()
  body.append('file', file)
  avatarUploading.value = true
  try {
    const { data } = await api.post('/user/profile/avatar', body, {
      headers: { 'Content-Type': 'multipart/form-data' },
    })
    if (!data.success || !data.data) throw new Error(data.message || '头像上传失败')
    // 头像接口只负责头像：直接刷新展示和会话，不触碰昵称 / 用户名草稿。
    saved.avatar = data.data.avatar || ''
    profileDraft.avatar = saved.avatar
    setFrontendAvatar(saved.avatar)
    avatarNotice.value = '头像已更新'
  } catch (error) {
    avatarError.value = error.response?.data?.message || error.message || '头像上传失败，请稍后重试。'
  } finally {
    avatarUploading.value = false
  }
}

/* ===================== 邮箱 ===================== */

/** 关闭 / 切换场景时清理验证码与错误，但保留尚未结束的发送冷却。 */
function clearEmailDrafts() {
  emailForm.email = ''
  emailForm.code = ''
  clearEmailCode.value = ''
  emailError.value = ''
  emailNotice.value = ''
}

function openEmailDialog(mode) {
  rememberTrigger()
  clearEmailDrafts()
  emailMode.value = mode
  activeDialog.value = 'EMAIL'
}

function stopEmailCountdown(scene) {
  if (emailTimers[scene]) {
    clearInterval(emailTimers[scene])
    emailTimers[scene] = null
  }
}

function stopAllEmailCountdowns() {
  stopEmailCountdown('BIND')
  stopEmailCountdown('CLEAR')
}

function startEmailCountdown(scene) {
  const target = scene === 'CLEAR' ? clearEmailCountdown : emailCountdown
  target.value = EMAIL_RESEND_SECONDS
  // 只重置当前场景的计时器：另一场景的冷却继续有效。
  stopEmailCountdown(scene)
  emailTimers[scene] = setInterval(() => {
    target.value -= 1
    if (target.value <= 0) {
      target.value = 0
      stopEmailCountdown(scene)
    }
  }, 1000)
}

async function sendEmailCode(scene) {
  emailError.value = ''
  emailNotice.value = ''
  const email = scene === 'CLEAR' ? saved.email : normalizeEmail(emailForm.email)
  if (scene === 'BIND' && !isValidEmail(email)) {
    emailError.value = '邮箱格式不正确，请检查后重试。'
    return
  }
  if (emailCodeSending.value) return
  emailCodeSending.value = true
  try {
    const { data } = await api.post('/user/email/code/send', scene === 'CLEAR' ? { scene } : { scene, email })
    if (!data.success) throw new Error(data.message || '验证码发送失败，请稍后重试。')
    if (activeDialog.value === 'EMAIL' && emailMode.value === scene) {
      emailNotice.value = scene === 'CLEAR'
        ? '验证码已发送到当前绑定邮箱，请查收。'
        : '验证码已发送到新邮箱，请查收。'
    }
    startEmailCountdown(scene)
  } catch (error) {
    if (activeDialog.value === 'EMAIL' && emailMode.value === scene) {
      emailError.value = error.response?.data?.message || error.message || '验证码发送失败，请稍后重试。'
    }
  } finally {
    emailCodeSending.value = false
  }
}

async function bindEmail() {
  emailError.value = ''
  emailNotice.value = ''
  const email = normalizeEmail(emailForm.email)
  if (!isValidEmail(email)) {
    emailError.value = '邮箱格式不正确，请检查后重试。'
    return
  }
  if (!emailForm.code) {
    emailError.value = '请输入验证码。'
    return
  }
  if (emailSaving.value) return
  emailSaving.value = true
  try {
    const { data } = await api.post('/user/email/bind', { email, code: emailForm.code })
    if (!data.success || !data.data) throw new Error(data.message || '邮箱绑定失败')
    applySavedProfile(data.data)
    emailCountdown.value = 0
    stopEmailCountdown('BIND')
    activeDialog.value = ''
    ElMessage.success('邮箱已更新')
  } catch (error) {
    if (activeDialog.value === 'EMAIL' && emailMode.value === 'BIND') {
      emailError.value = error.response?.data?.message || error.message || '邮箱绑定失败，请稍后重试。'
    }
  } finally {
    emailSaving.value = false
  }
}

async function clearEmail() {
  emailError.value = ''
  emailNotice.value = ''
  if (!clearEmailCode.value) {
    emailError.value = '请输入验证码。'
    return
  }
  if (emailSaving.value) return
  emailSaving.value = true
  try {
    const { data } = await api.post('/user/email/clear', { code: clearEmailCode.value })
    if (!data.success || !data.data) throw new Error(data.message || '邮箱清除失败')
    applySavedProfile(data.data)
    clearEmailCountdown.value = 0
    stopEmailCountdown('CLEAR')
    activeDialog.value = ''
    ElMessage.success('邮箱已清除')
  } catch (error) {
    if (activeDialog.value === 'EMAIL' && emailMode.value === 'CLEAR') {
      emailError.value = error.response?.data?.message || error.message || '邮箱清除失败，请稍后重试。'
    }
  } finally {
    emailSaving.value = false
  }
}

/* ===================== 密码 ===================== */

function clearPasswordDraft() {
  passwordForm.current = ''
  passwordForm.next = ''
  passwordForm.confirm = ''
  passwordError.value = ''
}

function openPasswordDialog() {
  rememberTrigger()
  clearPasswordDraft()
  activeDialog.value = 'PASSWORD'
}

async function changePassword() {
  passwordError.value = ''
  if (saved.passwordSet && !passwordForm.current) {
    passwordError.value = '请输入当前密码。'
    return
  }
  if (passwordForm.next.length < 6 || passwordForm.next.length > 64) {
    passwordError.value = '新密码长度需为 6-64 个字符。'
    return
  }
  if (passwordForm.next !== passwordForm.confirm) {
    passwordError.value = '两次输入的新密码不一致。'
    return
  }
  if (saved.passwordSet && passwordForm.current === passwordForm.next) {
    passwordError.value = '新密码不能与当前密码相同。'
    return
  }
  if (passwordSaving.value) return

  passwordSaving.value = true
  try {
    // 未设置过密码的微信用户不需要验证当前密码，后端会按 passwordSet 决定是否校验。
    const payload = {}
    if (saved.passwordSet) {
      const currentPayload = await encryptPassword('/login/challenge', passwordForm.current)
      payload.currentChallengeId = currentPayload.challengeId
      payload.encryptedCurrentPassword = currentPayload.encryptedPassword
    }
    const newPayload = await encryptPassword('/login/challenge', passwordForm.next)
    payload.newChallengeId = newPayload.challengeId
    payload.encryptedNewPassword = newPayload.encryptedPassword
    const { data } = await api.post('/user/password/change', payload)
    if (!data.success) throw new Error(data.message || '密码保存失败')
    clearFrontendSession()
    ElMessage.success(saved.passwordSet ? '密码已修改，请重新登录' : '密码已设置，请重新登录')
    router.replace({ path: '/login', query: { redirect: '/profile' } })
  } catch (error) {
    // 失败时保留当前弹窗和错误提示，只清空密码明文。
    passwordError.value = error.response?.data?.message || error.message || '密码保存失败，请稍后重试。'
  } finally {
    passwordForm.current = ''
    passwordForm.next = ''
    passwordForm.confirm = ''
    passwordSaving.value = false
  }
}

onBeforeUnmount(stopAllEmailCountdowns)
onMounted(loadProfile)
</script>
