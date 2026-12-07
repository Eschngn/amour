import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'

/**
 * 后台「广场排序」的源码级契约测试。
 *
 * 锁定视图入口、读写权限分离、保存 / 恢复默认值的刷新与失败保留输入行为，
 * 以及前端 API 路径必须与 AdminSpaceController 一致。
 */

const read = path => readFileSync(new URL(path, import.meta.url), 'utf8')

const adminSpacePage = read('../pages/admin/AdminSpaceManage.vue')
const adminSpaceApi = read('../api/admin/space.js')
const adminAuth = read('../utils/adminAuth.js')

test('情侣空间管理提供广场排序视图，展示空间名、空间 ID 与优先级', () => {
  assert.match(adminSpacePage, />\s*广场排序\s*</)
  assert.match(adminSpacePage, /v-else-if="view === 'plaza'"/)
  assert.match(adminSpacePage, /恋爱广场当前顺序/)
  assert.match(adminSpacePage, /row\.spaceName/)
  assert.match(adminSpacePage, /row\.spaceId/)
  assert.match(adminSpacePage, /row\.priority/)
  assert.match(adminSpacePage, /plaza-priority-/)
  assert.match(adminSpacePage, /AdminPagination[\s\S]{0,80}plazaCurrent/)
})

test('广场排序写入使用独立权限，只读管理员只能查看', () => {
  assert.match(adminAuth, /SPACE_PLAZA_ORDER: 'admin:space:plaza-order'/)
  assert.match(adminSpacePage, /hasAdminPermission\(ADMIN_PERMISSIONS\.SPACE_PLAZA_ORDER\)/)
  assert.match(adminSpacePage, /v-if="canWritePlazaOrder"/)
  assert.match(adminSpacePage, /:disabled="!canWritePlazaOrder \|\| savingPlazaId !== null \|\| resettingPlaza"/)
  assert.match(adminSpacePage, /当前账号只有查看权限/)
})

test('前端 API 路径与后端控制器一致，查询与写入分离', () => {
  assert.match(adminSpaceApi, /\/admin\/space\/plaza-order\/list/)
  assert.match(adminSpaceApi, /\/admin\/space\/plaza-order\/update/)
  assert.match(adminSpaceApi, /\/admin\/space\/plaza-order\/reset/)
  assert.match(adminSpaceApi, /items: Array\.isArray\(items\) \? items : \[\]/)
})

test('保存成功后刷新，失败保留输入并提示', () => {
  assert.match(adminSpacePage, /if \(!data\?\.success\) throw new Error\(data\?\.message \|\| '广场排序保存失败'\)/)
  assert.match(adminSpacePage, /ElMessage\.success\('广场排序已保存'\)/)
  assert.match(adminSpacePage, /delete plazaDraft\[row\.spaceId\]/)
  assert.match(adminSpacePage, /await loadPlazaOrder\(\)/)
  // 失败分支只提示，不刷新，避免冲掉未保存的优先级输入。
  const saveBlock = adminSpacePage.slice(
    adminSpacePage.indexOf('async function savePlazaPriority'),
    adminSpacePage.indexOf('async function resetPlazaOrder'),
  )
  const catchIndex = saveBlock.indexOf('} catch (e) {')
  assert.ok(catchIndex > -1)
  const catchBlock = saveBlock.slice(catchIndex, saveBlock.indexOf('} finally'))
  assert.match(catchBlock, /ElMessage\.error/)
  assert.doesNotMatch(catchBlock, /loadPlazaOrder\(\)/)
})

test('恢复默认值需要确认，成功后清空草稿并刷新', () => {
  assert.match(adminSpacePage, /ElMessageBox\.confirm\(/)
  assert.match(adminSpacePage, /恢复默认值/)
  assert.match(adminSpacePage, /const \{ data \} = await resetAdminPlazaOrder\(\)/)
  assert.match(adminSpacePage, /ElMessage\.success\('已恢复默认排序'\)/)
  const resetBlock = adminSpacePage.slice(
    adminSpacePage.indexOf('async function resetPlazaOrder'),
    adminSpacePage.indexOf('async function openDetail'),
  )
  assert.match(resetBlock, /Object\.keys\(plazaDraft\)\.forEach/)
  assert.match(resetBlock, /await loadPlazaOrder\(\)/)
})

test('优先级输入校验为 0-999999 的整数', () => {
  assert.match(adminSpacePage, /function normalizePlazaPriority\(value\)/)
  assert.match(adminSpacePage, /priority < 0 \|\| priority > 999999/)
  assert.match(adminSpacePage, /优先级必须是 0-999999 的整数/)
  assert.match(adminSpacePage, /max="999999"/)
})
