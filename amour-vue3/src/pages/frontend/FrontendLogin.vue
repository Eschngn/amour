<template>
  <div class="flex min-h-screen flex-col bg-gradient-to-b from-rose-50 to-pink-50 font-sans">
    <main class="flex flex-1 items-center justify-center px-4 py-8">
      <div class="w-full max-w-md rounded-2xl border border-rose-100 bg-white/80 p-6 shadow-xl shadow-rose-100/50 backdrop-blur sm:p-8">
        <div class="text-center">
          <span
            class="inline-flex h-12 w-12 items-center justify-center rounded-xl bg-gradient-to-br from-rose-400 to-pink-500 text-lg text-white shadow-md shadow-rose-300/60"
            aria-hidden="true"
          >♥</span>
          <h1 class="mt-3 text-xl font-semibold text-rose-950">欢迎回来</h1>
          <p class="mt-1 text-sm text-rose-700/60">登录以继续使用</p>
        </div>

        <!-- 两种登录方式：账号密码登录（含用户名 / 已绑定邮箱）与邮箱验证码登录 -->
        <div
          class="mt-6 grid grid-cols-2 gap-1 rounded-xl bg-rose-50 p-1"
          role="tablist"
          aria-label="登录方式"
        >
          <button
            v-for="item in LOGIN_MODES"
            :key="item.id"
            type="button"
            role="tab"
            class="min-w-0 truncate rounded-lg px-2 py-2 text-xs font-medium transition sm:text-sm"
            :class="mode === item.id
              ? 'bg-white text-rose-600 shadow-sm'
              : 'text-rose-700/70 hover:text-rose-600'"
            :aria-selected="mode === item.id"
            :disabled="loading"
            @click="switchMode(item.id)"
          >
            {{ item.label }}
          </button>
        </div>

        <form
          class="mt-6 space-y-4"
          @submit.prevent="onSubmit"
        >
          <template v-if="mode === 'password'">
            <div>
              <label
                class="block text-sm font-medium text-rose-800"
                for="login-account"
              >账号</label>
              <input
                id="login-account"
                v-model="form.account"
                type="text"
                name="username"
                autocomplete="username"
                autocapitalize="off"
                spellcheck="false"
                class="mt-1.5 w-full rounded-lg border border-rose-200 bg-white px-3 py-2.5 text-rose-900 placeholder:text-rose-300 focus:border-rose-400 focus:outline-none focus:ring-2 focus:ring-rose-300/50"
                placeholder="请输入用户名或已绑定邮箱"
              >
            </div>

            <div>
              <label
                class="block text-sm font-medium text-rose-800"
                for="login-password"
              >密码</label>
              <input
                id="login-password"
                v-model="form.password"
                type="password"
                name="password"
                autocomplete="current-password"
                class="mt-1.5 w-full rounded-lg border border-rose-200 bg-white px-3 py-2.5 text-rose-900 placeholder:text-rose-300 focus:border-rose-400 focus:outline-none focus:ring-2 focus:ring-rose-300/50"
                placeholder="请输入密码"
              >
            </div>
          </template>

          <template v-else>
            <div>
              <label
                class="block text-sm font-medium text-rose-800"
                for="login-email"
              >邮箱</label>
              <input
                id="login-email"
                v-model="form.email"
                type="email"
                name="email"
                autocomplete="email"
                inputmode="email"
                class="mt-1.5 w-full rounded-lg border border-rose-200 bg-white px-3 py-2.5 text-rose-900 placeholder:text-rose-300 focus:border-rose-400 focus:outline-none focus:ring-2 focus:ring-rose-300/50"
                placeholder="请输入绑定的邮箱"
              >
            </div>

            <div>
              <label
                class="block text-sm font-medium text-rose-800"
                for="login-code"
              >验证码</label>
              <div class="mt-1.5 flex gap-2">
                <input
                  id="login-code"
                  v-model="form.code"
                  type="text"
                  name="code"
                  inputmode="numeric"
                  autocomplete="one-time-code"
                  :maxlength="CODE_LENGTH"
                  class="min-w-0 flex-1 rounded-lg border border-rose-200 bg-white px-3 py-2.5 text-rose-900 placeholder:text-rose-300 focus:border-rose-400 focus:outline-none focus:ring-2 focus:ring-rose-300/50"
                  placeholder="6 位数字"
                >
                <button
                  type="button"
                  class="shrink-0 rounded-lg border border-rose-200 bg-white px-3 py-2.5 text-sm font-medium text-rose-600 transition hover:border-rose-300 hover:bg-rose-50 disabled:cursor-not-allowed disabled:opacity-60"
                  :disabled="codeSending || countdown > 0"
                  @click="onSendCode"
                >
                  {{ codeSending ? '发送中…' : formatCountdown(countdown) }}
                </button>
              </div>
              <p
                v-if="codeNotice"
                class="mt-1.5 text-xs text-rose-600"
              >
                {{ codeNotice }}
              </p>
            </div>
          </template>

          <p
            v-if="error"
            class="text-sm text-rose-500"
            role="alert"
          >
            {{ error }}
          </p>
          <button
            type="submit"
            class="w-full rounded-lg bg-gradient-to-r from-rose-400 to-pink-500 py-2.5 text-sm font-semibold text-white shadow-lg shadow-rose-300/40 transition hover:from-rose-500 hover:to-pink-600 disabled:cursor-not-allowed disabled:opacity-60"
            :disabled="loading || codeSending"
          >
            {{ loading ? '登录中…' : '登录' }}
          </button>
        </form>

        <p v-if="plazaEnabled" class="mt-6 text-center">
          <RouterLink
            to="/"
            class="text-sm text-rose-400 underline-offset-2 hover:text-rose-600 hover:underline"
          >
            返回首页
          </RouterLink>
        </p>
      </div>
    </main>
    <footer class="px-4 py-6 text-center text-xs text-rose-700/55">
      <a href="https://beian.miit.gov.cn/" target="_blank" rel="noreferrer" class="transition hover:text-rose-700 hover:underline">浙ICP备2026073792号</a>
    </footer>
  </div>
</template>

<script setup>
import { onBeforeUnmount, onMounted, reactive, ref } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import { ElMessage } from 'element-plus'
import 'element-plus/es/components/message/style/css'
import api from '@/axios'
import { setFrontendProfile, setFrontendToken } from '@/utils/auth'
import { encryptPassword } from '@/utils/loginCrypto'
import { resolveSafeRedirect } from '@/utils/safeRedirect'
import { ensurePlazaSwitch, plazaEnabled } from '@/utils/plazaSwitch'
import {
  CODE_LENGTH,
  LOGIN_MODES,
  RESEND_SECONDS,
  SEND_LOGIN_CODE_ENDPOINT,
  createLoginPayload,
  describeLoginError,
  formatCountdown,
  normalizeEmail,
  resolveLoginEndpoint,
  validateLoginForm,
  validateSendCode,
} from '@/utils/emailLoginForm'

const route = useRoute()
const router = useRouter()
const mode = ref('password')
const form = reactive({ account: '', email: '', password: '', code: '' })
const error = ref('')
const loading = ref(false)
const codeSending = ref(false)
const codeNotice = ref('')
const countdown = ref(0)
let countdownTimer = null

onMounted(() => {
  // 恋爱广场关闭时登录页是前台公开落点，不再提供会再次跳回登录页的「返回首页」入口。
  ensurePlazaSwitch()
  if (route.query.expired === '1') {
    const message = '登录过期，请重新登录'
    error.value = `${message}。`
    ElMessage.warning(message)
  }
})

onBeforeUnmount(() => {
  stopCountdown()
})

/**
 * 登录成功后的回跳地址。
 *
 * 统一走 resolveSafeRedirect：拒绝外站（//evil.com）、后台入口与登录页自身，
 * 但保留带查询串的站内地址（如 /space/setup?token=xxx），确保邀请不会丢。
 */
function getSafeRedirect() {
  return resolveSafeRedirect(route.query.redirect)
}

/**
 * 切换登录方式时清空错误与验证码提示，避免上一方式的提示误导用户。
 * 登录请求进行中禁止切换，避免异步响应串到另一个模式。
 */
function switchMode(nextMode) {
  if (loading.value || mode.value === nextMode) return
  mode.value = nextMode
  error.value = ''
  codeNotice.value = ''
  form.code = ''
  form.password = ''
}

function stopCountdown() {
  if (countdownTimer) {
    clearInterval(countdownTimer)
    countdownTimer = null
  }
}

function startCountdown() {
  countdown.value = RESEND_SECONDS
  stopCountdown()
  countdownTimer = setInterval(() => {
    countdown.value -= 1
    if (countdown.value <= 0) {
      countdown.value = 0
      stopCountdown()
    }
  }, 1000)
}

async function onSendCode() {
  error.value = ''
  codeNotice.value = ''
  const message = validateSendCode(mode.value, form, {
    sending: codeSending.value,
    countdown: countdown.value,
  })
  if (message) {
    error.value = message
    return
  }
  codeSending.value = true
  try {
    const { data } = await api.post(SEND_LOGIN_CODE_ENDPOINT, { email: normalizeEmail(form.email) })
    if (!data.success) throw new Error(data.message || '验证码发送失败，请稍后重试。')
    // 发送期间切回账号密码时，不再展示验证码提示。
    if (mode.value !== 'emailCode') return
    codeNotice.value = '如果该邮箱已绑定账号，验证码已发送，请查收邮件。'
    startCountdown()
  } catch (err) {
    if (mode.value === 'emailCode') {
      error.value = describeLoginError(err, '验证码发送失败，请稍后重试。')
    }
  } finally {
    codeSending.value = false
  }
}

async function onSubmit() {
  error.value = ''
  // 请求期间表单可能被继续输入或切换模式，提交时固定本次模式与表单快照。
  const submitMode = mode.value
  const submitted = { ...form }
  const message = validateLoginForm(submitMode, submitted)
  if (message) {
    error.value = message
    return
  }

  loading.value = true
  try {
    const endpoint = resolveLoginEndpoint(submitMode, submitted)
    // 密码登录每次提交只获取一次 RSA 挑战并调用一次对应登录接口。
    const encrypted = submitMode === 'emailCode'
      ? null
      : await encryptPassword('/login/challenge', submitted.password)
    const payload = createLoginPayload(submitMode, submitted, encrypted)
    const { data } = await api.post(endpoint, payload)
    if (data.success && data.data?.token) {
      setFrontendToken(data.data.token)
      setFrontendProfile(data.data)
      router.replace(getSafeRedirect())
    } else {
      error.value = data.message || '登录失败，请重试。'
    }
  } catch (err) {
    error.value = describeLoginError(err, '登录失败，请检查网络连接。')
  } finally {
    // 明文密码与验证码都不留在表单里。
    form.password = ''
    form.code = ''
    loading.value = false
  }
}
</script>
