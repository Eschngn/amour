import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'

/**
 * 后台「恋爱广场开关」的源码级契约测试。
 *
 * 锁定开关区块入口、写权限键、确认弹窗与 API 路径，
 * 以及只读管理员提示与接口路径必须与后端 AdminSpaceController 一致。
 */

const read = path => readFileSync(new URL(path, import.meta.url), 'utf8')

const adminSpacePage = read('../pages/admin/AdminSpaceManage.vue')
const adminDictPage = read('../pages/admin/AdminDictManage.vue')
const adminAuth = read('../utils/adminAuth.js')
const adminSpaceApi = read('../api/admin/space.js')

test('空间管理页提供恋爱广场开关区块与状态徽标', () => {
  assert.match(adminSpacePage, /恋爱广场开关/)
  assert.match(adminSpacePage, /plazaSwitchEnabled \? '已开启' : '已关闭'/)
  assert.match(adminSpacePage, /关闭后 Web 端进入将跳转登录页、小程序端进入将落在「我的」，两端入口同时隐藏、公开接口拒绝访问/)
  assert.match(adminSpacePage, /<el-switch[\s\S]{0,260}v-model="plazaSwitchEnabled"/)
})

test('切换开关前必须确认，确认文案说明影响范围', () => {
  assert.match(adminSpacePage, /ElMessageBox\.confirm\(/)
  assert.match(adminSpacePage, /Web 端进入将跳转登录页、小程序端进入将落在「我的」，两端入口同时隐藏，公开接口会拒绝访问/)
  assert.match(adminSpacePage, /await updateAdminPlazaSwitch\(target\)/)
  assert.match(adminSpacePage, /await loadPlazaSwitch\(\)/)
  const changeBlock = adminSpacePage.slice(
    adminSpacePage.indexOf('async function onPlazaSwitchChange'),
    adminSpacePage.indexOf('/* -------------------- 广场排序：加载'),
  )
  assert.match(changeBlock, /ElMessage\.success/)
  assert.match(changeBlock, /ElMessage\.error/)
})

test('开关写入使用独立权限，只读管理员看到提示且开关禁用', () => {
  assert.match(adminAuth, /SPACE_PLAZA_SWITCH: 'admin:space:plaza-switch'/)
  assert.match(adminSpacePage, /hasAdminPermission\(ADMIN_PERMISSIONS\.SPACE_PLAZA_SWITCH\)/)
  assert.match(adminSpacePage, /:disabled="!canWritePlazaSwitch \|\| plazaSwitchLoading \|\| plazaSwitchSaving"/)
  assert.match(adminSpacePage, /v-if="!canWritePlazaSwitch"/)
  assert.match(adminSpacePage, /当前账号只有查看权限，不能调整恋爱广场开关/)
})

test('前端 API 路径与后端控制器一致，查询与写入分离', () => {
  assert.match(adminSpaceApi, /fetchAdminPlazaSwitch/)
  assert.match(adminSpaceApi, /\/admin\/space\/plaza-switch\/query/)
  assert.match(adminSpaceApi, /updateAdminPlazaSwitch\(enabled\)/)
  assert.match(adminSpaceApi, /\/admin\/space\/plaza-switch\/update/)
  assert.match(adminSpaceApi, /\{ enabled: enabled === true \}/)
})

test('平台配置把 frontend.plaza_enabled 行改为只读，并指向空间管理的按钮开关', () => {
  assert.match(adminDictPage, /const PLAZA_SWITCH_CONFIG_KEY = 'frontend\.plaza_enabled'/)
  assert.match(adminDictPage, /function isPlazaSwitchKey\(configKey\)/)
  // 值列只展示开关状态，不再露出可编辑的文本值。
  assert.match(adminDictPage, /v-if="isPlazaSwitchKey\(config\.configKey\)"/)
  assert.match(adminDictPage, /isPlazaSwitchValueClosed\(config\.configValue\) \? '已关闭' : '已开启'/)
  assert.match(adminDictPage, /该开关由「空间管理 → 广场排序」的按钮开关统一维护，此处只读/)
  // 该行不再渲染编辑 / 删除按钮，只留只读提示与跳转入口。
  assert.match(adminDictPage, /v-else class="admin-table-action-group admin-table-action-group--double"/)
  // 编辑弹窗与保存入口双保险：即使绕过列表按钮也不会提交该键。
  const openEditorBlock = adminDictPage.slice(
    adminDictPage.indexOf('function openEditor'),
    adminDictPage.indexOf('function handleValueTypeChange'),
  )
  assert.match(openEditorBlock, /isPlazaSwitchKey\(config\.configKey\)/)
  const saveBlock = adminDictPage.slice(
    adminDictPage.indexOf('async function saveConfig'),
    adminDictPage.indexOf('async function deleteConfig'),
  )
  assert.match(saveBlock, /isPlazaSwitchKey\(dialog\.form\.configKey\)/)
})
