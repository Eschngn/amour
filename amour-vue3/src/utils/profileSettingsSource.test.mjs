import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'

/**
 * Web 个人设置「只读展示 + 编辑弹窗」的源码级契约测试。
 *
 * 页面依赖 Element Plus 弹窗与真实请求，node:test 不渲染 Vue 单文件组件；
 * 这里锁定一旦回退就会破坏业务行为的关键结构：只读展示、弹窗单一实例、
 * 头像独立上传、用户名冷却、验证码倒计时与密码加密流程。
 */

const read = path => readFileSync(new URL(path, import.meta.url), 'utf8')

const profilePage = read('../pages/frontend/UserProfilePage.vue')
const mainCss = read('../assets/main.css')

test('个人资料区为只读展示，编辑入口打开弹窗而不是常驻表单', () => {
  assert.match(profilePage, /<h2 id="profile-personal-heading"[^>]*>个人资料<\/h2>/)
  assert.match(profilePage, />\s*编辑资料\s*</)
  // 常驻表单与保存按钮已移除，资料字段只通过标签和值展示。
  assert.doesNotMatch(profilePage, /id="profile-edit-form"[\s\S]{0,80}@submit\.prevent="saveProfile"[\s\S]{0,200}常驻/)
  assert.match(profilePage, /<dt[^>]*>昵称<\/dt>/)
  assert.match(profilePage, /<dt[^>]*>用户名<\/dt>/)
  // 编辑表单只存在于弹窗内部。
  const dialogStart = profilePage.indexOf("activeDialog === 'PROFILE'")
  const formIndex = profilePage.indexOf('id="profile-edit-form"')
  assert.ok(dialogStart > -1 && formIndex > dialogStart, '昵称 / 用户名表单必须位于编辑弹窗内')
  // 账号安全区不再有 activePanel 页内展开。
  assert.doesNotMatch(profilePage, /activePanel/)
})

test('所有弹窗复用 SpaceStudioDialog 的前台布局与单一弹窗状态', () => {
  assert.match(profilePage, /import SpaceStudioDialog from '@\/components\/frontend\/space-studio\/SpaceStudioDialog\.vue'/)
  assert.match(profilePage, /const activeDialog = ref\(''\)/)
  assert.equal((profilePage.match(/<SpaceStudioDialog/g) || []).length, 3, '资料 / 邮箱 / 密码各一个弹窗')
  assert.match(profilePage, /:before-close="done => handleBeforeClose\('PROFILE', done\)"/)
  assert.match(profilePage, /:before-close="done => handleBeforeClose\('EMAIL', done\)"/)
  assert.match(profilePage, /:before-close="done => handleBeforeClose\('PASSWORD', done\)"/)
  // 保存中不关闭：关闭前拦截统一检查 busy。
  assert.match(profilePage, /if \(isDialogBusy\(kind\)\) return\s*\n\s*done\(\)/)
  // 背景滚动锁定与 Esc 由 SpaceStudioDialog 提供。
  assert.match(mainCss, /\.space-studio-dialog \.el-dialog__body\s*\{[^}]*overflow-y:\s*auto/s)
})

test('编辑资料每次打开从最新已保存值初始化，取消只丢弃姓名字段', () => {
  assert.match(profilePage, /function openEditDialog\(\)\s*\{[\s\S]*?resetProfileDraft\(\)[\s\S]*?activeDialog\.value = 'PROFILE'/)
  assert.match(profilePage, /profileDraft\.username = saved\.username/)
  assert.match(profilePage, /profileDraft\.displayName = saved\.displayName/)
  // 头像上传只刷新头像与会话，不写 profileDraft.displayName / username。
  const avatarBlock = profilePage.slice(
    profilePage.indexOf('async function onAvatarSelected'),
    profilePage.indexOf('/* ===================== 邮箱'),
  )
  assert.match(avatarBlock, /saved\.avatar = data\.data\.avatar/)
  assert.match(avatarBlock, /profileDraft\.avatar = saved\.avatar/)
  assert.match(avatarBlock, /setFrontendAvatar\(saved\.avatar\)/)
  assert.doesNotMatch(avatarBlock, /profileDraft\.(username|displayName)\s*=/)
})

test('保存资料只在用户名实际变动时校验格式与 30 天冷却', () => {
  assert.match(profilePage, /const usernameChanged = username !== saved\.username/)
  assert.match(profilePage, /if \(usernameChanged && !isValidUsername\(username\)\)/)
  assert.match(profilePage, /if \(usernameChanged && usernameChangeLocked\.value\)/)
  // 冷却期内仍可修改昵称：只禁用用户名输入。
  assert.match(profilePage, /:disabled="profileSaving \|\| usernameChangeLocked"/)
  assert.match(profilePage, /下次可编辑日期/)
  assert.match(profilePage, /\/user\/profile\/update/)
})

test('邮箱弹窗保留 BIND / CLEAR 目标、六位验证码与独立倒计时', () => {
  assert.match(profilePage, /function openEmailDialog\(mode\)/)
  assert.match(profilePage, /const email = scene === 'CLEAR' \? saved\.email : normalizeEmail\(emailForm\.email\)/)
  assert.match(profilePage, /scene === 'CLEAR' \? \{ scene \} : \{ scene, email \}/)
  assert.match(profilePage, /:maxlength="EMAIL_CODE_LENGTH"/)
  assert.match(profilePage, /const emailTimers = \{ BIND: null, CLEAR: null \}/)
  assert.match(profilePage, /const emailCountdown = ref\(0\)/)
  assert.match(profilePage, /const clearEmailCountdown = ref\(0\)/)
  // 关闭 / 打开只清草稿，不重置冷却计时。
  const clearDraftBlock = profilePage.slice(
    profilePage.indexOf('function clearEmailDrafts'),
    profilePage.indexOf('function openEmailDialog'),
  )
  assert.doesNotMatch(clearDraftBlock, /Countdown\.value\s*=\s*0/)
  assert.match(profilePage, /\/user\/email\/code\/send/)
  assert.match(profilePage, /\/user\/email\/bind/)
  assert.match(profilePage, /\/user\/email\/clear/)
})

test('密码弹窗保留加密、当前密码校验与清会话跳登录', () => {
  assert.match(profilePage, /import \{ encryptPassword \} from '@\/utils\/loginCrypto'/)
  assert.match(profilePage, /if \(saved\.passwordSet && !passwordForm\.current\)/)
  assert.match(profilePage, /const currentPayload = await encryptPassword\('\/login\/challenge', passwordForm\.current\)/)
  assert.match(profilePage, /const newPayload = await encryptPassword\('\/login\/challenge', passwordForm\.next\)/)
  assert.match(profilePage, /\/user\/password\/change/)
  assert.match(profilePage, /clearFrontendSession\(\)/)
  assert.match(profilePage, /router\.replace\(\{ path: '\/login', query: \{ redirect: '\/profile' \} \}\)/)
  // 失败保留弹窗与错误，不提前清掉 passwordError。
  const catchBlock = profilePage.slice(
    profilePage.indexOf("passwordError.value = error.response?.data?.message || error.message || '密码保存失败"),
    profilePage.indexOf('onBeforeUnmount(stopAllEmailCountdowns)'),
  )
  assert.match(catchBlock, /passwordForm\.current = ''/)
  assert.doesNotMatch(catchBlock, /passwordError\.value = ''/)
})

test('长邮箱与弹窗操作按钮在窄屏可换行、可触达', () => {
  assert.match(profilePage, /class="mt-0\.5 break-all text-sm text-stone-700"/)
  assert.match(profilePage, /class="break-all text-xs leading-5 text-stone-600"/)
  assert.match(profilePage, /class="flex w-full flex-wrap justify-end gap-2"/)
})
