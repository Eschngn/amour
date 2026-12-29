import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'

/**
 * 管理台「操作日志」只读查询页的源码级契约测试。
 *
 * 锁定：筛选字段与查询/重置交互、表格列与分页绑定、只读详情正文原样展示、
 * 前后端接口路径、路由/菜单/页头权限（admin:audit:query）、以及仅测试脚本变更。
 */

const read = path => readFileSync(new URL(path, import.meta.url), 'utf8')

const page = read('../pages/admin/AdminOperationLogManage.vue')
const api = read('../api/admin/operationLog.js')
const router = read('../router/index.js')
const sidebar = read('../components/admin/AdminSidebar.vue')
const header = read('../components/admin/AdminHeader.vue')
const adminAuth = read('./adminAuth.js')
const packageJson = JSON.parse(read('../../package.json'))

const routeBlock = router.slice(
  router.indexOf("path: 'operation-log'"),
  router.indexOf("path: 'dict'", router.indexOf("path: 'operation-log'")),
)

test('路由新增 operation-log：组件、name 与权限与操作审计一致', () => {
  assert.match(router, /import AdminOperationLogManage from '@\/pages\/admin\/AdminOperationLogManage\.vue'/)
  assert.ok(routeBlock.length > 0)
  assert.match(routeBlock, /path: 'operation-log'/)
  assert.match(routeBlock, /name: 'admin-operation-log'/)
  assert.match(routeBlock, /component: AdminOperationLogManage/)
  assert.match(routeBlock, /title: '操作日志 · 后台'/)
  assert.match(routeBlock, /pageTitle: '操作日志'/)
  assert.match(routeBlock, /adminPermission: ADMIN_PERMISSIONS\.AUDIT_QUERY/)
  // 未新增任何独立权限或写入接口：权限常量保持与后端 AdminPermissionConstants 一致。
  assert.match(adminAuth, /AUDIT_QUERY: 'admin:audit:query'/)
  assert.doesNotMatch(routeBlock, /adminPermission: .*(?:WRITE|DELETE|UPDATE)/)

  // 路由守卫仍按 meta.adminPermission 校验，且不存在需要加入新路径的额外白名单；
  // 复用 AUDIT_QUERY 后，刷新/直达 /admin/operation-log 与操作审计同样放行或拒绝。
  const guard = router.slice(router.indexOf('const requiredPermission = to.meta?.adminPermission'))
  assert.match(guard, /if \(requiredPermission && !hasAdminPermission\(requiredPermission\)\)/)
  assert.doesNotMatch(router, /ADMIN_PERMISSION_PATHS/)
  assert.doesNotMatch(router, /operation-log['"]\s*,\s*['"]admin:/)
  assert.match(adminAuth, /path: '\/admin\/audit', permission: ADMIN_PERMISSIONS\.AUDIT_QUERY/)
})

test('侧栏菜单在后台安全分组增加操作日志，权限为 AUDIT_QUERY', () => {
  const safetyGroup = sidebar.slice(sidebar.indexOf("label: '后台安全'"), sidebar.indexOf('const visibleGroups'))
  assert.match(safetyGroup, /to: '\/admin\/audit', label: '操作审计', icon: Document, permission: ADMIN_PERMISSIONS\.AUDIT_QUERY/)
  assert.match(safetyGroup, /to: '\/admin\/operation-log', label: '操作日志', icon: Files, permission: ADMIN_PERMISSIONS\.AUDIT_QUERY/)
  assert.match(sidebar, /Files,/)
  assert.match(sidebar, /items: group\.items\.filter\(item => hasAdminPermission\(item\.permission\)\)/)
  // 非访问按钮：菜单分组不提供写入入口。
  assert.match(header, /'\/admin\/operation-log': Files/)
  assert.doesNotMatch(header, /fetchAdminOperationLog|operation-log\/.*(write|save|update)/)
})

test('API 文件仅提供只读分页与详情，路径与后端契约一致', () => {
  assert.match(api, /import api from '@\/axios'/)
  assert.match(api, /export function fetchAdminOperationLogPage\(payload\) \{\s*return api\.post\('\/admin\/operation-log\/list', payload\)/)
  assert.match(api, /export function fetchAdminOperationLogDetail\(payload\) \{\s*return api\.post\('\/admin\/operation-log\/detail', payload\)/)
  // 只有这两个导出函数；不提供保存/删除/重试写入接口。
  const exports = api.match(/export function \w+/g) || []
  assert.deepEqual(exports, ['export function fetchAdminOperationLogPage', 'export function fetchAdminOperationLogDetail'])
  assert.doesNotMatch(api, /delete|put\(|patch\(|ElMessage/)
  assert.match(page, /fetchAdminOperationLogPage\(payload\)/)
  assert.match(page, /fetchAdminOperationLogDetail\(\{ id \}\)/)
})

test('筛选面板包含全部字段、明确的查询与重置按钮，查询/重置行为正确', () => {
  for (const binding of [
    'v-model="filters.timeRange"',
    'v-model="filters.userId"',
    'v-model="filters.clientType"',
    'v-model="filters.onlyFailed"',
    'v-model="filters.requestName"',
    'v-model="filters.httpStatus"',
    'v-model="filters.businessErrorCode"',
    'v-model="filters.traceId"',
    'v-model="filters.requestPath"',
  ]) {
    assert.ok(page.includes(binding), `缺少筛选字段绑定 ${binding}`)
  }
  // 请求方法筛选已移除，也不再导出方法下拉选项。
  assert.equal(page.includes('filters.httpMethod'), false)
  assert.equal(page.includes('HTTP_METHOD_OPTIONS'), false)
  // 只看请求失败：原生复选框，变更即触发查询；请求名称支持中文模糊查询（回车/清空触发）。
  assert.match(page, /<input[\s\S]{0,120}v-model="filters\.onlyFailed"[\s\S]{0,80}type="checkbox"[\s\S]{0,80}@change="applyFilters"/)
  assert.match(page, /aria-label="只看请求失败"/)
  assert.match(page, /<el-input[\s\S]{0,120}v-model="filters\.requestName"[\s\S]{0,220}placeholder="请求名称（中文模糊）"[\s\S]{0,300}@keyup\.enter="applyFilters"[\s\S]{0,80}@clear="applyFilters"/)
  assert.match(page, /失败口径：HTTP 状态码不在 200-399，或业务错误码、异常摘要非空/)
  assert.match(page, /<el-date-picker[\s\S]{0,500}type="datetimerange"/)
  assert.match(page, /format="YYYY-MM-DD HH:mm"/)
  assert.match(page, /value-format="YYYY-MM-DD HH:mm:ss"/)
  assert.match(page, /<el-date-picker[\s\S]{0,400}@change="applyFilters"/)
  // 数字输入允许清空（清空后为 null，不传该字段），不出现未清空的值。
  const numberInputs = page.match(/<el-input-number[\s\S]*?\/>/g) || []
  assert.equal(numberInputs.length, 2)
  for (const input of numberInputs) {
    assert.match(input, /:value-on-clear="null"/)
    assert.match(input, /:controls="false"/)
    assert.match(input, /@change="applyFilters"/)
    assert.match(input, /aria-label="/)
  }
  assert.match(page, /class="admin-filter-button admin-filter-button--primary"[\s\S]{0,120}@click="applyFilters"[\s\S]{0,80}查询/)
  assert.match(page, /class="admin-filter-button admin-filter-button--secondary"[\s\S]{0,120}@click="resetFilters"[\s\S]{0,80}重置/)

  // 查询：current 重置为 1 再加载（已在第 1 页则直接重新加载）。
  assert.match(page, /function reloadFirstPage\(\) \{\s*if \(current\.value === 1\) load\(\)\s*else current\.value = 1\s*\}/)
  // 重置：清空全部条件 + 回到第 1 页重新加载。
  assert.match(page, /function resetFilters\(\) \{\s*Object\.assign\(filters, createEmptyOperationLogFilters\(\)\)\s*reloadFirstPage\(\)\s*\}/)
  // 请求体由纯函数构建；分页切换（current/pageSize）带当前 filters 重新加载。
  assert.match(page, /buildOperationLogPagePayload\(filters, \{ current: current\.value, size: pageSize\.value \}\)/)
  assert.match(page, /watch\(\[current, pageSize\], load\)/)
  assert.match(page, /onMounted\(load\)/)
  assert.match(page, /const pageSize = ref\(DEFAULT_PAGE_SIZE\)/)
})

test('加载/错误重试/空结果与乱序响应处理', () => {
  assert.match(page, /const requestId = \+\+loadSequence/)
  assert.match(page, /if \(requestId !== loadSequence\) return/)
  assert.match(page, /if \(requestId === loadSequence\) loading\.value = false/)
  assert.match(page, /if \(!data\?\.success\) throw new Error\(data\?\.message \|\| '操作日志加载失败'\)/)
  assert.match(page, /rows\.value = Array\.isArray\(data\.data\?\.records\) \? data\.data\.records : \[\]/)
  assert.match(page, /error\.value = e\.response\?\.data\?\.message \|\| e\.message \|\| '操作日志加载失败'/)
  assert.match(page, /v-if="loading"[\s\S]{0,200}加载中…/)
  assert.match(page, /v-else-if="error"[\s\S]{0,200}role="alert"/)
  assert.match(page, /v-else-if="error"[\s\S]{0,300}@click="load">重试<\/button>/)
  assert.match(page, /v-if="!rows\.length"[\s\S]{0,180}暂无符合条件的操作日志/)
  // 页面脚本不使用未等待的裸 load()/Promise，异步调用统一由事件处理器或 watch 触发。
  assert.doesNotMatch(page, /load\(\)\.then|void load\(\)|void loadDetail/)
})

test('表格列齐全、分页组件绑定与横向滚动', () => {
  const table = page.slice(page.indexOf('<table'), page.indexOf('</table>'))
  assert.match(page, /<table class="w-full min-w-\[1580px\]/)
  assert.match(page, /<div v-else class="overflow-x-auto">/)
  for (const heading of ['时间', '用户', '请求端', '请求路径', '具体请求名称', '状态码', '业务错误码', '耗时', 'IP', '异常摘要', 'traceId', '操作']) {
    assert.match(table, new RegExp(`>\\s*${heading}\\s*<`), `缺少表头 ${heading}`)
  }
  // 列表不再展示请求方法列，仅在详情抽屉保留。
  assert.doesNotMatch(table, />\s*请求方法\s*</)
  for (const field of [
    'row.createTime', 'row.clientType',
    'row.requestPath', 'row.httpStatus', 'row.businessErrorCode', 'row.durationMs', 'row.clientIp',
    'row.exceptionSummary', 'row.traceId',
  ]) {
    assert.ok(table.includes(field), `表格缺少字段 ${field}`)
  }
  assert.equal(table.includes('httpMethodLabel(row.httpMethod)'), false)
  // 失败行展示统一红色「请求失败」标识，状态码配色按统一失败口径决定。
  assert.match(table, /isOperationLogFailed\(row\)/)
  assert.match(table, /operationLogStatusBadgeClass\(row\)/)
  assert.match(table, /请求失败/)
  assert.match(table, /colspan="12"/)
  // 用户列通过纯函数合并展示 userDisplayName 与 userId（有昵称时附带 ID，否则显示用户 #ID）。
  assert.match(table, /formatUserPrimary\(row\)/)
  assert.match(table, /formatUserMeta\(row\)/)
  assert.match(page, /formatDurationMs\(row\.durationMs\)/)
  assert.match(page, /clientTypeLabel\(row\.clientType\)/)
  assert.match(table, /operationLogRequestName\(row\)/)
  assert.equal(page.includes('httpStatusBadgeClass('), false)
  assert.match(page, /:title="formatTextOrDash\(row\.exceptionSummary\)"/)
  assert.match(page, /<AdminPagination v-model:current="current" v-model:page-size="pageSize" :total="total" :disabled="loading" \/>/)
  assert.match(page, /@dblclick="handleRowDoubleClick\(\$event, \(\) => openDetail\(row\)\)"/)
  assert.match(page, /@click="openDetail\(row\)"/)
  assert.match(page, /:aria-label="`查看操作日志 \$\{row\.id\} 详情`"/)
})

test('详情抽屉按 ID 调详情接口、原样只读展示正文并标注采集时已脱敏', () => {
  const drawer = page.slice(page.indexOf('<el-drawer'), page.indexOf('</el-drawer>'))
  assert.match(drawer, /v-model="detailVisible"/)
  assert.match(drawer, /title="操作日志详情"/)
  assert.match(drawer, /class="admin-drawer admin-dialog-surface"/)
  assert.match(drawer, /v-if="detailLoading"[\s\S]{0,160}详情加载中…/)
  assert.match(drawer, /v-else-if="detailError"[\s\S]{0,260}@click="reloadDetail">重试<\/button>/)
  // 正文使用文本插值原样展示，禁止 v-html 与任何重新脱敏/解码逻辑。
  assert.match(drawer, /<pre[^>]*>\{\{ rawTextOrDash\(detail\.requestBody\) \}\}<\/pre>/)
  assert.match(drawer, /<pre[^>]*>\{\{ rawTextOrDash\(detail\.responseBody\) \}\}<\/pre>/)
  assert.match(drawer, /<pre[^>]*>\{\{ formatTextOrDash\(detail\.exceptionSummary\) \}\}<\/pre>/)
  assert.match(drawer, /detail\.traceId/)
  assert.match(drawer, /具体请求名称/)
  assert.match(drawer, /operationLogRequestName\(detail\)/)
  // 详情仍展示请求方法，并沿用统一失败口径标识失败请求。
  assert.match(drawer, /httpMethodLabel\(detail\.httpMethod\)/)
  assert.match(drawer, /isOperationLogFailed\(detail\)/)
  assert.match(drawer, /operationLogStatusBadgeClass\(detail\)/)
  assert.match(drawer, /请求失败/)
  assert.match(drawer, /采集时已脱敏/)
  assert.match(page, /rawTextOrDash/)
  assert.doesNotMatch(page, /v-html|innerHTML|decodeURIComponent|JSON\.parse\([^)]*Body|atob\(|desensit|maskSensitive|redact/i)
  assert.doesNotMatch(api, /desensit|maskSensitive|redact/i)
  // 详情按记录 id 请求，并有独立的加载状态与乱序保护；关闭抽屉时作废旧请求。
  assert.match(page, /const \{ data \} = await fetchAdminOperationLogDetail\(\{ id \}\)/)
  assert.match(page, /const requestId = \+\+detailSequence/)
  assert.match(page, /if \(requestId !== detailSequence\) return/)
  assert.match(page, /function handleDetailClosed\(\) \{\s*detailSequence \+= 1/)
  assert.match(page, /@closed="handleDetailClosed"/)
})

test('不新增依赖，只把新测试注册进 test 脚本', () => {
  assert.match(packageJson.scripts.test, /src\/utils\/operationLogQuery\.test\.mjs/)
  assert.match(packageJson.scripts.test, /src\/utils\/operationLogSource\.test\.mjs/)
  assert.deepEqual(Object.keys(packageJson.dependencies).sort(), [
    '@element-plus/icons-vue',
    '@headlessui/vue',
    '@vuepic/vue-datepicker',
    'axios',
    'echarts',
    'element-plus',
    'flowbite',
    'md-editor-v3',
    'node-forge',
    'vue',
    'vue-router',
  ])
  assert.deepEqual(Object.keys(packageJson.devDependencies).sort(), [
    '@vitejs/plugin-vue',
    '@vue/compiler-sfc',
    'autoprefixer',
    'postcss',
    'tailwindcss',
    'unplugin-auto-import',
    'unplugin-vue-components',
    'vite',
    'vite-plugin-vue-devtools',
  ].filter(key => key !== '@vue/compiler-sfc'))
})
