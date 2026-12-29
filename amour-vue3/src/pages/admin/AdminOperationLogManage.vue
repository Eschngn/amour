<template>
  <div class="space-y-5">
    <section class="admin-filter-panel" aria-label="操作日志筛选">
      <div class="admin-filter-bar">
        <div class="admin-filter-fields">
          <el-date-picker
            v-model="filters.timeRange"
            type="datetimerange"
            range-separator="至"
            start-placeholder="请求开始时间"
            end-placeholder="请求结束时间"
            format="YYYY-MM-DD HH:mm"
            value-format="YYYY-MM-DD HH:mm:ss"
            class="admin-filter-field admin-filter-field--date"
            aria-label="请求时间范围"
            @change="applyFilters"
          />
          <el-input-number
            v-model="filters.userId"
            :min="1"
            :precision="0"
            :controls="false"
            :value-on-clear="null"
            placeholder="用户 ID"
            aria-label="用户 ID"
            class="admin-filter-field admin-filter-field--select"
            @change="applyFilters"
          />
          <el-select
            v-model="filters.clientType"
            clearable
            placeholder="全部请求端"
            aria-label="请求端"
            class="admin-filter-field admin-filter-field--select"
            @change="applyFilters"
          >
            <el-option v-for="item in CLIENT_TYPE_OPTIONS" :key="item.value" :value="item.value" :label="item.label" />
          </el-select>
          <label
            class="admin-filter-field admin-filter-field--check"
            title="HTTP 状态码不在 200-399，或业务错误码、异常摘要非空"
          >
            <input
              v-model="filters.onlyFailed"
              type="checkbox"
              aria-label="只看请求失败"
              @change="applyFilters"
            />
            <span>只看请求失败</span>
          </label>
          <el-input-number
            v-model="filters.httpStatus"
            :min="100"
            :max="599"
            :precision="0"
            :controls="false"
            :value-on-clear="null"
            placeholder="状态码"
            aria-label="HTTP 状态码"
            class="admin-filter-field admin-filter-field--select"
            @change="applyFilters"
          />
          <el-input
            v-model="filters.businessErrorCode"
            clearable
            placeholder="业务错误码"
            aria-label="业务错误码"
            class="admin-filter-field admin-filter-field--select"
            @keyup.enter="applyFilters"
            @clear="applyFilters"
          />
          <el-input
            v-model="filters.traceId"
            clearable
            placeholder="traceId（精确）"
            aria-label="traceId"
            class="admin-filter-field admin-filter-field--wide"
            @keyup.enter="applyFilters"
            @clear="applyFilters"
          />
          <el-input
            v-model="filters.requestName"
            clearable
            placeholder="请求名称（中文模糊）"
            aria-label="请求名称（中文模糊）"
            class="admin-filter-field admin-filter-field--wide"
            @keyup.enter="applyFilters"
            @clear="applyFilters"
          />
          <el-input
            v-model="filters.requestPath"
            clearable
            placeholder="请求路径关键字"
            aria-label="请求路径关键字"
            class="admin-filter-field admin-filter-field--wide"
            @keyup.enter="applyFilters"
            @clear="applyFilters"
          />
        </div>
        <div class="admin-filter-actions">
          <button
            type="button"
            class="admin-filter-button admin-filter-button--primary"
            aria-label="查询操作日志"
            @click="applyFilters"
          >
            查询
          </button>
          <button
            type="button"
            class="admin-filter-button admin-filter-button--secondary"
            aria-label="重置操作日志筛选条件"
            @click="resetFilters"
          >
            重置
          </button>
          <button
            type="button"
            class="admin-filter-button admin-filter-button--secondary admin-filter-button--icon"
            aria-label="刷新操作日志"
            title="刷新操作日志"
            @click="load"
          >
            <Refresh class="h-3.5 w-3.5" :class="{ 'animate-spin': loading }" aria-hidden="true" />
          </button>
        </div>
      </div>
      <p class="mt-2 text-xs leading-5 text-slate-500">失败口径：HTTP 状态码不在 200-399，或业务错误码、异常摘要非空。</p>
    </section>

    <section class="overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-sm" aria-label="操作日志列表">
      <div v-if="loading" class="flex items-center justify-center py-20 text-sm text-slate-400" role="status">加载中…</div>
      <div v-else-if="error" class="px-6 py-16 text-center text-sm text-rose-600" role="alert">
        {{ error }}
        <button type="button" class="ml-2 font-semibold underline" @click="load">重试</button>
      </div>
      <div v-else class="overflow-x-auto">
        <table class="w-full min-w-[1580px] divide-y divide-slate-200 text-left text-sm">
          <thead class="bg-slate-50 text-xs font-medium tracking-wide text-slate-500">
            <tr>
              <th scope="col" class="whitespace-nowrap px-5 py-3">时间</th>
              <th scope="col" class="px-4 py-3">用户</th>
              <th scope="col" class="px-4 py-3">请求端</th>
              <th scope="col" class="px-4 py-3">请求路径</th>
              <th scope="col" class="px-4 py-3">具体请求名称</th>
              <th scope="col" class="px-4 py-3">状态码</th>
              <th scope="col" class="px-4 py-3">业务错误码</th>
              <th scope="col" class="px-4 py-3">耗时</th>
              <th scope="col" class="px-4 py-3">IP</th>
              <th scope="col" class="px-4 py-3">异常摘要</th>
              <th scope="col" class="px-4 py-3">traceId</th>
              <th scope="col" class="px-4 py-3 admin-table-actions">操作</th>
            </tr>
          </thead>
          <tbody class="divide-y divide-slate-100">
            <tr
              v-for="row in rows"
              :key="row.id"
              class="align-top hover:bg-slate-50/70"
              title="双击查看操作日志详情"
              @dblclick="handleRowDoubleClick($event, () => openDetail(row))"
            >
              <td class="whitespace-nowrap px-5 py-4 text-xs text-slate-500">{{ formatTextOrDash(row.createTime) }}</td>
              <td class="max-w-[14rem] px-4 py-4">
                <p class="break-words text-sm text-slate-700">{{ formatUserPrimary(row) }}</p>
                <p class="mt-1 break-all font-mono text-[11px] text-slate-400">{{ formatUserMeta(row) }}</p>
              </td>
              <td class="whitespace-nowrap px-4 py-4">
                <span class="rounded-full px-2.5 py-1 text-[11px] font-semibold" :class="clientTypeBadgeClass(row.clientType)">
                  {{ clientTypeLabel(row.clientType) }}
                </span>
              </td>
              <td class="max-w-[20rem] px-4 py-4">
                <p class="line-clamp-3 break-all font-mono text-[11px] leading-5 text-slate-600" :title="formatTextOrDash(row.requestPath)">
                  {{ formatTextOrDash(row.requestPath) }}
                </p>
              </td>
              <td class="max-w-[18rem] px-4 py-4">
                <p class="line-clamp-2 break-words text-xs font-medium leading-5 text-slate-700" :title="operationLogRequestName(row)">
                  {{ operationLogRequestName(row) }}
                </p>
              </td>
              <td class="whitespace-nowrap px-4 py-4">
                <div class="flex flex-wrap items-center gap-1.5">
                  <span
                    v-if="isOperationLogFailed(row)"
                    class="rounded-full bg-rose-50 px-2.5 py-1 text-[11px] font-semibold text-rose-600"
                  >请求失败</span>
                  <span
                    class="rounded-full px-2.5 py-1 text-[11px] font-semibold"
                    :class="operationLogStatusBadgeClass(row)"
                  >
                    {{ formatTextOrDash(row.httpStatus) }}
                  </span>
                </div>
              </td>
              <td class="max-w-[10rem] px-4 py-4">
                <span class="break-all font-mono text-[11px] text-slate-600">{{ formatTextOrDash(row.businessErrorCode) }}</span>
              </td>
              <td class="whitespace-nowrap px-4 py-4 text-xs text-slate-600">{{ formatDurationMs(row.durationMs) }}</td>
              <td class="whitespace-nowrap px-4 py-4 font-mono text-[11px] text-slate-500">{{ formatTextOrDash(row.clientIp) }}</td>
              <td class="max-w-[18rem] px-4 py-4 text-xs leading-5 text-slate-600">
                <p class="line-clamp-2 break-words" :title="formatTextOrDash(row.exceptionSummary)">{{ formatTextOrDash(row.exceptionSummary) }}</p>
              </td>
              <td class="max-w-[15rem] px-4 py-4">
                <span class="break-all font-mono text-[11px] leading-5 text-slate-500" :title="formatTextOrDash(row.traceId)">{{ formatTextOrDash(row.traceId) }}</span>
              </td>
              <td class="whitespace-nowrap px-4 py-4 admin-table-actions">
                <div class="admin-table-action-group admin-table-action-group--single">
                  <button
                    type="button"
                    class="admin-table-action text-slate-600 hover:bg-slate-100"
                    :aria-label="`查看操作日志 ${row.id} 详情`"
                    @click="openDetail(row)"
                  >
                    <View class="admin-table-action__icon" aria-hidden="true" />
                    <span>详情</span>
                  </button>
                </div>
              </td>
            </tr>
            <tr v-if="!rows.length">
              <td colspan="12" class="px-6 py-16 text-center text-sm text-slate-400">暂无符合条件的操作日志</td>
            </tr>
          </tbody>
        </table>
      </div>
      <AdminPagination v-model:current="current" v-model:page-size="pageSize" :total="total" :disabled="loading" />
    </section>

    <!-- 只读详情：正文展示采集时已脱敏、截断后的存储值，仅原样回看，不修改、不重新脱敏。 -->
    <el-drawer
      v-model="detailVisible"
      title="操作日志详情"
      size="min(760px, calc(100vw - 24px))"
      class="admin-drawer admin-dialog-surface"
      modal-class="admin-modal-overlay"
      append-to-body
      destroy-on-close
      @closed="handleDetailClosed"
    >
      <div v-if="detailLoading" class="flex items-center justify-center py-20 text-sm text-slate-400" role="status">详情加载中…</div>
      <div v-else-if="detailError" class="px-6 py-16 text-center text-sm text-rose-600" role="alert">
        {{ detailError }}
        <button type="button" class="ml-2 font-semibold underline" @click="reloadDetail">重试</button>
      </div>
      <div v-else-if="detail" class="space-y-5 text-sm">
        <section class="rounded-xl border border-slate-200 bg-slate-50/70 p-4">
          <div class="grid gap-3 sm:grid-cols-2">
            <div>
              <p class="text-[11px] text-slate-400">记录 ID</p>
              <p class="mt-1 font-mono text-xs text-slate-700">#{{ detail.id ?? '-' }}</p>
            </div>
            <div>
              <p class="text-[11px] text-slate-400">请求时间</p>
              <p class="mt-1 text-slate-700">{{ formatTextOrDash(detail.createTime) }}</p>
            </div>
            <div>
              <p class="text-[11px] text-slate-400">用户</p>
              <p class="mt-1 text-slate-700">{{ formatUserPrimary(detail) }}</p>
              <p class="mt-1 break-all font-mono text-[11px] text-slate-400">{{ formatUserMeta(detail) }}</p>
            </div>
            <div>
              <p class="text-[11px] text-slate-400">请求端</p>
              <p class="mt-1">
                <span class="rounded-full px-2.5 py-1 text-[11px] font-semibold" :class="clientTypeBadgeClass(detail.clientType)">
                  {{ clientTypeLabel(detail.clientType) }}
                </span>
              </p>
            </div>
            <div>
              <p class="text-[11px] text-slate-400">请求方法</p>
              <p class="mt-1 font-mono text-xs font-semibold text-slate-700">{{ httpMethodLabel(detail.httpMethod) }}</p>
            </div>
            <div>
              <p class="text-[11px] text-slate-400">具体请求名称</p>
              <p class="mt-1 break-words text-xs font-medium text-slate-700">{{ operationLogRequestName(detail) }}</p>
            </div>
            <div>
              <p class="text-[11px] text-slate-400">状态码 / 业务错误码</p>
              <p class="mt-1 flex flex-wrap items-center gap-2">
                <span
                  v-if="isOperationLogFailed(detail)"
                  class="rounded-full bg-rose-50 px-2.5 py-1 text-[11px] font-semibold text-rose-600"
                >请求失败</span>
                <span
                  class="rounded-full px-2.5 py-1 text-[11px] font-semibold"
                  :class="operationLogStatusBadgeClass(detail)"
                >
                  {{ formatTextOrDash(detail.httpStatus) }}
                </span>
                <span class="break-all font-mono text-[11px] text-slate-600">{{ formatTextOrDash(detail.businessErrorCode) }}</span>
              </p>
            </div>
            <div>
              <p class="text-[11px] text-slate-400">耗时</p>
              <p class="mt-1 text-slate-700">{{ formatDurationMs(detail.durationMs) }}</p>
            </div>
            <div>
              <p class="text-[11px] text-slate-400">客户端 IP</p>
              <p class="mt-1 break-all font-mono text-xs text-slate-600">{{ formatTextOrDash(detail.clientIp) }}</p>
            </div>
          </div>
          <div class="mt-3 space-y-3">
            <div>
              <p class="text-[11px] text-slate-400">请求路径</p>
              <p class="mt-1 break-all font-mono text-xs leading-5 text-slate-700">{{ formatTextOrDash(detail.requestPath) }}</p>
            </div>
            <div>
              <p class="text-[11px] text-slate-400">traceId</p>
              <p class="mt-1 break-all font-mono text-xs leading-5 text-slate-700">{{ formatTextOrDash(detail.traceId) }}</p>
            </div>
            <div>
              <p class="text-[11px] text-slate-400">异常摘要</p>
              <pre class="mt-1 whitespace-pre-wrap break-words rounded-xl border border-slate-200 bg-white p-3 text-xs leading-6 text-slate-700">{{ formatTextOrDash(detail.exceptionSummary) }}</pre>
            </div>
          </div>
        </section>

        <section class="space-y-3" aria-label="请求与响应正文">
          <div class="rounded-xl border border-amber-200 bg-amber-50/70 px-3 py-2 text-xs leading-5 text-amber-800">
            以下正文为采集时已脱敏并截断后的存储值，仅原样只读展示。
          </div>
          <div>
            <p class="text-[11px] text-slate-400">请求正文（requestBody · 采集时已脱敏）</p>
            <pre class="mt-1 whitespace-pre-wrap break-words rounded-xl border border-slate-200 bg-white p-3 text-xs leading-6 text-slate-700">{{ rawTextOrDash(detail.requestBody) }}</pre>
          </div>
          <div>
            <p class="text-[11px] text-slate-400">响应正文（responseBody · 采集时已脱敏）</p>
            <pre class="mt-1 whitespace-pre-wrap break-words rounded-xl border border-slate-200 bg-white p-3 text-xs leading-6 text-slate-700">{{ rawTextOrDash(detail.responseBody) }}</pre>
          </div>
        </section>
      </div>
      <div v-else class="py-16 text-center text-sm text-slate-400">暂无日志详情</div>
    </el-drawer>
  </div>
</template>

<script setup>
import { onMounted, reactive, ref, watch } from 'vue'
import { Refresh, View } from '@element-plus/icons-vue'
import AdminPagination from '@/components/admin/AdminPagination.vue'
import { handleRowDoubleClick } from '@/utils/adminRowDoubleClick'
import { fetchAdminOperationLogDetail, fetchAdminOperationLogPage } from '@/api/admin/operationLog'
import {
  CLIENT_TYPE_OPTIONS,
  DEFAULT_PAGE_SIZE,
  buildOperationLogPagePayload,
  clientTypeBadgeClass,
  clientTypeLabel,
  createEmptyOperationLogFilters,
  formatDurationMs,
  formatTextOrDash,
  formatUserMeta,
  formatUserPrimary,
  httpMethodLabel,
  isOperationLogFailed,
  operationLogStatusBadgeClass,
  operationLogRequestName,
  rawTextOrDash,
} from '@/utils/operationLogQuery'

const filters = reactive(createEmptyOperationLogFilters())
const current = ref(1)
const pageSize = ref(DEFAULT_PAGE_SIZE)
const total = ref(0)
const rows = ref([])
const loading = ref(false)
const error = ref('')

/** 抽屉打开时先展示加载态，不阻塞列表与其他操作。 */
const detailVisible = ref(false)
const detailLoading = ref(false)
const detailError = ref('')
const detail = ref(null)
const detailTargetId = ref(null)

let loadSequence = 0

/** 加载当前页；只接受最新一次请求的响应，避免快速切页/筛选时旧响应覆盖新结果。 */
async function load() {
  const requestId = ++loadSequence
  const payload = buildOperationLogPagePayload(filters, { current: current.value, size: pageSize.value })
  loading.value = true
  error.value = ''
  try {
    const { data } = await fetchAdminOperationLogPage(payload)
    if (requestId !== loadSequence) return
    if (!data?.success) throw new Error(data?.message || '操作日志加载失败')
    rows.value = Array.isArray(data.data?.records) ? data.data.records : []
    total.value = Number(data.data?.total) || 0
  } catch (e) {
    if (requestId !== loadSequence) return
    rows.value = []
    total.value = 0
    error.value = e.response?.data?.message || e.message || '操作日志加载失败'
  } finally {
    if (requestId === loadSequence) loading.value = false
  }
}

/** 回到第 1 页并按当前条件重新加载；已在第 1 页时直接加载。 */
function reloadFirstPage() {
  if (current.value === 1) load()
  else current.value = 1
}

/** 查询 / 单个条件变化：页码归 1 后重新查询。 */
function applyFilters() {
  reloadFirstPage()
}

/** 重置全部筛选条件，回到第 1 页加载最新日志。 */
function resetFilters() {
  Object.assign(filters, createEmptyOperationLogFilters())
  reloadFirstPage()
}

let detailSequence = 0

async function loadDetail(id) {
  if (id === null || id === undefined) return
  detailTargetId.value = id
  const requestId = ++detailSequence
  detailLoading.value = true
  detailError.value = ''
  detail.value = null
  try {
    const { data } = await fetchAdminOperationLogDetail({ id })
    if (requestId !== detailSequence) return
    if (!data?.success) throw new Error(data?.message || '操作日志详情加载失败')
    detail.value = data.data || null
  } catch (e) {
    if (requestId !== detailSequence) return
    detailError.value = e.response?.data?.message || e.message || '操作日志详情加载失败'
  } finally {
    if (requestId === detailSequence) detailLoading.value = false
  }
}

/** 双击行或点击「详情」：只读拉取单条详情并打开抽屉。 */
function openDetail(row) {
  if (!row) return
  detailVisible.value = true
  loadDetail(row.id)
}

function reloadDetail() {
  loadDetail(detailTargetId.value)
}

function handleDetailClosed() {
  detailSequence += 1
  detailLoading.value = false
  detailError.value = ''
  detail.value = null
  detailTargetId.value = null
}

watch([current, pageSize], load)
onMounted(load)
</script>
