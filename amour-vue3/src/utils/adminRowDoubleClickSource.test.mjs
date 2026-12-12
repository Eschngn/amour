import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'

/**
 * 管理台「双击记录行进入详情」的源码级契约测试。
 *
 * 锁定三件事：
 * 1. 每个记录列表页都绑定了 @dblclick，且走统一守卫函数（不是内联 openDetail）；
 * 2. 没有详情的页面确实补了只读抽屉，已有详情的页面复用原函数；
 * 3. 行内可点击/可输入元素（图片、按钮、输入框、勾选框）仍保留原有 click 行为，
 *    配置图片额外标记 data-no-row-dblclick 以显式退出双击。
 */

const read = path => readFileSync(new URL(path, import.meta.url), 'utf8')

const auditPage = read('../pages/admin/AdminAuditManage.vue')
const contentPage = read('../pages/admin/AdminContentGovernance.vue')
const dictPage = read('../pages/admin/AdminDictManage.vue')
const spacePage = read('../pages/admin/AdminSpaceManage.vue')
const reviewPage = read('../pages/admin/AdminSpaceReviewManage.vue')
const userPage = read('../pages/admin/AdminUserManage.vue')
const dashboardPage = read('../pages/admin/AdminDashboard.vue')

/** 记录列表行必须走守卫，禁止直接把 openDetail 挂到 @dblclick 上。 */
const guardedRowBinding = /@dblclick="handleRowDoubleClick\(\$event, \(\) => open(?:Archive)?Detail\(/

test('审计管理：记录行双击走守卫并新增只读详情抽屉', () => {
  assert.match(auditPage, guardedRowBinding)
  assert.match(auditPage, /v-model="auditDetailVisible"/)
  assert.match(auditPage, /title="审计记录详情"/)
  assert.match(auditPage, /function openDetail\(row\)/)
  // 抽屉只回显行数据，不额外请求接口。
  assert.doesNotMatch(auditPage, /fetchAdminAuditDetail/)
})

test('内容治理：复用既有 openDetail，行绑定走守卫', () => {
  assert.match(contentPage, guardedRowBinding)
  assert.match(contentPage, /async function openDetail\(row\)/)
  assert.match(contentPage, /fetchAdminContentDetail\(/)
})

test('字典管理：行绑定走守卫，配置图片显式退出双击且保留预览 click', () => {
  assert.match(dictPage, guardedRowBinding)
  assert.match(dictPage, /data-no-row-dblclick/)
  assert.match(dictPage, /function openDetail\(config\)/)
  assert.match(dictPage, /v-model="detailVisible"/)
  assert.match(dictPage, /title="配置详情"/)
  // 原图片点击预览必须保留。
  assert.match(dictPage, /@click="openImagePreview\(config\.configValue, config\.configName\)"/)
  // 图片标签必须同时带 data-no-row-dblclick，避免双击误开详情。
  const imageTag = dictPage.slice(
    dictPage.indexOf('class="config-table-image"'),
    dictPage.indexOf('@click="openImagePreview(config.configValue'),
  )
  assert.match(imageTag, /data-no-row-dblclick/)
})

test('空间管理：spaces / plaza / archives 三张表都绑定，archives 复用 openArchiveDetail', () => {
  assert.match(spacePage, /@dblclick="handleRowDoubleClick\(\$event, \(\) => openDetail\(row\)\)"/)
  assert.match(spacePage, /@dblclick="handleRowDoubleClick\(\$event, \(\) => openArchiveDetail\(row\)\)"/)
  // 三处行绑定：spaces、plaza、archives。
  const bindings = spacePage.match(/@dblclick="handleRowDoubleClick/g) || []
  assert.equal(bindings.length, 3)
  // 行内原有操作按钮与输入框保留。
  assert.match(spacePage, /@click="openDetail\(row\)"/)
  assert.match(spacePage, /@click="openArchiveDetail\(row\)"/)
  assert.match(spacePage, /type="number"[\s\S]{0,1200}@input="onPlazaPriorityInput\(row\.spaceId, \$event\)"/)
})

test('空间审核管理：复用既有 openDetail 与抽屉', () => {
  assert.match(reviewPage, guardedRowBinding)
  assert.match(reviewPage, /async function openDetail\(row\)/)
  assert.match(reviewPage, /fetchAdminSpaceReviewDetail\(/)
})

test('用户管理：新增只读详情抽屉，编辑弹窗与行内按钮保持不变', () => {
  assert.match(userPage, guardedRowBinding)
  assert.match(userPage, /v-model="detailVisible"/)
  assert.match(userPage, /title="用户详情"/)
  assert.match(userPage, /function openDetail\(user\)/)
  // 只读抽屉不承载保存逻辑；编辑仍走弹窗。
  assert.match(userPage, /class="user-editor-dialog admin-dialog admin-dialog-surface"/)
  assert.match(userPage, /@click="openEditor\(user\)"/)
  assert.match(userPage, /@click="remove\(user\)"/)
  const detailDrawer = userPage.slice(
    userPage.indexOf('<el-drawer\n      v-model="detailVisible"'),
    userPage.indexOf('<el-dialog v-model="dialog.visible"'),
  )
  assert.ok(detailDrawer.length > 0)
  assert.doesNotMatch(detailDrawer, /@click="save"/)
  assert.doesNotMatch(detailDrawer, /ElMessage/)
})

test('鉴权页与仪表盘不参与双击详情', () => {
  assert.doesNotMatch(read('../pages/admin/AdminLogin.vue'), /handleRowDoubleClick/)
  assert.doesNotMatch(dashboardPage, /handleRowDoubleClick/)
})

test('所有绑定页都从统一工具导入，且守卫函数本身不做 click 拦截', () => {
  for (const [name, source] of Object.entries({ auditPage, contentPage, dictPage, spacePage, reviewPage, userPage })) {
    assert.match(source, /import \{ handleRowDoubleClick \} from '@\/utils\/adminRowDoubleClick'/, `${name} 缺少统一导入`)
  }
  // 页面里双击处理器不应出现 preventDefault / stopPropagation，避免影响单击与文本选中。
  for (const [name, source] of Object.entries({ auditPage, contentPage, dictPage, spacePage, reviewPage, userPage })) {
    const handlers = source.match(/@dblclick="handleRowDoubleClick[^"]*"/g) || []
    for (const handler of handlers) {
      assert.doesNotMatch(handler, /preventDefault|stopPropagation|\.stop/, `${name} 的双击绑定不应拦截事件`)
    }
  }
})
