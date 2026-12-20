const { post } = require('./request')

const TOKEN_KEY = 'amour_token'
const USERNAME_KEY = 'amour_username'
const DISPLAY_NAME_KEY = 'amour_display_name'
const AVATAR_KEY = 'amour_avatar'
const EMAIL_KEY = 'amour_email'
const PASSWORD_SET_KEY = 'amour_password_set'
const PERMISSIONS_KEY = 'amour_permissions'
/** 平台管理员标志：后端只在 user.is_platform_admin=1 时下发 true；严格布尔存储。 */
const PLATFORM_ADMIN_KEY = 'amour_platform_admin'
const VALIDATION_CACHE_MS = 30000

let loginPromise = null
let lastValidatedAt = 0
/** 登录态被清理（401 / 20002 / 手动退出）时通知订阅者，由 session-state 统一收敛全局状态。 */
const authClearedListeners = new Set()

function emitAuthCleared() {
  authClearedListeners.forEach((listener) => {
    try {
      listener()
    } catch (error) {
      console.warn('[auth] 登录态清理回调异常', error)
    }
  })
}

function readString(key) {
  const value = wx.getStorageSync(key)
  return typeof value === 'string' ? value.trim() : ''
}

function getStoredAuth() {
  const permissions = wx.getStorageSync(PERMISSIONS_KEY)
  return {
    token: readString(TOKEN_KEY),
    username: readString(USERNAME_KEY),
    displayName: readString(DISPLAY_NAME_KEY),
    avatar: readString(AVATAR_KEY),
    email: readString(EMAIL_KEY),
    passwordSet: wx.getStorageSync(PASSWORD_SET_KEY) === true,
    permissions: Array.isArray(permissions) ? permissions.filter(item => typeof item === 'string') : [],
    // 旧缓存没有该键时 getStorageSync 返回 ''，严格 === true 判定为非管理员。
    platformAdmin: wx.getStorageSync(PLATFORM_ADMIN_KEY) === true,
  }
}

function saveAuth(auth) {
  wx.setStorageSync(TOKEN_KEY, auth.token || '')
  wx.setStorageSync(USERNAME_KEY, auth.username || '')
  wx.setStorageSync(DISPLAY_NAME_KEY, auth.displayName || '')
  wx.setStorageSync(AVATAR_KEY, auth.avatar || '')
  // 只保存资料里的邮箱，不保存任何验证码。
  wx.setStorageSync(EMAIL_KEY, auth.email || '')
  wx.setStorageSync(PASSWORD_SET_KEY, Boolean(auth.passwordSet))
  wx.setStorageSync(PERMISSIONS_KEY, Array.isArray(auth.permissions) ? auth.permissions : [])
  // 只持久化严格布尔：truthy 的字符串 / 数字一律存 false，避免误放管理入口。
  wx.setStorageSync(PLATFORM_ADMIN_KEY, auth.platformAdmin === true)
  return getStoredAuth()
}

function updateStoredProfile(profile = {}) {
  const current = getStoredAuth()
  return saveAuth({
    token: current.token,
    username: typeof profile.username === 'string' ? profile.username : current.username,
    displayName: typeof profile.displayName === 'string' ? profile.displayName : current.displayName,
    avatar: typeof profile.avatar === 'string' ? profile.avatar : current.avatar,
    email: Object.prototype.hasOwnProperty.call(profile, 'email')
      ? (typeof profile.email === 'string' ? profile.email : '')
      : current.email,
    passwordSet: typeof profile.passwordSet === 'boolean' ? profile.passwordSet : current.passwordSet,
    permissions: Array.isArray(profile.permissions) ? profile.permissions : current.permissions,
    // 资料编辑等调用方不传 platformAdmin 时保留当前值；显式传布尔才覆盖。
    platformAdmin: typeof profile.platformAdmin === 'boolean' ? profile.platformAdmin : current.platformAdmin,
  })
}

function clearAuth() {
  wx.removeStorageSync(TOKEN_KEY)
  wx.removeStorageSync(USERNAME_KEY)
  wx.removeStorageSync(DISPLAY_NAME_KEY)
  wx.removeStorageSync(AVATAR_KEY)
  wx.removeStorageSync(EMAIL_KEY)
  wx.removeStorageSync(PASSWORD_SET_KEY)
  wx.removeStorageSync(PERMISSIONS_KEY)
  wx.removeStorageSync(PLATFORM_ADMIN_KEY)
  lastValidatedAt = 0
  const app = typeof getApp === 'function' ? getApp() : null
  if (app && app.globalData) {
    app.globalData.auth = undefined
    app.globalData.authReady = undefined
  }
  emitAuthCleared()
}

/**
 * 订阅登录态被清理事件（token 失效、退出登录）。
 *
 * 只用于通知，不携带任何凭证信息；session-state 用它在 401 后立即收敛为未登录，
 * 避免受限页面继续按“已登录”渲染。
 */
function onAuthCleared(listener) {
  if (typeof listener !== 'function') return () => undefined
  authClearedListeners.add(listener)
  return () => authClearedListeners.delete(listener)
}

function getWechatCode() {
  return new Promise((resolve, reject) => {
    wx.login({
      success(result) {
        if (result.code) {
          resolve(result.code)
          return
        }
        reject(new Error('未获取到微信登录凭证'))
      },
      fail(error) {
        reject(new Error(error.errMsg || '微信登录调用失败'))
      },
    })
  })
}

function isUnauthorized(error) {
  return error && (error.statusCode === 401 || error.errorCode === '20002')
}

async function exchangeWechatCode() {
  clearAuth()
  const code = await getWechatCode()
  const result = await post('/login/wechat', { code })
  if (!result || typeof result.token !== 'string' || !result.token.trim()) {
    throw new Error('服务端未返回登录凭证')
  }
  const auth = saveAuth({
    token: result.token.trim(),
    username: typeof result.username === 'string' ? result.username.trim() : '',
    displayName: typeof result.displayName === 'string' ? result.displayName.trim() : '',
    avatar: typeof result.avatar === 'string' ? result.avatar.trim() : '',
    email: typeof result.email === 'string' ? result.email.trim() : '',
    passwordSet: result.passwordSet === true,
    permissions: Array.isArray(result.permissions) ? result.permissions : [],
    // 微信登录响应：只有明确 true 才是管理员。
    platformAdmin: result.platformAdmin === true,
  })
  lastValidatedAt = Date.now()
  return auth
}

async function validateStoredAuth(storedAuth) {
  try {
    const profile = await post('/user/profile')
    const auth = saveAuth({
      token: storedAuth.token,
      username: profile && typeof profile.username === 'string' ? profile.username.trim() : '',
      displayName: profile && typeof profile.displayName === 'string' ? profile.displayName.trim() : '',
      avatar: profile && typeof profile.avatar === 'string' ? profile.avatar.trim() : '',
      email: profile && typeof profile.email === 'string' ? profile.email.trim() : '',
      passwordSet: Boolean(profile && profile.passwordSet),
      permissions: Array.isArray(profile && profile.permissions) ? profile.permissions : storedAuth.permissions,
      // 以 /user/profile 最新下发为准：字段缺失或 false 都表示已不是管理员（撤销立即生效）。
      platformAdmin: profile && profile.platformAdmin === true,
    })
    lastValidatedAt = Date.now()
    return auth
  } catch (error) {
    if (isUnauthorized(error)) {
      clearAuth()
      return exchangeWechatCode()
    }
    throw error
  }
}

function ensureWechatLogin(options = {}) {
  if (loginPromise) return loginPromise

  const force = Boolean(options.force)
  const forceValidation = Boolean(options.forceValidation)
  const storedAuth = getStoredAuth()
  if (!force && !forceValidation && storedAuth.token && Date.now() - lastValidatedAt < VALIDATION_CACHE_MS) {
    return Promise.resolve(storedAuth)
  }
  loginPromise = force || !storedAuth.token
    ? exchangeWechatCode()
    : validateStoredAuth(storedAuth)

  loginPromise = loginPromise.then(
    result => {
      loginPromise = null
      return result
    },
    error => {
      loginPromise = null
      throw error
    },
  )
  return loginPromise
}

function hasFrontendQueryPermission(module) {
  const auth = getStoredAuth()
  return !auth.token || auth.permissions.includes(`frontend:${module}:query`)
}

async function logoutWechat() {
  let logoutError = null
  try {
    if (getStoredAuth().token) await post('/login/logout')
  } catch (error) {
    logoutError = error
  } finally {
    clearAuth()
  }
  if (logoutError) throw logoutError
}

module.exports = {
  clearAuth,
  ensureWechatLogin,
  getStoredAuth,
  logoutWechat,
  updateStoredProfile,
  hasFrontendQueryPermission,
  onAuthCleared,
}
