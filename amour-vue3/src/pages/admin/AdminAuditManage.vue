<template>
  <div class="space-y-5">
    <section class="admin-filter-panel">
      <div class="admin-filter-bar">
        <div class="admin-filter-fields">
          <el-select
            v-model="filters.action"
            clearable
            filterable
            placeholder="全部动作"
            class="admin-filter-field admin-filter-field--select"
            @change="applyFilters"
          >
            <el-option v-for="item in actionOptions" :key="item.value" :value="item.value" :label="item.label" />
          </el-select>
          <el-select
            v-model="filters.targetType"
            clearable
            placeholder="全部目标"
            class="admin-filter-field admin-filter-field--select"
            @change="applyFilters"
          >
            <el-option value="space" label="情侣空间" />
            <el-option value="content" label="内容" />
            <el-option value="user" label="用户" />
            <el-option value="dict" label="字典/配置" />
          </el-select>
          <el-input-number
            v-model="filters.targetSpaceId"
            :min="1"
            :controls="false"
            placeholder="空间 ID"
            class="admin-filter-field admin-filter-field--select"
            @change="applyFilters"
          />
          <el-date-picker
            v-model="filters.timeRange"
            type="datetimerange"
            range-separator="至"
            start-placeholder="开始时间"
            end-placeholder="结束时间"
            format="YYYY-MM-DD HH:mm"
            value-format="YYYY-MM-DD HH:mm:ss"
            class="admin-filter-field admin-filter-field--date"
            @change="applyFilters"
          />
        </div>
        <div class="admin-filter-actions">
          <button
            type="button"
            class="admin-filter-button admin-filter-button--secondary admin-filter-button--icon"
            aria-label="刷新审计日志"
            title="刷新审计日志"
            @click="load"
          >
            <Refresh class="h-3.5 w-3.5" :class="{ 'animate-spin': loading }" aria-hidden="true" />
          </button>
        </div>
      </div>
    </section>

    <section class="overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-sm">
      <div v-if="loading" class="flex items-center justify-center py-20 text-sm text-slate-400">加载中…</div>
      <div v-else-if="error" class="px-6 py-16 text-center text-sm text-rose-600">
        {{ error }}
        <button type="button" class="ml-2 font-semibold underline" @click="load">重试</button>
      </div>
      <div v-else class="overflow-x-auto">
        <table class="w-full min-w-[880px] divide-y divide-slate-200 text-left text-sm">
          <thead class="bg-slate-50 text-xs font-medium tracking-wide text-slate-500">
            <tr>
              <th class="px-5 py-3">时间</th>
              <th class="px-4 py-3">管理员</th>
              <th class="px-4 py-3">动作</th>
              <th class="px-4 py-3">目标</th>
              <th class="px-4 py-3">原因</th>
              <th class="px-4 py-3">结果</th>
            </tr>
          </thead>
          <tbody class="divide-y divide-slate-100">
            <tr
              v-for="row in rows"
              :key="row.id"
              class="align-top hover:bg-slate-50/70"
              title="双击查看审计记录详情"
              @dblclick="handleRowDoubleClick($event, () => openDetail(row))"
            >
              <td class="whitespace-nowrap px-5 py-4 text-xs text-slate-500">{{ row.createTime || '-' }}</td>
              <td class="px-4 py-4">
                <p class="text-sm text-slate-700">{{ row.adminDisplayName || '管理员' }}</p>
                <p class="mt-1 font-mono text-[11px] text-slate-400">{{ row.adminAmourId || '-' }}</p>
              </td>
              <td class="px-4 py-4">
                <p class="cursor-help font-medium text-slate-800" :title="row.action">{{ row.actionText || row.action }}</p>
              </td>
              <td class="max-w-[20rem] px-4 py-4 text-xs text-slate-600">
                <p>{{ row.targetTypeText || row.targetType || '-' }}</p>
                <p class="mt-1 font-mono text-[11px] text-slate-400">
                  <span v-if="row.targetSpaceId">空间 #{{ row.targetSpaceId }}</span>
                  <span v-if="row.targetContentType"> · {{ row.targetContentType }} #{{ row.targetContentId }}</span>
                  <span v-if="row.targetUserId"> · 用户 #{{ row.targetUserId }}</span>
                  <span v-if="row.targetReviewId"> · 审核提交 #{{ row.targetReviewId }}</span>
                </p>
                <p v-if="row.detail" class="mt-1 line-clamp-2 break-words text-[11px] leading-5 text-slate-400" :title="row.detail">{{ row.detail }}</p>
              </td>
              <td class="max-w-[18rem] px-4 py-4 text-xs leading-5 text-slate-600">
                <p class="line-clamp-2 break-words" :title="row.reason || '-'">{{ row.reason || '-' }}</p>
              </td>
              <td class="whitespace-nowrap px-4 py-4">
                <span class="rounded-full px-2.5 py-1 text-[11px] font-semibold" :class="row.result === 'FAILURE' ? 'bg-rose-50 text-rose-600' : 'bg-emerald-50 text-emerald-600'">
                  {{ row.result === 'FAILURE' ? '失败' : '成功' }}
                </span>
              </td>
            </tr>
            <tr v-if="!rows.length">
              <td colspan="6" class="px-6 py-16 text-center text-sm text-slate-400">暂无审计记录</td>
            </tr>
          </tbody>
        </table>
      </div>
      <AdminPagination v-model:current="current" v-model:page-size="pageSize" :total="total" :disabled="loading" />
    </section>

    <!-- 双击行只读详情：审计记录不可编辑，这里仅做字段回看，不新增接口。 -->
    <el-drawer
      v-model="auditDetailVisible"
      title="审计记录详情"
      size="min(720px, calc(100vw - 24px))"
      class="admin-drawer admin-dialog-surface"
      modal-class="admin-modal-overlay"
      append-to-body
      destroy-on-close
    >
      <div v-if="auditDetail" class="space-y-5 text-sm">
        <section class="rounded-xl border border-slate-200 bg-slate-50/70 p-4">
          <div class="grid gap-3 sm:grid-cols-2">
            <div>
              <p class="text-[11px] text-slate-400">记录 ID</p>
              <p class="mt-1 font-mono text-xs text-slate-700">#{{ auditDetail.id ?? '-' }}</p>
            </div>
            <div>
              <p class="text-[11px] text-slate-400">操作时间</p>
              <p class="mt-1 text-slate-700">{{ auditDetail.createTime || '-' }}</p>
            </div>
            <div>
              <p class="text-[11px] text-slate-400">操作管理员</p>
              <p class="mt-1 text-slate-700">{{ auditDetail.adminDisplayName || '管理员' }}</p>
              <p class="mt-1 font-mono text-[11px] text-slate-400">{{ auditDetail.adminAmourId || '-' }}</p>
            </div>
            <div>
              <p class="text-[11px] text-slate-400">执行结果</p>
              <p class="mt-1">
                <span
                  class="rounded-full px-2.5 py-1 text-[11px] font-semibold"
                  :class="auditDetail.result === 'FAILURE' ? 'bg-rose-50 text-rose-600' : 'bg-emerald-50 text-emerald-600'"
                >
                  {{ auditDetail.result === 'FAILURE' ? '失败' : '成功' }}
                </span>
              </p>
            </div>
          </div>
        </section>

        <section class="space-y-3">
          <div>
            <p class="text-[11px] text-slate-400">动作</p>
            <p class="mt-1 font-medium text-slate-900">{{ auditDetail.actionText || auditDetail.action || '-' }}</p>
            <p class="mt-1 font-mono text-[11px] text-slate-400">{{ auditDetail.action || '-' }}</p>
          </div>
          <div>
            <p class="text-[11px] text-slate-400">目标</p>
            <p class="mt-1 text-slate-700">{{ auditDetail.targetTypeText || auditDetail.targetType || '-' }}</p>
            <p class="mt-1 font-mono text-[11px] text-slate-500">
              <span v-if="auditDetail.targetSpaceId">空间 #{{ auditDetail.targetSpaceId }}</span>
              <span v-if="auditDetail.targetContentType"> · {{ auditDetail.targetContentType }} #{{ auditDetail.targetContentId }}</span>
              <span v-if="auditDetail.targetUserId"> · 用户 #{{ auditDetail.targetUserId }}</span>
              <span v-if="auditDetail.targetReviewId"> · 审核提交 #{{ auditDetail.targetReviewId }}</span>
            </p>
          </div>
          <div>
            <p class="text-[11px] text-slate-400">原因</p>
            <p class="mt-1 whitespace-pre-wrap break-words rounded-xl border border-slate-200 bg-white p-3 text-xs leading-6 text-slate-700">{{ auditDetail.reason || '-' }}</p>
          </div>
          <div v-if="auditDetail.detail">
            <p class="text-[11px] text-slate-400">附加信息</p>
            <pre class="mt-1 whitespace-pre-wrap break-words rounded-xl border border-slate-200 bg-white p-3 text-xs leading-6 text-slate-700">{{ auditDetail.detail }}</pre>
          </div>
        </section>
      </div>
      <div v-else class="py-16 text-center text-sm text-slate-400">暂无记录数据</div>
    </el-drawer>
  </div>
</template>

<script setup>
import { onMounted, reactive, ref, watch } from 'vue'
import { Refresh } from '@element-plus/icons-vue'
import AdminPagination from '@/components/admin/AdminPagination.vue'
import { handleRowDoubleClick } from '@/utils/adminRowDoubleClick'
import { fetchAdminAuditPage } from '@/api/admin/audit'

const actionOptions = [
  { value: 'SPACE_DETAIL_VIEW', label: '查看空间详情' },
  { value: 'SPACE_RESTORE', label: '人工恢复空间' },
  { value: 'CONTENT_VIEW', label: '查看内容详情' },
  { value: 'CONTENT_VISIBILITY', label: '调整内容可见性' },
  { value: 'CONTENT_DELETE', label: '逻辑删除内容' },
  { value: 'SPACE_REVIEW_VIEW', label: '查看空间审核详情' },
  { value: 'SPACE_REVIEW_APPROVE', label: '通过空间审核' },
  { value: 'SPACE_REVIEW_REJECT', label: '驳回空间审核（全部）' },
  { value: 'SPACE_REVIEW_REJECT_ITEM', label: '驳回待审核项' },
  { value: 'SPACE_REVIEW_WITHDRAW', label: '撤回空间审核' },
  { value: 'SPACE_REVIEW_UNPUBLISH', label: '暂停空间公开' },
  { value: 'SPACE_REVIEW_UNPUBLISH_CONTENT', label: '下架公开内容' },
  { value: 'SPACE_PLAZA_ORDER_UPDATE', label: '调整广场排序' },
  { value: 'SPACE_PLAZA_ORDER_RESET', label: '恢复广场默认排序' },
  { value: 'USER_DISABLE', label: '停用用户' },
  { value: 'USER_UPDATE', label: '更新用户' },
]

const filters = reactive({ action: null, targetType: null, targetSpaceId: null, timeRange: null })
const current = ref(1)
const pageSize = ref(10)
const total = ref(0)
const rows = ref([])
const loading = ref(false)
const error = ref('')
/** 双击行打开的只读详情：直接复用列表行数据，不额外请求接口。 */
const auditDetailVisible = ref(false)
const auditDetail = ref(null)

function openDetail(row) {
  if (!row) return
  auditDetail.value = row
  auditDetailVisible.value = true
}

let loadSequence = 0
async function load() {
  const requestId = ++loadSequence
  loading.value = true
  error.value = ''
  try {
    const timeRange = Array.isArray(filters.timeRange) ? filters.timeRange : []
    const { data } = await fetchAdminAuditPage({
      current: current.value,
      size: pageSize.value,
      action: filters.action || undefined,
      targetType: filters.targetType || undefined,
      targetSpaceId: filters.targetSpaceId || undefined,
      startTime: timeRange[0] || undefined,
      endTime: timeRange[1] || undefined,
    })
    if (requestId !== loadSequence) return
    if (!data?.success) throw new Error(data?.message || '审计日志加载失败')
    rows.value = Array.isArray(data.data?.records) ? data.data.records : []
    total.value = Number(data.data?.total) || 0
  } catch (e) {
    if (requestId !== loadSequence) return
    rows.value = []
    total.value = 0
    error.value = e.response?.data?.message || e.message || '审计日志加载失败'
  } finally {
    if (requestId === loadSequence) loading.value = false
  }
}

function applyFilters() {
  if (current.value === 1) load()
  else current.value = 1
}

watch([current, pageSize], load)
onMounted(load)
</script>
