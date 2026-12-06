<template>
  <CouplePageScaffold>
    <main class="relative z-10">
      <div class="mx-auto w-full max-w-5xl px-4 py-8 sm:px-6 sm:py-10 lg:px-8 lg:py-12">
        <FrontendPageHeader
          eyebrow="个人设置"
          title="个人设置"
          description="在这里管理你的昵称、用户名和头像，保存后会同步到个人空间。"
          heading-id="profile-page-heading"
        />

        <!-- 情侣空间设置入口：只对有空间身份的用户展示，没有空间时引导去创建/绑定。 -->
        <section
          class="mt-6 flex flex-col gap-4 rounded-xl border border-stone-200/80 bg-white px-5 py-4 sm:flex-row sm:items-center sm:justify-between sm:px-6"
          aria-labelledby="profile-space-settings-heading"
        >
          <div class="min-w-0">
            <h2 id="profile-space-settings-heading" class="text-sm font-semibold text-stone-900">情侣空间设置</h2>
            <p class="mt-1 text-xs leading-6 text-stone-500">
              {{ spaceSettingsHint }}
            </p>
          </div>
          <RouterLink
            v-if="hasLiveSpace(spaceStatus)"
            to="/space/setup"
            class="btn-primary shrink-0"
          >
            打开空间设置
            <svg class="h-3.5 w-3.5" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true">
              <path d="M5 12h14m-5-5 5 5-5 5" stroke-linecap="round" stroke-linejoin="round" />
            </svg>
          </RouterLink>
          <RouterLink
            v-else
            to="/space/setup"
            class="btn-secondary shrink-0"
          >
            创建或绑定情侣空间
          </RouterLink>
        </section>

        <div v-if="loading" class="panel mt-6 px-6 py-14 text-center text-sm text-stone-500">
          正在读取个人资料…
        </div>

        <div v-else class="mt-6 grid items-start gap-6 lg:grid-cols-2">
          <section class="panel p-5 sm:p-6">
            <div>
              <p class="section-kicker">Profile</p>
              <h2 class="mt-1 section-title">资料与头像</h2>
            </div>

            <div class="mt-5 flex items-center gap-4 rounded-xl bg-stone-50 p-4">
              <div class="relative flex h-16 w-16 shrink-0 items-center justify-center overflow-hidden rounded-xl bg-rose-600 text-lg font-bold text-white">
                {{ initials(form.displayName) }}
                <img v-if="form.avatar" :src="form.avatar" alt="当前头像" class="absolute inset-0 h-full w-full object-cover" @load="$event.currentTarget.style.display = ''" @error="$event.currentTarget.style.display = 'none'">
              </div>
              <div class="min-w-0">
                <p class="truncate font-semibold text-stone-900">{{ form.displayName || '你的昵称' }}</p>
                <p class="mt-1 text-xs leading-5 text-stone-500">支持 JPG、PNG、WebP、GIF，最大 5MB</p>
                <button type="button" class="btn-secondary mt-3" :disabled="avatarUploading" @click="avatarInput?.click()">
                  {{ avatarUploading ? '上传中…' : '更换头像' }}
                </button>
                <input ref="avatarInput" class="hidden" type="file" accept="image/jpeg,image/png,image/webp,image/gif" @change="onAvatarSelected">
              </div>
            </div>

            <form class="mt-5 space-y-4" @submit.prevent="saveProfile">
              <div>
                <label for="profile-display-name" class="field-label">昵称</label>
                <input id="profile-display-name" v-model="form.displayName" maxlength="20" class="field-input" placeholder="请输入昵称">
                <p class="field-hint">昵称会显示在留言和回复中。</p>
              </div>
              <div>
                <label for="profile-username" class="field-label">用户名</label>
                <p class="field-hint">用户名可用于网页端登录，30 天可修改一次</p>
                <p v-if="usernameChangeLocked" class="mt-1 text-xs leading-5 text-stone-500">下次可编辑日期：{{ usernameChangeAvailableAtText }}</p>
                <p v-else class="mt-1 text-xs leading-5 text-stone-500">4-20 位，仅英文大小写、数字和下划线</p>
                <input id="profile-username" v-model="form.username" minlength="4" maxlength="20" pattern="[A-Za-z0-9_]{4,20}" autocomplete="username" class="field-input" placeholder="请输入 4-20 位用户名" :disabled="profileSaving || usernameChangeLocked">
              </div>
              <button type="submit" class="btn-primary w-full !py-3 !text-sm" :disabled="profileSaving">
                {{ profileSaving ? '保存中…' : '保存资料' }}
              </button>
            </form>
          </section>

          <section class="panel p-5 sm:p-6">
            <div>
              <p class="section-kicker">Security</p>
              <h2 class="mt-1 section-title">邮箱</h2>
              <p class="mt-1 text-xs leading-5 text-stone-500">绑定后可用邮箱加密码或验证码登录。</p>
            </div>

            <p v-if="boundEmail" class="mt-4 break-all text-sm font-medium text-stone-900">{{ boundEmail }}</p>
            <p v-else class="mt-4 text-sm text-stone-500">还没有绑定邮箱</p>

            <div class="mt-4 space-y-3">
              <div>
                <label for="profile-email" class="field-label">{{ boundEmail ? '更换邮箱' : '添加邮箱' }}</label>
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
              <div class="flex flex-col gap-2 sm:flex-row">
                <input
                  id="profile-email-code"
                  v-model="emailForm.code"
                  type="text"
                  inputmode="numeric"
                  autocomplete="one-time-code"
                  :maxlength="EMAIL_CODE_LENGTH"
                  class="field-input sm:flex-1"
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
              <p v-if="emailNotice" class="text-xs leading-5 text-stone-500">{{ emailNotice }}</p>
              <p v-if="emailError" class="text-sm text-rose-500" role="alert">{{ emailError }}</p>
              <button
                type="button"
                class="btn-primary w-full !py-3 !text-sm"
                :disabled="emailSaving || emailCodeSending"
                @click="bindEmail"
              >
                {{ emailSaving ? '提交中…' : (boundEmail ? '确认更换邮箱' : '确认添加邮箱') }}
              </button>
            </div>

            <div v-if="boundEmail" class="mt-5 border-t border-stone-200/80 pt-4">
              <p class="text-xs leading-5 text-stone-500">清除邮箱需要先验证当前已绑定的邮箱，验证码会发送到 {{ boundEmail }}。</p>
              <div class="mt-3 flex flex-col gap-2 sm:flex-row">
                <input
                  id="profile-clear-email-code"
                  v-model="clearEmailCode"
                  type="text"
                  inputmode="numeric"
                  autocomplete="one-time-code"
                  :maxlength="EMAIL_CODE_LENGTH"
                  class="field-input sm:flex-1"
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
              <button
                type="button"
                class="btn-secondary mt-3 w-full !py-3 !text-sm"
                :disabled="emailSaving || emailCodeSending"
                @click="clearEmail"
              >
                {{ emailSaving ? '提交中…' : '清除邮箱' }}
              </button>
            </div>
          </section>

          <section class="panel p-5 sm:p-6 lg:col-span-2">
            <div>
              <p class="section-kicker">Security</p>
              <h2 class="mt-1 section-title">{{ passwordSet ? '修改密码' : '设置密码' }}</h2>
              <p class="mt-1 text-xs leading-5 text-stone-500">
                {{ passwordSet ? '修改密码后需要重新登录。' : '设置密码后可用用户名或邮箱加密码登录，密码长度 6-64 个字符。' }}
              </p>
            </div>

            <form class="mt-5 space-y-4" @submit.prevent="changePassword">
              <div v-if="passwordSet">
                <label for="current-password" class="field-label">当前密码</label>
                <input id="current-password" v-model="passwordForm.current" type="password" autocomplete="current-password" class="field-input" placeholder="请输入当前密码">
              </div>
              <div>
                <label for="new-password" class="field-label">新密码</label>
                <input id="new-password" v-model="passwordForm.next" type="password" minlength="6" maxlength="64" autocomplete="new-password" class="field-input" placeholder="6-64 个字符">
              </div>
              <div>
                <label for="confirm-password" class="field-label">确认新密码</label>
                <input id="confirm-password" v-model="passwordForm.confirm" type="password" minlength="6" maxlength="64" autocomplete="new-password" class="field-input" placeholder="请再次输入新密码">
              </div>
              <button type="submit" class="btn-secondary w-full !py-3 !text-sm" :disabled="passwordSaving">
                {{ passwordSaving ? '保存中…' : (passwordSet ? '确认修改密码' : '确认设置密码') }}
              </button>
            </form>
          </section>
        </div>
      </div>
    </main>
  </CouplePageScaffold>
</template>

<script setup>
import { computed, onBeforeUnmount, onMounted, reactive, ref } from 'vue'
import { useRouter } from 'vue-router'
import { ElMessage } from 'element-plus'
import 'element-plus/es/components/message/style/css'
import api from '@/axios'
import CouplePageScaffold from '@/components/frontend/CouplePageScaffold.vue'
import FrontendPageHeader from '@/components/frontend/FrontendPageHeader.vue'
import { clearFrontendSession, setFrontendAvatar, setFrontendProfile } from '@/utils/auth'
import { encryptPassword } from '@/utils/loginCrypto'
import { useFrontendSpace } from '@/composables/useFrontendSpace'
import { hasLiveSpace, isDestroyedSpace, isUnboundSpace } from '@/utils/spaceState'
import {
  CODE_LENGTH as EMAIL_CODE_LENGTH,
  RESEND_SECONDS as EMAIL_RESEND_SECONDS,
  formatCountdown,
  isValidEmail,
  normalizeEmail,
} from '@/utils/emailLoginForm'

const USERNAME_PATTERN = /^[A-Za-z0-9_]{4,20}$/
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
const profileSaving = ref(false)
const avatarUploading = ref(false)
const passwordSaving = ref(false)
const avatarInput = ref(null)
const form = reactive({ username: '', displayName: '', avatar: '' })
const passwordForm = reactive({ current: '', next: '', confirm: '' })
const originalUsername = ref('')
const usernameChangeAvailableAt = ref('')
const passwordSet = ref(false)
const boundEmail = ref('')
const emailForm = reactive({ email: '', code: '' })
const clearEmailCode = ref('')
const emailSaving = ref(false)
const emailCodeSending = ref(false)
const emailNotice = ref('')
const emailError = ref('')
const emailCountdown = ref(0)
const clearEmailCountdown = ref(0)
let emailCountdownTimer = null
let clearEmailCountdownTimer = null
const usernameChangeLocked = computed(() => {
  const timestamp = Date.parse(String(usernameChangeAvailableAt.value || '').replace(' ', 'T'))
  return Number.isFinite(timestamp) && Date.now() < timestamp
})
const usernameChangeAvailableAtText = computed(() => formatUsernameChangeAvailableAt(usernameChangeAvailableAt.value))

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

function applyProfile(profile) {
  form.username = profile?.username || ''
  form.displayName = profile?.displayName || ''
  form.avatar = profile?.avatar || ''
  originalUsername.value = form.username
  usernameChangeAvailableAt.value = profile?.usernameChangeAvailableAt || ''
  passwordSet.value = profile?.passwordSet === true
  boundEmail.value = normalizeEmail(profile?.email)
  setFrontendProfile(profile)
}

async function loadProfile() {
  loading.value = true
  try {
    const { data } = await api.post('/user/profile')
    if (!data.success || !data.data) throw new Error(data.message || '个人资料加载失败')
    applyProfile(data.data)
  } catch (error) {
    ElMessage.error(error.response?.data?.message || error.message || '个人资料加载失败')
  } finally {
    loading.value = false
  }
}

async function saveProfile() {
  const username = form.username
  const displayName = form.displayName.trim()
  if (!USERNAME_PATTERN.test(username)) return ElMessage.warning('用户名需为 4-20 位英文、数字或下划线')
  if (username !== originalUsername.value && usernameChangeLocked.value) {
    return ElMessage.warning('用户名修改后 30 天内不能再次修改')
  }
  if (!displayName) return ElMessage.warning('请输入昵称')
  profileSaving.value = true
  try {
    const { data } = await api.post('/user/profile/update', { username, displayName })
    if (!data.success || !data.data) throw new Error(data.message || '保存失败')
    applyProfile(data.data)
    ElMessage.success('资料已保存')
  } catch (error) {
    ElMessage.error(error.response?.data?.message || error.message || '保存失败，请稍后重试')
  } finally {
    profileSaving.value = false
  }
}

async function onAvatarSelected(event) {
  const input = event.target
  const file = input.files?.[0]
  input.value = ''
  if (!file) return
  if (!['image/jpeg', 'image/png', 'image/webp', 'image/gif'].includes(file.type) || file.size > 5 * 1024 * 1024) {
    ElMessage.warning('请选择 5MB 以内的 JPG、PNG、WebP 或 GIF 图片')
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
    // 头像接口只负责头像，不能用它的整份响应覆盖正在编辑或刚保存的用户名资料。
    form.avatar = data.data.avatar || ''
    setFrontendAvatar(form.avatar)
    ElMessage.success('头像已更新')
  } catch (error) {
    ElMessage.error(error.response?.data?.message || error.message || '头像上传失败，请稍后重试')
  } finally {
    avatarUploading.value = false
  }
}

/* ===================== 邮箱 ===================== */

function stopEmailCountdowns() {
  if (emailCountdownTimer) {
    clearInterval(emailCountdownTimer)
    emailCountdownTimer = null
  }
  if (clearEmailCountdownTimer) {
    clearInterval(clearEmailCountdownTimer)
    clearEmailCountdownTimer = null
  }
}

function startEmailCountdown(scene) {
  const target = scene === 'CLEAR' ? clearEmailCountdown : emailCountdown
  target.value = EMAIL_RESEND_SECONDS
  const tick = () => {
    target.value -= 1
    if (target.value <= 0) {
      target.value = 0
      stopEmailCountdowns()
    }
  }
  if (scene === 'CLEAR') {
    if (clearEmailCountdownTimer) clearInterval(clearEmailCountdownTimer)
    clearEmailCountdownTimer = setInterval(tick, 1000)
  } else {
    if (emailCountdownTimer) clearInterval(emailCountdownTimer)
    emailCountdownTimer = setInterval(tick, 1000)
  }
}

async function sendEmailCode(scene) {
  emailError.value = ''
  emailNotice.value = ''
  const email = scene === 'CLEAR' ? boundEmail.value : normalizeEmail(emailForm.email)
  if (scene === 'BIND' && !isValidEmail(email)) {
    emailError.value = '邮箱格式不正确，请检查后重试。'
    return
  }
  if (emailCodeSending.value) return
  emailCodeSending.value = true
  try {
    const { data } = await api.post('/user/email/code/send', scene === 'CLEAR' ? { scene } : { scene, email })
    if (!data.success) throw new Error(data.message || '验证码发送失败，请稍后重试')
    emailNotice.value = scene === 'CLEAR'
      ? '验证码已发送到当前绑定邮箱，请查收。'
      : '验证码已发送到新邮箱，请查收。'
    startEmailCountdown(scene)
  } catch (error) {
    emailError.value = error.response?.data?.message || error.message || '验证码发送失败，请稍后重试'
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
    applyProfile(data.data)
    emailForm.email = ''
    emailForm.code = ''
    emailCountdown.value = 0
    stopEmailCountdowns()
    ElMessage.success('邮箱已更新')
  } catch (error) {
    emailError.value = error.response?.data?.message || error.message || '邮箱绑定失败，请稍后重试'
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
    applyProfile(data.data)
    clearEmailCode.value = ''
    clearEmailCountdown.value = 0
    stopEmailCountdowns()
    ElMessage.success('邮箱已清除')
  } catch (error) {
    emailError.value = error.response?.data?.message || error.message || '邮箱清除失败，请稍后重试'
  } finally {
    emailSaving.value = false
  }
}

/* ===================== 密码 ===================== */

async function changePassword() {
  if (passwordSet.value && !passwordForm.current) return ElMessage.warning('请输入当前密码')
  if (passwordForm.next.length < 6 || passwordForm.next.length > 64) return ElMessage.warning('新密码长度需为 6-64 个字符')
  if (passwordForm.next !== passwordForm.confirm) return ElMessage.warning('两次输入的新密码不一致')
  if (passwordSet.value && passwordForm.current === passwordForm.next) return ElMessage.warning('新密码不能与当前密码相同')

  passwordSaving.value = true
  try {
    // 未设置过密码的微信用户不需要验证当前密码，后端会按 passwordSet 决定是否校验。
    const payload = {}
    if (passwordSet.value) {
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
    ElMessage.success(passwordSet.value ? '密码已修改，请重新登录' : '密码已设置，请重新登录')
    router.replace({ path: '/login', query: { redirect: '/profile' } })
  } catch (error) {
    ElMessage.error(error.response?.data?.message || error.message || '密码保存失败，请稍后重试')
  } finally {
    passwordForm.current = ''
    passwordForm.next = ''
    passwordForm.confirm = ''
    passwordSaving.value = false
  }
}

onBeforeUnmount(stopEmailCountdowns)
onMounted(loadProfile)
</script>
