<template>
  <div class="space-y-5">
    <!-- 视图切换：正式空间列表 / 已销毁空间留档（管理员恢复入口） -->
    <nav class="flex flex-wrap items-center gap-1 rounded-xl border border-slate-200 bg-white p-1" aria-label="空间视图切换">
      <button
        type="button"
        class="rounded-lg px-3.5 py-2 text-xs font-semibold transition"
        :class="view === 'spaces' ? 'bg-rose-600 text-white shadow-sm' : 'text-slate-600 hover:bg-slate-100'"
        :aria-pressed="view === 'spaces' ? 'true' : 'false'"
        @click="switchView('spaces')"
      >
        空间列表
      </button>
      <button
        type="button"
        class="rounded-lg px-3.5 py-2 text-xs font-semibold transition"
        :class="view === 'plaza' ? 'bg-rose-600 text-white shadow-sm' : 'text-slate-600 hover:bg-slate-100'"
        :aria-pressed="view === 'plaza' ? 'true' : 'false'"
        @click="switchView('plaza')"
      >
        广场排序
      </button>
      <button
        type="button"
        class="rounded-lg px-3.5 py-2 text-xs font-semibold transition"
        :class="view === 'archives' ? 'bg-rose-600 text-white shadow-sm' : 'text-slate-600 hover:bg-slate-100'"
        :aria-pressed="view === 'archives' ? 'true' : 'false'"
        @click="switchView('archives')"
      >
        已销毁空间（留档）
      </button>
    </nav>

    <!-- ==================== 正式空间列表 ==================== -->
    <template v-if="view === 'spaces'">
    <section class="admin-filter-panel">
      <div class="admin-filter-bar">
        <div class="admin-filter-fields">
          <label class="admin-filter-field admin-filter-field--search">
            <Search class="admin-search-icon" aria-hidden="true" />
            <input
              v-model="filters.keyword"
              type="search"
              aria-label="搜索情侣空间"
              placeholder="搜索空间名、spaceCode 或成员恋语 ID"
              class="admin-search-input"
              @keyup.enter="applyFilters"
            >
          </label>
          <el-select
            v-model="filters.status"
            clearable
            placeholder="全部状态"
            class="admin-filter-field admin-filter-field--select"
            @change="applyFilters"
          >
            <el-option :value="0" label="等待绑定" />
            <el-option :value="1" label="正常" />
            <el-option :value="2" label="已冻结" />
            <el-option :value="3" label="已归档" />
            <el-option :value="4" label="删除等待期" />
            <el-option :value="5" label="双方已解绑" />
            <!-- status=6 由创建者在另一半加入前销毁：列表里可定位，恢复入口在「已销毁空间（留档）」视图。 -->
            <el-option :value="6" label="已销毁（留档）" />
          </el-select>
          <el-select
            v-model="filters.visibility"
            clearable
            placeholder="全部公开状态"
            class="admin-filter-field admin-filter-field--select"
            @change="applyFilters"
          >
            <el-option :value="0" label="私密" />
            <el-option :value="1" label="公开" />
          </el-select>
        </div>
        <div class="admin-filter-actions">
          <button
            type="button"
            class="admin-filter-button admin-filter-button--primary"
            @click="applyFilters"
          >
            查询
          </button>
          <button
            type="button"
            class="admin-filter-button admin-filter-button--secondary admin-filter-button--icon"
            aria-label="刷新空间列表"
            title="刷新空间列表"
            @click="load"
          >
            <Refresh class="h-3.5 w-3.5" :class="{ 'animate-spin': loading }" aria-hidden="true" />
          </button>
        </div>
      </div>
    </section>

    <section class="overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-sm">
      <div v-if="loading" class="flex items-center justify-center py-24 text-sm text-slate-400">加载中…</div>
      <div v-else-if="error" class="px-6 py-16 text-center text-sm text-rose-600">
        {{ error }}
        <button type="button" class="ml-2 font-semibold underline" @click="load">重试</button>
      </div>
      <div v-else-if="!rows.length" class="px-6 py-20 text-center">
        <Connection class="mx-auto h-9 w-9 text-slate-200" />
        <p class="mt-3 text-sm font-medium text-slate-600">暂无符合条件的情侣空间</p>
        <p class="mt-1 text-xs text-slate-400">调整关键字、状态或公开状态后再查询。</p>
      </div>
      <div v-else class="overflow-x-auto">
        <table class="w-full min-w-[900px] divide-y divide-slate-200 text-left text-sm">
          <thead class="bg-slate-50 text-xs font-medium tracking-wide text-slate-500">
            <tr>
              <th class="px-6 py-3">空间</th>
              <th class="px-4 py-3">成员</th>
              <th class="px-4 py-3">状态</th>
              <th class="px-4 py-3">公开</th>
              <th class="px-4 py-3">公开审核</th>
              <th class="px-4 py-3">内容</th>
              <th class="px-6 py-3 admin-table-actions">操作</th>
            </tr>
          </thead>
          <tbody class="divide-y divide-slate-100">
            <tr
              v-for="row in rows"
              :key="row.spaceId"
              class="align-top hover:bg-slate-50/70"
              title="双击查看空间详情"
              @dblclick="handleRowDoubleClick($event, () => openDetail(row))"
            >
              <td class="max-w-[18rem] px-6 py-4">
                <p class="truncate font-medium text-slate-800" :title="row.spaceName || '未命名空间'">{{ row.spaceName || '未命名空间' }}</p>
                <p class="mt-1 truncate font-mono text-[11px] text-slate-400" :title="`空间 ID ${row.spaceId}`">ID {{ row.spaceId }} · {{ row.spaceCode || '-' }}</p>
              </td>
              <td class="px-4 py-4">
                <div v-if="row.members?.length" class="space-y-1.5">
                  <div v-for="member in row.members" :key="`${member.memberRole}-${member.amourId}-${member.status}`" class="flex items-center gap-2">
                    <span class="flex h-7 w-7 shrink-0 items-center justify-center overflow-hidden rounded-full bg-rose-100 text-[10px] font-bold text-rose-500">
                      <img v-if="member.avatar" :src="member.avatar" alt="" class="h-7 w-7 rounded-full object-cover">
                      <template v-else>{{ (member.displayName || '恋').slice(0, 1) }}</template>
                    </span>
                    <div class="min-w-0 flex-1">
                      <p class="truncate text-xs font-medium text-slate-700">{{ member.displayName || '恋人' }}</p>
                      <p class="truncate font-mono text-[10px] text-slate-400">{{ member.amourId || '-' }} · {{ member.roleText }}</p>
                    </div>
                    <span v-if="member.status !== 1" class="shrink-0 rounded-full bg-slate-100 px-1.5 py-0.5 text-[10px] text-slate-500">{{ member.statusText }}</span>
                  </div>
                </div>
                <p v-else class="text-xs text-rose-500">缺少成员关系</p>
              </td>
              <td class="whitespace-nowrap px-4 py-4">
                <span class="inline-flex rounded-full px-2.5 py-1 text-[11px] font-semibold" :class="statusClass(row.status)">{{ row.statusText }}</span>
              </td>
              <td class="whitespace-nowrap px-4 py-4">
                <span class="inline-flex rounded-full px-2.5 py-1 text-[11px] font-semibold" :class="row.visibility === 1 ? 'bg-emerald-50 text-emerald-600' : 'bg-slate-100 text-slate-500'">
                  {{ row.visibilityText || '私密' }}
                </span>
              </td>
              <td class="whitespace-nowrap px-4 py-4">
                <div v-if="row.review?.pending" class="space-y-1">
                  <span class="inline-flex rounded-full bg-amber-50 px-2 py-0.5 text-[10px] font-semibold text-amber-700">
                    待审核 {{ row.review.pendingItemCount || 0 }} 项
                  </span>
                  <p class="text-[10px] text-slate-400">{{ row.review.reviewTypeText || '公开审核' }}</p>
                </div>
                <div v-else-if="row.review?.lastReviewStatus" class="space-y-1" :title="row.review.rejectReason || ''">
                  <span
                    class="inline-flex rounded-full px-2 py-0.5 text-[10px] font-semibold"
                    :class="row.review.lastReviewStatus === 'APPROVED' ? 'bg-emerald-50 text-emerald-600' : 'bg-rose-50 text-rose-600'"
                  >
                    {{ row.review.lastReviewStatusText }}
                  </span>
                  <p class="text-[10px] text-slate-400">{{ row.review.lastReviewAt || '-' }}</p>
                </div>
                <span v-else class="text-xs text-slate-400">暂无记录</span>
              </td>
              <td class="whitespace-nowrap px-4 py-4">
                <p class="text-xs font-semibold text-slate-700" :title="contentBreakdown(row)">{{ row.contentCount ?? 0 }} 项</p>
              </td>
              <td class="whitespace-nowrap px-6 py-4 admin-table-actions">
                <div class="admin-table-action-group admin-table-action-group--space">
                  <button type="button" class="admin-table-action text-slate-600 hover:bg-slate-100" @click="openDetail(row)">
                    <View class="h-3.5 w-3.5" aria-hidden="true" />详情
                  </button>
                  <button
                    v-if="row.status === 5 && canRestoreSpace"
                    type="button"
                    class="admin-table-action text-emerald-600 hover:bg-emerald-50"
                    :disabled="!row.restorable || restoringId !== null"
                    :title="row.restorable ? '' : row.restoreBlockReason"
                    @click="restore(row)"
                  >
                    <CircleCheck class="h-3.5 w-3.5" aria-hidden="true" />{{ restoringId === row.spaceId ? '恢复中…' : '人工恢复' }}
                  </button>
                </div>
              </td>
            </tr>
          </tbody>
        </table>
      </div>
      <AdminPagination v-model:current="current" v-model:page-size="pageSize" :total="total" :disabled="loading" />
    </section>
    </template>

    <!-- ==================== 广场排序 ==================== -->
    <template v-else-if="view === 'plaza'">
      <!-- 恋爱广场开关：模块总开关，关闭后 Web 与小程序入口同时隐藏、公开接口拒绝访问 -->
      <section class="overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-sm">
        <div class="flex flex-wrap items-center justify-between gap-4 px-6 py-5">
          <div class="min-w-0">
            <div class="flex flex-wrap items-center gap-2">
              <h3 class="text-sm font-semibold text-slate-800">恋爱广场开关</h3>
              <span
                v-if="plazaSwitchLoading"
                class="text-[11px] text-slate-400"
              >加载中…</span>
              <span
                v-else-if="plazaSwitchError"
                class="text-[11px] text-rose-500"
              >状态读取失败</span>
              <span
                v-else
                class="inline-flex rounded-full px-2.5 py-1 text-[11px] font-semibold"
                :class="plazaSwitchEnabled ? 'bg-emerald-50 text-emerald-600' : 'bg-rose-50 text-rose-600'"
              >
                {{ plazaSwitchEnabled ? '已开启' : '已关闭' }}
              </span>
            </div>
            <p class="mt-1 text-[11px] leading-5 text-slate-500">
              关闭后 Web 端进入将跳转登录页、小程序端进入将落在「我的」，两端入口同时隐藏、公开接口拒绝访问；未配置时默认开启。
            </p>
          </div>
          <div class="flex shrink-0 items-center gap-3">
            <button
              type="button"
              class="admin-filter-button admin-filter-button--secondary admin-filter-button--icon"
              aria-label="刷新恋爱广场开关"
              title="刷新恋爱广场开关"
              :disabled="plazaSwitchLoading || plazaSwitchSaving"
              @click="loadPlazaSwitch"
            >
              <Refresh class="h-3.5 w-3.5" :class="{ 'animate-spin': plazaSwitchLoading }" aria-hidden="true" />
            </button>
            <el-switch
              v-model="plazaSwitchEnabled"
              :disabled="!canWritePlazaSwitch || plazaSwitchLoading || plazaSwitchSaving"
              :loading="plazaSwitchSaving"
              active-text="开启"
              inactive-text="关闭"
              aria-label="恋爱广场总开关"
              @change="onPlazaSwitchChange"
            />
          </div>
        </div>
        <div v-if="plazaSwitchError" class="border-t border-rose-100 px-6 py-3 text-xs text-rose-600">
          {{ plazaSwitchError }}
          <button type="button" class="ml-2 font-semibold underline" @click="loadPlazaSwitch">重试</button>
        </div>
      </section>

      <p
        v-if="!canWritePlazaSwitch"
        class="rounded-xl border border-amber-200 bg-amber-50/70 px-4 py-3 text-xs leading-5 text-amber-700"
        role="status"
      >
        当前账号只有查看权限，不能调整恋爱广场开关。如需修改，请使用具备「恋爱广场开关」写权限的管理员账号。
      </p>

      <section class="admin-filter-panel">
        <div class="admin-filter-bar">
          <div class="admin-filter-fields">
            <div class="min-w-0">
              <p class="text-xs font-semibold text-slate-700">恋爱广场当前顺序</p>
              <p class="mt-1 text-[11px] leading-5 text-slate-500">
                数字越大越靠前，0 表示按首次公开时间排序。保存或恢复默认值后，Web 与小程序刷新恋爱广场即可看到新顺序。
              </p>
            </div>
          </div>
          <div class="admin-filter-actions">
            <button
              type="button"
              class="admin-filter-button admin-filter-button--secondary admin-filter-button--icon"
              aria-label="刷新广场排序"
              title="刷新广场排序"
              @click="loadPlazaOrder"
            >
              <Refresh class="h-3.5 w-3.5" :class="{ 'animate-spin': plazaLoading }" aria-hidden="true" />
            </button>
            <button
              v-if="canWritePlazaOrder"
              type="button"
              class="admin-filter-button admin-filter-button--secondary"
              :disabled="resettingPlaza || savingPlazaId !== null"
              @click="resetPlazaOrder"
            >
              {{ resettingPlaza ? '恢复中…' : '恢复默认值' }}
            </button>
          </div>
        </div>
      </section>

      <p
        v-if="!canWritePlazaOrder"
        class="rounded-xl border border-amber-200 bg-amber-50/70 px-4 py-3 text-xs leading-5 text-amber-700"
        role="status"
      >
        当前账号只有查看权限，不能调整广场排序。如需修改，请使用具备「广场排序」写权限的管理员账号。
      </p>

      <section class="overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-sm">
        <div v-if="plazaLoading" class="flex items-center justify-center py-24 text-sm text-slate-400">加载中…</div>
        <div v-else-if="plazaError" class="px-6 py-16 text-center text-sm text-rose-600">
          {{ plazaError }}
          <button type="button" class="ml-2 font-semibold underline" @click="loadPlazaOrder">重试</button>
        </div>
        <div v-else-if="!plazaRows.length" class="px-6 py-20 text-center">
          <Connection class="mx-auto h-9 w-9 text-slate-200" />
          <p class="mt-3 text-sm font-medium text-slate-600">恋爱广场暂时没有公开空间</p>
        </div>
        <div v-else class="overflow-x-auto">
          <table class="w-full min-w-[640px] divide-y divide-slate-200 text-left text-sm">
            <thead class="bg-slate-50 text-xs font-medium tracking-wide text-slate-500">
              <tr>
                <th class="px-6 py-3">空间名</th>
                <th class="px-4 py-3">空间 ID</th>
                <th class="px-4 py-3">当前优先级</th>
                <th class="px-6 py-3 admin-table-actions">编辑</th>
              </tr>
            </thead>
            <tbody class="divide-y divide-slate-100">
              <tr
                v-for="row in plazaRows"
                :key="row.spaceId"
                class="hover:bg-slate-50/70"
                title="双击查看空间详情"
                @dblclick="handleRowDoubleClick($event, () => openDetail(row))"
              >
                <td class="max-w-[18rem] px-6 py-4">
                  <p class="truncate font-medium text-slate-800" :title="row.spaceName || '未命名空间'">{{ row.spaceName || '未命名空间' }}</p>
                  <p class="mt-1 truncate font-mono text-[11px] text-slate-400">{{ row.spaceCode || '-' }}</p>
                </td>
                <td class="whitespace-nowrap px-4 py-4 font-mono text-xs text-slate-500">{{ row.spaceId }}</td>
                <td class="whitespace-nowrap px-4 py-4">
                  <span class="inline-flex rounded-full bg-rose-50 px-2.5 py-1 text-[11px] font-semibold text-rose-600">
                    {{ row.priority ?? 0 }}
                  </span>
                  <p class="mt-1 text-[10px] text-slate-400">公开于 {{ row.publicAt || '-' }}</p>
                </td>
                <td class="whitespace-nowrap px-6 py-4 admin-table-actions">
                  <div class="flex flex-wrap items-center gap-2">
                    <label class="sr-only" :for="`plaza-priority-${row.spaceId}`">空间 {{ row.spaceId }} 的优先级</label>
                    <input
                      :id="`plaza-priority-${row.spaceId}`"
                      type="number"
                      min="0"
                      max="999999"
                      step="1"
                      inputmode="numeric"
                      class="w-28 rounded-lg border border-slate-200 px-2.5 py-1.5 text-xs text-slate-700 outline-none transition focus:border-rose-400 focus:ring-2 focus:ring-rose-100 disabled:cursor-not-allowed disabled:bg-slate-50 disabled:text-slate-400"
                      :value="plazaDraft[row.spaceId] ?? row.priority ?? 0"
                      :disabled="!canWritePlazaOrder || savingPlazaId !== null || resettingPlaza"
                      @input="onPlazaPriorityInput(row.spaceId, $event)"
                    >
                    <button
                      v-if="canWritePlazaOrder"
                      type="button"
                      class="admin-table-action text-rose-600 hover:bg-rose-50"
                      :disabled="savingPlazaId !== null || resettingPlaza"
                      @click="savePlazaPriority(row)"
                    >
                      {{ savingPlazaId === row.spaceId ? '保存中…' : '保存' }}
                    </button>
                  </div>
                </td>
              </tr>
            </tbody>
          </table>
        </div>
        <AdminPagination v-model:current="plazaCurrent" v-model:page-size="plazaPageSize" :total="plazaTotal" :disabled="plazaLoading" />
      </section>
    </template>

    <!-- ==================== 已销毁空间留档 ==================== -->
    <template v-else>
      <section class="admin-filter-panel">
        <div class="admin-filter-bar">
          <div class="admin-filter-fields">
            <label class="admin-filter-field admin-filter-field--search">
              <Search class="admin-search-icon" aria-hidden="true" />
              <input
                v-model="archiveFilters.keyword"
                type="search"
                aria-label="搜索销毁留档"
                placeholder="搜索空间名或 spaceCode"
                class="admin-search-input"
                @keyup.enter="applyArchiveFilters"
              >
            </label>
            <el-select
              v-model="archiveFilters.restored"
              clearable
              placeholder="全部留档状态"
              class="admin-filter-field admin-filter-field--select"
              @change="applyArchiveFilters"
            >
              <el-option :value="false" label="未恢复" />
              <el-option :value="true" label="已恢复" />
            </el-select>
          </div>
          <div class="admin-filter-actions">
            <button
              type="button"
              class="admin-filter-button admin-filter-button--primary"
              @click="applyArchiveFilters"
            >
              查询
            </button>
            <button
              type="button"
              class="admin-filter-button admin-filter-button--secondary admin-filter-button--icon"
              aria-label="刷新销毁留档列表"
              title="刷新销毁留档列表"
              @click="loadArchives"
            >
              <Refresh class="h-3.5 w-3.5" :class="{ 'animate-spin': archiveLoading }" aria-hidden="true" />
            </button>
          </div>
        </div>
      </section>

      <section class="overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-sm">
        <div v-if="archiveLoading" class="flex items-center justify-center py-24 text-sm text-slate-400">加载中…</div>
        <div v-else-if="archiveError" class="px-6 py-16 text-center text-sm text-rose-600">
          {{ archiveError }}
          <button type="button" class="ml-2 font-semibold underline" @click="loadArchives">重试</button>
        </div>
        <div v-else-if="!archiveRows.length" class="px-6 py-20 text-center">
          <Connection class="mx-auto h-9 w-9 text-slate-200" />
          <p class="mt-3 text-sm font-medium text-slate-600">暂无已销毁空间留档</p>
          <p class="mt-1 text-xs text-slate-400">创建者在另一半加入前销毁空间后，留档会出现在这里。</p>
        </div>
        <div v-else class="overflow-x-auto">
          <table class="w-full min-w-[960px] divide-y divide-slate-200 text-left text-sm">
            <thead class="bg-slate-50 text-xs font-medium tracking-wide text-slate-500">
              <tr>
                <th class="px-6 py-3">空间</th>
                <th class="px-4 py-3">创建者 / 销毁人</th>
                <th class="px-4 py-3">销毁时间</th>
                <th class="px-4 py-3">留档内容</th>
                <th class="px-4 py-3">状态</th>
                <th class="px-6 py-3 admin-table-actions">操作</th>
              </tr>
            </thead>
            <tbody class="divide-y divide-slate-100">
              <tr
                v-for="row in archiveRows"
                :key="row.archiveId"
                class="align-top hover:bg-slate-50/70"
                title="双击查看销毁留档详情"
                @dblclick="handleRowDoubleClick($event, () => openArchiveDetail(row))"
              >
                <td class="max-w-[18rem] px-6 py-4">
                  <p class="truncate font-medium text-slate-800" :title="row.spaceName || '未命名空间'">{{ row.spaceName || '未命名空间' }}</p>
                  <p class="mt-1 truncate font-mono text-[11px] text-slate-400" :title="`空间 ID ${row.spaceId}`">ID {{ row.spaceId }} · {{ row.spaceCode || '-' }}</p>
                  <p class="mt-1 text-[10px] text-slate-400">第 {{ row.archiveRound || 1 }} 次留档</p>
                </td>
                <td class="px-4 py-4 text-xs">
                  <p class="text-slate-700">创建者：{{ row.creatorDisplayName || '恋人' }}<span class="ml-1 font-mono text-[10px] text-slate-400">{{ row.creatorAmourId || '-' }}</span></p>
                  <p class="mt-1 text-slate-500">销毁人：{{ row.destroyedByDisplayName || '恋人' }}<span class="ml-1 font-mono text-[10px] text-slate-400">{{ row.destroyedByAmourId || '-' }}</span></p>
                </td>
                <td class="whitespace-nowrap px-4 py-4 text-xs text-slate-600">
                  {{ row.destroyedAt || '-' }}
                  <p v-if="row.restoredAt" class="mt-1 text-[11px] text-emerald-600">恢复于 {{ row.restoredAt }}</p>
                </td>
                <td class="whitespace-nowrap px-4 py-4 text-xs text-slate-600">
                  <p class="font-semibold text-slate-700" :title="archiveContentBreakdown(row)">{{ archiveContentTotal(row) }} 项</p>
                  <p class="mt-1 text-[10px] text-slate-400" :title="`图片资源引用 ${row.fileResourceCount ?? 0} 个`">资源引用 {{ row.fileResourceCount ?? 0 }}</p>
                </td>
                <td class="whitespace-nowrap px-4 py-4">
                  <span
                    class="inline-flex rounded-full px-2.5 py-1 text-[11px] font-semibold"
                    :class="row.restoredAt ? 'bg-emerald-50 text-emerald-600' : (row.restorable ? 'bg-amber-50 text-amber-600' : 'bg-rose-50 text-rose-600')"
                    :title="row.restoreBlockReason || ''"
                  >
                    {{ row.restoredAt ? '已恢复' : (row.restorable ? '可恢复' : '存在冲突') }}
                  </span>
                  <p v-if="!row.restoredAt && row.restoreBlockReason" class="mt-1 max-w-[16rem] text-[10px] leading-4 text-rose-500">{{ row.restoreBlockReason }}</p>
                </td>
                <td class="whitespace-nowrap px-6 py-4 admin-table-actions">
                  <div class="admin-table-action-group admin-table-action-group--space">
                    <button type="button" class="admin-table-action text-slate-600 hover:bg-slate-100" @click="openArchiveDetail(row)">
                      <View class="h-3.5 w-3.5" aria-hidden="true" />详情
                    </button>
                    <button
                      v-if="!row.restoredAt && canRestoreSpace"
                      type="button"
                      class="admin-table-action text-emerald-600 hover:bg-emerald-50"
                      :disabled="!row.restorable || restoringArchiveId !== null"
                      :title="row.restorable ? '' : row.restoreBlockReason"
                      @click="restoreArchive(row)"
                    >
                      <CircleCheck class="h-3.5 w-3.5" aria-hidden="true" />{{ restoringArchiveId === row.archiveId ? '恢复中…' : '从留档恢复' }}
                    </button>
                  </div>
                </td>
              </tr>
            </tbody>
          </table>
        </div>
        <AdminPagination v-model:current="archiveCurrent" v-model:page-size="archivePageSize" :total="archiveTotal" :disabled="archiveLoading" />
      </section>

      <el-drawer v-model="archiveDetailVisible" title="销毁留档详情" size="min(820px, calc(100vw - 24px))" class="admin-drawer admin-dialog-surface" modal-class="admin-modal-overlay" append-to-body destroy-on-close>
        <div v-if="archiveDetailLoading" class="py-20 text-center text-sm text-slate-400">详情加载中…</div>
        <div v-else-if="archiveDetail" class="space-y-4">
          <section class="rounded-2xl border border-rose-100 bg-gradient-to-br from-rose-50/70 to-white p-5">
            <div class="flex flex-wrap items-start justify-between gap-3">
              <div class="min-w-0">
                <div class="flex flex-wrap items-center gap-2">
                  <h3 class="text-lg font-semibold text-slate-900">{{ archiveDetail.spaceName || '未命名空间' }}</h3>
                  <span
                    class="rounded-full px-2.5 py-1 text-[11px] font-semibold"
                    :class="archiveDetail.restoredAt
                      ? 'bg-emerald-50 text-emerald-600'
                      : (archiveDetail.restorable ? 'bg-amber-50 text-amber-600' : 'bg-rose-50 text-rose-600')"
                  >
                    {{ archiveDetail.restoredAt ? '已恢复' : (archiveDetail.restorable ? '可恢复' : '存在冲突') }}
                  </span>
                </div>
                <p class="mt-2 font-mono text-xs text-slate-400">ID {{ archiveDetail.spaceId }} · {{ archiveDetail.spaceCode }} · 第 {{ archiveDetail.archiveRound }} 次留档</p>
                <p class="mt-2 whitespace-pre-wrap break-words text-sm leading-6 text-slate-600">{{ archiveDetail.description || '暂无空间简介' }}</p>
              </div>
              <button
                v-if="!archiveDetail.restoredAt && canRestoreSpace"
                type="button"
                class="inline-flex items-center gap-1.5 rounded-xl bg-emerald-600 px-4 py-2 text-xs font-semibold text-white shadow-sm transition hover:bg-emerald-700 disabled:cursor-not-allowed disabled:opacity-60"
                :disabled="!archiveDetail.restorable || restoringArchiveId !== null"
                :title="archiveDetail.restorable ? '' : archiveDetail.restoreBlockReason"
                @click="restoreArchiveDetail"
              >
                <CircleCheck class="h-4 w-4" aria-hidden="true" />{{ restoringArchiveId === archiveDetail.archiveId ? '恢复中…' : '从留档恢复' }}
              </button>
            </div>
            <div class="mt-4 grid grid-cols-2 gap-2 sm:grid-cols-4">
              <div v-for="item in archiveDetailCounts" :key="item.label" class="rounded-xl border border-white bg-white/80 px-3 py-2 text-center">
                <p class="text-[10px] text-slate-400">{{ item.label }}</p>
                <p class="mt-1 text-lg font-semibold tabular-nums text-slate-800">{{ item.value }}</p>
              </div>
            </div>
          </section>

          <div class="grid gap-3 sm:grid-cols-2">
            <div class="detail-card"><p class="detail-label">销毁时间</p><p class="detail-value">{{ archiveDetail.destroyedAt || '-' }}</p></div>
            <div class="detail-card"><p class="detail-label">恢复时间</p><p class="detail-value">{{ archiveDetail.restoredAt || '尚未恢复' }}</p></div>
            <div class="detail-card"><p class="detail-label">创建者</p><p class="detail-value">{{ archiveDetail.creatorDisplayName || '恋人' }}（{{ archiveDetail.creatorAmourId || '-' }}）</p></div>
            <div class="detail-card"><p class="detail-label">销毁操作者</p><p class="detail-value">{{ archiveDetail.destroyedByDisplayName || '恋人' }}（{{ archiveDetail.destroyedByAmourId || '-' }}）</p></div>
            <div class="detail-card"><p class="detail-label">销毁前状态</p><p class="detail-value">{{ archiveDetail.statusBeforeText || '-' }}</p></div>
            <div class="detail-card"><p class="detail-label">当前空间状态</p><p class="detail-value">{{ archiveDetail.currentSpaceStatusText || '-' }}</p></div>
            <div class="detail-card"><p class="detail-label">图片资源引用</p><p class="detail-value">{{ archiveDetail.fileResourceCount ?? 0 }} 个</p></div>
            <div class="detail-card"><p class="detail-label">快照版本</p><p class="detail-value">v{{ archiveDetail.snapshotVersion ?? '-' }}</p></div>
          </div>

          <p
            v-if="!archiveDetail.restoredAt && !archiveDetail.restorable && archiveDetail.restoreBlockReason"
            class="rounded-xl border border-rose-200 bg-rose-50/70 px-3.5 py-2.5 text-xs leading-5 text-rose-700"
            role="status"
          >
            当前无法恢复：{{ archiveDetail.restoreBlockReason }}
          </p>

          <section class="rounded-xl border border-slate-200 p-4">
            <h4 class="text-xs font-semibold text-slate-700">留档完整性</h4>
            <dl class="mt-3 grid grid-cols-2 gap-2 text-xs sm:grid-cols-3">
              <div v-for="item in archiveIntegrityItems" :key="item.label" class="rounded-lg bg-slate-50 px-3 py-2">
                <dt class="text-[10px] text-slate-400">{{ item.label }}</dt>
                <dd class="mt-0.5 font-semibold text-slate-700">{{ item.value }}</dd>
              </div>
            </dl>
          </section>

          <section v-if="archiveDetail.conflicts?.length" class="rounded-xl border border-rose-200 bg-rose-50/60 p-4">
            <h4 class="text-xs font-semibold text-rose-700">恢复冲突（必须全部处理）</h4>
            <ul class="mt-2 space-y-1.5 text-[11px] leading-5 text-rose-700">
              <li v-for="(conflict, index) in archiveDetail.conflicts" :key="`${conflict.type}-${conflict.conflictSpaceId || ''}-${index}`">
                · {{ conflict.typeText || conflict.type }}：{{ conflict.message || '-' }}
                <span v-if="conflict.conflictSpaceId" class="font-mono text-[10px]">（ID {{ conflict.conflictSpaceId }} · {{ conflict.conflictSpaceName || '未命名空间' }}）</span>
              </li>
            </ul>
          </section>

          <section class="rounded-xl border border-slate-200 p-4">
            <h4 class="text-xs font-semibold text-slate-700">留档成员</h4>
            <div v-if="archiveDetail.members?.length" class="mt-3 space-y-2">
              <div v-for="member in archiveDetail.members" :key="`${member.memberRole}-${member.amourId}`" class="flex flex-wrap items-center gap-2 rounded-lg border border-slate-200 p-2.5 text-xs">
                <span class="min-w-0 flex-1 truncate text-slate-700">{{ member.displayName }}<span class="ml-1 font-mono text-[10px] text-slate-400">{{ member.amourId || '-' }}</span></span>
                <span class="rounded-full bg-slate-100 px-2 py-0.5 text-[10px] text-slate-500">{{ member.roleText }}</span>
                <span class="text-[10px] text-slate-400">加入 {{ member.joinedAt || '-' }}</span>
              </div>
            </div>
            <p v-else class="mt-2 text-xs text-slate-400">留档中没有成员记录</p>
          </section>

          <section class="rounded-xl border border-slate-200 p-4">
            <h4 class="text-xs font-semibold text-slate-700">生命周期</h4>
            <ul v-if="archiveDetail.timeline?.length" class="mt-3 space-y-2">
              <li v-for="(event, index) in archiveDetail.timeline" :key="index" class="flex gap-3 text-xs">
                <span class="w-32 shrink-0 text-slate-400">{{ event.time }}</span>
                <span class="min-w-0 text-slate-700">{{ event.title }}<span v-if="event.description" class="text-slate-400"> · {{ event.description }}</span></span>
              </li>
            </ul>
            <p v-else class="mt-2 text-xs text-slate-400">暂无生命周期记录</p>
          </section>

          <p class="rounded-lg bg-slate-50 px-3 py-2 text-[11px] leading-5 text-slate-500">
            恢复会把空间还原为「等待绑定」并保持私密，由创建者重新邀请另一半完成绑定；故事、照片、纪念日、留言等按留档恢复，图片资源引用保持不变。若成员已加入其他未销毁空间，系统会拒绝恢复且不覆盖现存数据。
          </p>
        </div>
      </el-drawer>
    </template>

    <el-drawer v-model="detailVisible" title="空间详情" size="min(900px, calc(100vw - 24px))" class="admin-drawer admin-dialog-surface" modal-class="admin-modal-overlay" append-to-body destroy-on-close>
      <div v-if="detailLoading" class="py-20 text-center text-sm text-slate-400">详情加载中…</div>
      <div v-else-if="detail" class="space-y-4">
        <section class="rounded-2xl border border-rose-100 bg-gradient-to-br from-rose-50/70 to-white p-5">
          <div class="flex flex-wrap items-start justify-between gap-3">
            <div class="min-w-0">
              <div class="flex flex-wrap items-center gap-2">
                <h3 class="text-lg font-semibold text-slate-900">{{ detail.spaceName || '未命名空间' }}</h3>
                <span class="rounded-full px-2.5 py-1 text-[11px] font-semibold" :class="statusClass(detail.status)">{{ detail.statusText }}</span>
                <span class="rounded-full px-2.5 py-1 text-[11px] font-semibold" :class="detail.visibility === 1 ? 'bg-emerald-50 text-emerald-600' : 'bg-slate-100 text-slate-500'">{{ detail.visibilityText }}</span>
              </div>
              <p class="mt-2 font-mono text-xs text-slate-400">ID {{ detail.spaceId }} · {{ detail.spaceCode }}</p>
              <p class="mt-2 whitespace-pre-wrap break-words text-sm leading-6 text-slate-600">{{ detail.description || '暂无空间简介' }}</p>
            </div>
            <button
              v-if="detail.restore?.restorable && canRestoreSpace"
              type="button"
              class="inline-flex items-center gap-1.5 rounded-xl bg-emerald-600 px-4 py-2 text-xs font-semibold text-white shadow-sm transition hover:bg-emerald-700 disabled:cursor-not-allowed disabled:opacity-60"
              :disabled="restoringId !== null"
              @click="restoreDetail"
            >
              <CircleCheck class="h-4 w-4" aria-hidden="true" />{{ restoringId === detail.spaceId ? '恢复中…' : '人工恢复' }}
            </button>
          </div>
          <div class="mt-4 grid grid-cols-2 gap-2 sm:grid-cols-4">
            <div v-for="item in detailCounts" :key="item.label" class="rounded-xl border border-white bg-white/80 px-3 py-2 text-center">
              <p class="text-[10px] text-slate-400">{{ item.label }}</p>
              <p class="mt-1 text-lg font-semibold tabular-nums text-slate-800">{{ item.value }}</p>
            </div>
          </div>
        </section>

        <el-tabs v-model="activeTab" class="space-detail-tabs">
          <el-tab-pane label="概览" name="overview">
            <div class="grid gap-3 sm:grid-cols-2">
              <div class="detail-card"><p class="detail-label">创建时间</p><p class="detail-value">{{ detail.createTime || '-' }}</p></div>
              <div class="detail-card"><p class="detail-label">最后更新</p><p class="detail-value">{{ detail.updateTime || '-' }}</p></div>
              <div class="detail-card"><p class="detail-label">恋爱开始</p><p class="detail-value">{{ detail.loveStartTime || '-' }}</p></div>
              <div class="detail-card"><p class="detail-label">首次公开</p><p class="detail-value">{{ detail.publicAt || '-' }}</p></div>
              <div class="detail-card"><p class="detail-label">冻结/归档</p><p class="detail-value">{{ detail.archivedAt || '-' }}</p></div>
              <div class="detail-card"><p class="detail-label">解绑时间</p><p class="detail-value">{{ detail.deletedAt || '-' }}</p></div>
            </div>
            <div class="mt-4 rounded-xl border border-slate-200 p-4">
              <div class="flex flex-wrap items-center justify-between gap-2">
                <h4 class="text-xs font-semibold text-slate-700">公开审核</h4>
                <RouterLink
                  v-if="hasSpaceReviewPermission"
                  to="/admin/space-review"
                  class="text-[11px] font-semibold text-rose-600 underline-offset-2 hover:underline"
                >
                  进入空间审核
                </RouterLink>
              </div>
              <div v-if="detail.review?.pending" class="mt-2 text-xs leading-6 text-amber-700">
                <p>待审核 {{ detail.review.pendingItemCount || 0 }} 项 · {{ detail.review.reviewTypeText }}</p>
                <p class="text-slate-500">提交时间：{{ detail.review.lastReviewAt || detail.updateTime || '-' }}</p>
              </div>
              <div v-else-if="detail.review?.lastReviewStatus" class="mt-2 text-xs leading-6 text-slate-600">
                <p>最近审核：{{ detail.review.lastReviewStatusText }} · {{ detail.review.lastReviewAt || '-' }}</p>
                <p v-if="detail.review.rejectReason" class="text-rose-600">驳回原因：{{ detail.review.rejectReason }}</p>
              </div>
              <p v-else class="mt-2 text-xs text-slate-400">暂无公开审核记录</p>
            </div>
            <div class="mt-4 rounded-xl border border-slate-200 p-4">
              <h4 class="text-xs font-semibold text-slate-700">生命周期摘要</h4>
              <ul v-if="detail.timeline?.length" class="mt-3 space-y-2">
                <li v-for="(event, index) in detail.timeline" :key="index" class="flex gap-3 text-xs">
                  <span class="w-32 shrink-0 text-slate-400">{{ event.time }}</span>
                  <span class="min-w-0 text-slate-700">{{ event.title }}<span v-if="event.description" class="text-slate-400"> · {{ event.description }}</span></span>
                </li>
              </ul>
              <p v-else class="mt-2 text-xs text-slate-400">暂无生命周期记录</p>
            </div>
          </el-tab-pane>

          <el-tab-pane :label="`成员与邀请`" name="members">
            <div class="space-y-3">
              <div v-for="member in detail.members || []" :key="`${member.memberRole}-${member.amourId}-${member.status}`" class="flex flex-wrap items-center gap-3 rounded-xl border border-slate-200 p-3">
                <span class="flex h-9 w-9 items-center justify-center overflow-hidden rounded-full bg-rose-100 text-xs font-bold text-rose-500">
                  <img v-if="member.avatar" :src="member.avatar" alt="" class="h-9 w-9 rounded-full object-cover">
                  <template v-else>{{ (member.displayName || '恋').slice(0, 1) }}</template>
                </span>
                <div class="min-w-0 flex-1">
                  <p class="text-sm font-medium text-slate-800">{{ member.displayName || '恋人' }} <span class="text-[11px] text-slate-400">{{ member.roleText }}</span></p>
                  <p class="mt-1 font-mono text-[11px] text-slate-400">{{ member.amourId || '-' }}</p>
                </div>
                <span class="rounded-full bg-slate-100 px-2.5 py-1 text-[11px] text-slate-500">{{ member.statusText }}</span>
                <p class="w-full text-[11px] text-slate-400">加入：{{ member.joinedAt || '-' }} <span v-if="member.leftAt"> · 退出：{{ member.leftAt }}</span></p>
              </div>
              <p v-if="!(detail.members || []).length" class="text-xs text-slate-400">暂无成员关系</p>
            </div>

            <div class="mt-5 rounded-xl border border-slate-200 p-4">
              <h4 class="text-xs font-semibold text-slate-700">邀请记录</h4>
              <div v-if="detail.invitations?.length" class="mt-3 overflow-x-auto">
                <table class="w-full min-w-[560px] text-left text-xs">
                  <thead class="text-slate-400">
                    <tr><th class="py-2">受邀人</th><th class="py-2">发起人</th><th class="py-2">状态</th><th class="py-2">过期时间</th><th class="py-2">令牌摘要</th></tr>
                  </thead>
                  <tbody class="divide-y divide-slate-100">
                    <tr v-for="invitation in detail.invitations" :key="invitation.invitationId">
                      <td class="py-2 text-slate-700">{{ invitation.inviteeName || '链接邀请' }}</td>
                      <td class="py-2 text-slate-600">{{ invitation.inviterName }}</td>
                      <td class="py-2"><span class="rounded-full bg-slate-100 px-2 py-0.5 text-slate-600">{{ invitation.statusText }}</span></td>
                      <td class="py-2 text-slate-500">{{ invitation.expiresAt || '-' }}</td>
                      <td class="py-2 font-mono text-slate-400">{{ invitation.tokenMasked || '-' }}</td>
                    </tr>
                  </tbody>
                </table>
              </div>
              <p v-else class="mt-2 text-xs text-slate-400">暂无邀请记录</p>
            </div>
          </el-tab-pane>

          <el-tab-pane label="内容索引" name="content">
            <div class="space-y-4">
              <section v-for="group in contentGroups" :key="group.type" class="rounded-xl border border-slate-200 p-4">
                <div class="flex flex-wrap items-center justify-between gap-2">
                  <h4 class="text-xs font-semibold text-slate-700">{{ group.label }}（{{ group.items.length }}）</h4>
                  <RouterLink
                    v-if="hasContentPermission"
                    :to="{ path: group.path, query: { spaceId: detail.spaceId } }"
                    class="text-[11px] font-semibold text-rose-600 underline-offset-2 hover:underline"
                  >
                    进入治理
                  </RouterLink>
                </div>
                <ul v-if="group.items.length" class="mt-3 divide-y divide-slate-100">
                  <li v-for="item in group.items" :key="`${item.contentType}-${item.contentId}`" class="flex flex-wrap items-center gap-2 py-2 text-xs">
                    <span class="min-w-0 flex-1 truncate text-slate-700">{{ item.title || '未命名' }}</span>
                    <span class="rounded-full px-2 py-0.5 text-[10px]" :class="visibilityClass(item.visibility)">{{ item.visibilityText }}</span>
                    <span v-if="item.deleted" class="rounded-full bg-rose-50 px-2 py-0.5 text-[10px] text-rose-500">已删除</span>
                    <span class="w-28 shrink-0 text-[10px] text-slate-400">{{ item.authorName }} · {{ item.updateTime }}</span>
                  </li>
                </ul>
                <p v-else class="mt-2 text-xs text-slate-400">暂无内容</p>
              </section>
            </div>
          </el-tab-pane>

          <el-tab-pane label="生命周期与恢复" name="lifecycle">
            <div class="grid gap-3 lg:grid-cols-2">
              <section class="rounded-xl border border-slate-200 p-4">
                <h4 class="text-xs font-semibold text-slate-700">解绑申请</h4>
                <div v-if="detail.unbind?.pending" class="mt-2 text-xs leading-6 text-slate-600">
                  <p>待同意 · 发起人 {{ detail.unbind.requesterName }}（{{ detail.unbind.requesterAmourId || '-' }}）</p>
                  <p>申请时间：{{ detail.unbind.requestedAt || '-' }}</p>
                </div>
                <div v-else-if="detail.unbind?.latestStatus" class="mt-2 text-xs leading-6 text-slate-600">
                  <p>最近一次申请：{{ detail.unbind.latestStatusText }}</p>
                  <p>处理时间：{{ detail.unbind.latestResolvedAt || '-' }}</p>
                </div>
                <p v-else class="mt-2 text-xs text-slate-400">无解绑申请记录</p>
              </section>

              <section class="rounded-xl border border-slate-200 p-4">
                <h4 class="text-xs font-semibold text-slate-700">恢复资格</h4>
                <p class="mt-2 text-xs leading-6 text-slate-600">
                  恢复条件：{{ detail.restore?.restorable ? '满足' : (detail.restore?.restoreBlockReason || '不满足') }}
                </p>
                <p class="text-xs leading-6 text-slate-600">
                  双方恢复确认：{{ detail.restore?.confirmedCount ?? 0 }} / {{ detail.restore?.requiredCount ?? 0 }}
                </p>
                <ul v-if="detail.restore?.confirmations?.length" class="mt-2 space-y-1 text-[11px] text-slate-500">
                  <li v-for="confirm in detail.restore.confirmations" :key="confirm.amourId + confirm.confirmedAt">
                    {{ confirm.displayName }}（{{ confirm.amourId || '-' }}）· {{ confirm.confirmedAt }}
                  </li>
                </ul>
                <div v-if="detail.restore?.conflictSpaces?.length" class="mt-3 rounded-lg border border-amber-100 bg-amber-50/70 px-3 py-2">
                  <p class="text-[11px] font-semibold text-amber-700">
                    检测到 {{ detail.restore.conflictSpaces.length }} 个冲突空间
                  </p>
                  <ul class="mt-1 space-y-1 text-[11px] leading-5 text-amber-700">
                    <li v-for="conflict in detail.restore.conflictSpaces" :key="conflict.spaceId">
                      ID {{ conflict.spaceId }} · {{ conflict.spaceName || '未命名空间' }} · {{ conflict.statusText }} · 有效成员 {{ conflict.activeMemberCount }}
                      <span :class="conflict.autoClosable ? 'font-semibold text-emerald-700' : 'font-semibold text-rose-600'">
                        {{ conflict.autoClosable ? '恢复时自动安全关闭' : (conflict.blockReason || '需先处理后再恢复') }}
                      </span>
                    </li>
                  </ul>
                </div>
                <p class="mt-3 rounded-lg bg-slate-50 px-3 py-2 text-[11px] leading-5 text-slate-500">
                  冻结/归档空间必须由双方成员在用户端确认恢复；后台人工恢复仅处理 status=5 且成员关系完整的历史空间，恢复后保持私密。解绑后新建的未绑定单人空间会被安全关闭，内容保留；若冲突空间已有其他有效成员，则拒绝恢复。
                </p>
              </section>
            </div>
          </el-tab-pane>
        </el-tabs>
      </div>
    </el-drawer>
  </div>
</template>

<script setup>
import { computed, onMounted, reactive, ref, watch } from 'vue'
import { CircleCheck, Connection, Refresh, Search, View } from '@element-plus/icons-vue'
import { ElMessage, ElMessageBox } from 'element-plus'
import {
  fetchAdminPlazaOrderPage,
  fetchAdminPlazaSwitch,
  fetchAdminSpaceArchiveDetail,
  fetchAdminSpaceArchivePage,
  fetchAdminSpaceDetail,
  fetchAdminSpacePage,
  resetAdminPlazaOrder,
  restoreAdminSpace,
  restoreAdminSpaceFromArchive,
  updateAdminPlazaOrder,
  updateAdminPlazaSwitch,
} from '@/api/admin/space'
import AdminPagination from '@/components/admin/AdminPagination.vue'
import {
  ADMIN_RESTORE_MESSAGE_BOX_CLASS,
  buildArchiveRestorePromptMessage,
  buildArchiveRestoreSuccessMessage,
  buildRestorePromptMessage,
  buildRestoreSuccessMessage,
  createAdminRestoreFailureError,
} from '@/utils/adminRestore'
import { ADMIN_PERMISSIONS, hasAdminPermission } from '@/utils/adminAuth'
import { handleRowDoubleClick } from '@/utils/adminRowDoubleClick'

/** 当前视图：spaces-正式空间列表；archives-已销毁空间留档。 */
const view = ref('spaces')
const filters = reactive({ keyword: '', status: null, visibility: null })
const current = ref(1)
const pageSize = ref(10)
const total = ref(0)
const rows = ref([])
const loading = ref(false)
const error = ref('')
const restoringId = ref(null)
const detailVisible = ref(false)
const detailLoading = ref(false)
const detail = ref(null)
const activeTab = ref('overview')

const canRestoreSpace = computed(() => hasAdminPermission(ADMIN_PERMISSIONS.SPACE_RESTORE))

/* -------------------- 广场排序 -------------------- */

const plazaCurrent = ref(1)
const plazaPageSize = ref(10)
const plazaTotal = ref(0)
const plazaRows = ref([])
const plazaLoading = ref(false)
const plazaError = ref('')
/** 行内编辑中的优先级；保存失败时保留，保存成功并刷新后丢弃。 */
const plazaDraft = reactive({})
const savingPlazaId = ref(null)
const resettingPlaza = ref(false)
const canWritePlazaOrder = computed(() => hasAdminPermission(ADMIN_PERMISSIONS.SPACE_PLAZA_ORDER))

/* -------------------- 恋爱广场开关 -------------------- */

/** 当前已确认的开关状态；默认按开启展示，加载成功后以服务端为准。 */
const plazaSwitchEnabled = ref(true)
const plazaSwitchLoading = ref(false)
const plazaSwitchSaving = ref(false)
const plazaSwitchError = ref('')
const canWritePlazaSwitch = computed(() => hasAdminPermission(ADMIN_PERMISSIONS.SPACE_PLAZA_SWITCH))

/* -------------------- 已销毁空间留档 -------------------- */

const archiveFilters = reactive({ keyword: '', restored: null })
const archiveCurrent = ref(1)
const archivePageSize = ref(10)
const archiveTotal = ref(0)
const archiveRows = ref([])
const archiveLoading = ref(false)
const archiveError = ref('')
const restoringArchiveId = ref(null)
const archiveDetailVisible = ref(false)
const archiveDetailLoading = ref(false)
const archiveDetail = ref(null)
const archiveDetailCounts = computed(() => {
  if (!archiveDetail.value) return []
  return [
    { label: '故事', value: archiveDetail.value.storyCount ?? 0 },
    { label: '照片', value: archiveDetail.value.photoCount ?? 0 },
    { label: '留言', value: archiveDetail.value.messageCount ?? 0 },
    { label: '纪念日', value: archiveDetail.value.anniversaryCount ?? 0 },
  ]
})
const archiveIntegrityItems = computed(() => {
  if (!archiveDetail.value) return []
  return [
    { label: '成员', value: archiveDetail.value.memberCount ?? 0 },
    { label: '故事章节', value: archiveDetail.value.storyChapterCount ?? 0 },
    { label: '故事图片', value: archiveDetail.value.storyImageCount ?? 0 },
    { label: '相册分类', value: archiveDetail.value.photoCategoryCount ?? 0 },
    { label: '留言回复', value: archiveDetail.value.messageReplyCount ?? 0 },
    { label: '空间配置', value: archiveDetail.value.configCount ?? 0 },
    { label: '审核提交', value: archiveDetail.value.reviewSubmissionCount ?? 0 },
    { label: '已发布版本', value: archiveDetail.value.publishedItemCount ?? 0 },
  ]
})

function archiveContentTotal(row) {
  return (row.archiveStoryCount ?? 0) + (row.archivePhotoCount ?? 0)
    + (row.archiveMessageCount ?? 0) + (row.archiveAnniversaryCount ?? 0)
}

function archiveContentBreakdown(row) {
  return `故事 ${row.archiveStoryCount ?? 0} · 照片 ${row.archivePhotoCount ?? 0}`
    + ` · 留言 ${row.archiveMessageCount ?? 0} · 纪念日 ${row.archiveAnniversaryCount ?? 0}`
}

function switchView(next) {
  if (view.value === next) return
  view.value = next
  if (next === 'plaza') {
    loadPlazaSwitch()
    loadPlazaOrder()
  }
  if (next === 'archives') loadArchives()
}
const hasContentPermission = computed(() => hasAdminPermission(ADMIN_PERMISSIONS.CONTENT_QUERY))
const hasSpaceReviewPermission = computed(() => hasAdminPermission(ADMIN_PERMISSIONS.SPACE_REVIEW_QUERY))
const detailCounts = computed(() => {
  if (!detail.value) return []
  return [
    { label: '故事', value: detail.value.storyCount ?? 0 },
    { label: '照片', value: detail.value.photoCount ?? 0 },
    { label: '留言', value: detail.value.messageCount ?? 0 },
    { label: '纪念日', value: detail.value.anniversaryCount ?? 0 },
  ]
})
const contentGroups = computed(() => {
  if (!detail.value) return []
  return [
    { type: 'story', label: '故事', path: '/admin/story', items: detail.value.stories || [] },
    { type: 'photo', label: '照片', path: '/admin/photo', items: detail.value.photos || [] },
    { type: 'message', label: '留言', path: '/admin/message', items: detail.value.messages || [] },
    { type: 'anniversary', label: '纪念日', path: '/admin/anniversary', items: detail.value.anniversaries || [] },
  ]
})

function statusClass(value) {
  const map = {
    0: 'bg-amber-50 text-amber-600',
    1: 'bg-emerald-50 text-emerald-600',
    2: 'bg-sky-50 text-sky-600',
    3: 'bg-slate-100 text-slate-500',
    4: 'bg-orange-50 text-orange-600',
    5: 'bg-rose-50 text-rose-600',
    // status=6 已销毁：用户侧不可见，仅管理员可从留档恢复。
    6: 'bg-stone-200 text-stone-700',
  }
  return map[value] || 'bg-slate-100 text-slate-500'
}

function contentBreakdown(row) {
  return `故事 ${row.storyCount ?? 0} · 照片 ${row.photoCount ?? 0} · 留言 ${row.messageCount ?? 0} · 纪念日 ${row.anniversaryCount ?? 0}`
}

function visibilityClass(value) {
  if (value === 1) return 'bg-emerald-50 text-emerald-600'
  if (value === 2) return 'bg-rose-50 text-rose-600'
  return 'bg-slate-100 text-slate-500'
}

let loadSequence = 0
let detailSequence = 0
async function load() {
  const requestId = ++loadSequence
  loading.value = true
  error.value = ''
  try {
    const { data } = await fetchAdminSpacePage({
      current: current.value,
      size: pageSize.value,
      keyword: filters.keyword.trim() || undefined,
      status: typeof filters.status === 'number' ? filters.status : undefined,
      visibility: typeof filters.visibility === 'number' ? filters.visibility : undefined,
    })
    if (requestId !== loadSequence) return
    if (!data?.success) throw new Error(data?.message || '空间列表加载失败')
    rows.value = Array.isArray(data.data?.records) ? data.data.records : []
    total.value = Number(data.data?.total) || 0
  } catch (e) {
    if (requestId !== loadSequence) return
    rows.value = []
    total.value = 0
    error.value = e.response?.data?.message || e.message || '空间列表加载失败'
  } finally {
    if (requestId === loadSequence) loading.value = false
  }
}

function applyFilters() {
  if (current.value === 1) load()
  else current.value = 1
}

/* -------------------- 恋爱广场开关：加载 / 切换确认 -------------------- */

let plazaSwitchLoadSequence = 0

async function loadPlazaSwitch() {
  const requestId = ++plazaSwitchLoadSequence
  plazaSwitchLoading.value = true
  plazaSwitchError.value = ''
  try {
    const { data } = await fetchAdminPlazaSwitch()
    if (requestId !== plazaSwitchLoadSequence) return
    if (!data?.success) throw new Error(data?.message || '恋爱广场开关加载失败')
    plazaSwitchEnabled.value = data.data?.enabled !== false
  } catch (e) {
    if (requestId !== plazaSwitchLoadSequence) return
    plazaSwitchError.value = e.response?.data?.message || e.message || '恋爱广场开关加载失败'
  } finally {
    if (requestId === plazaSwitchLoadSequence) plazaSwitchLoading.value = false
  }
}

async function onPlazaSwitchChange(nextValue) {
  const target = nextValue === true
  const previous = !target
  if (!canWritePlazaSwitch.value) {
    plazaSwitchEnabled.value = previous
    ElMessage.warning('当前账号没有调整恋爱广场开关的权限')
    return
  }
  if (plazaSwitchSaving.value) {
    plazaSwitchEnabled.value = previous
    return
  }
  const actionText = target ? '开启' : '关闭'
  try {
    await ElMessageBox.confirm(
      target
        ? '确定要开启恋爱广场吗？开启后 Web 端与小程序端将恢复恋爱广场入口与公开访问，已公开内容重新展示。'
        : '确定要关闭恋爱广场吗？关闭后 Web 端进入将跳转登录页、小程序端进入将落在「我的」，两端入口同时隐藏，公开接口会拒绝访问，已公开内容暂停展示。',
      `确认${actionText}恋爱广场`,
      {
        confirmButtonText: `确认${actionText}`,
        cancelButtonText: '取消',
        type: 'warning',
        modalClass: 'admin-modal-overlay',
      },
    )
  } catch {
    // 取消确认时回退开关显示，不发保存请求。
    plazaSwitchEnabled.value = previous
    return
  }
  plazaSwitchSaving.value = true
  try {
    const { data } = await updateAdminPlazaSwitch(target)
    if (!data?.success) throw new Error(data?.message || '恋爱广场开关保存失败')
    ElMessage.success(target ? '恋爱广场已开启' : '恋爱广场已关闭')
    plazaSwitchError.value = ''
    // 保存成功后重新读取本区块状态，以服务端结果为准。
    await loadPlazaSwitch()
  } catch (e) {
    // 保存失败回退到切换前状态，避免界面与服务端不一致。
    plazaSwitchEnabled.value = previous
    ElMessage.error(e.response?.data?.message || e.message || '恋爱广场开关保存失败')
  } finally {
    plazaSwitchSaving.value = false
  }
}

/* -------------------- 广场排序：加载 / 保存 / 恢复默认 -------------------- */

let plazaLoadSequence = 0

async function loadPlazaOrder() {
  const requestId = ++plazaLoadSequence
  plazaLoading.value = true
  plazaError.value = ''
  try {
    const { data } = await fetchAdminPlazaOrderPage({
      current: plazaCurrent.value,
      size: plazaPageSize.value,
    })
    if (requestId !== plazaLoadSequence) return
    if (!data?.success) throw new Error(data?.message || '广场排序加载失败')
    plazaRows.value = Array.isArray(data.data?.records) ? data.data.records : []
    plazaTotal.value = Number(data.data?.total) || 0
    // 刷新后以服务端顺序和优先级为准，清掉旧的未保存输入。
    Object.keys(plazaDraft).forEach((key) => { delete plazaDraft[key] })
    plazaRows.value.forEach((row) => {
      plazaDraft[row.spaceId] = row.priority ?? 0
    })
  } catch (e) {
    if (requestId !== plazaLoadSequence) return
    plazaRows.value = []
    plazaTotal.value = 0
    plazaError.value = e.response?.data?.message || e.message || '广场排序加载失败'
  } finally {
    if (requestId === plazaLoadSequence) plazaLoading.value = false
  }
}

function onPlazaPriorityInput(spaceId, event) {
  plazaDraft[spaceId] = event.target.value
}

/** 校验 0-999999 的整数，与服务端范围保持一致；空输入不按 0 处理。 */
function normalizePlazaPriority(value) {
  if (String(value ?? '').trim() === '') return null
  const priority = Number(value)
  if (!Number.isInteger(priority) || priority < 0 || priority > 999999) return null
  return priority
}

async function savePlazaPriority(row) {
  if (!canWritePlazaOrder.value) {
    ElMessage.warning('当前账号没有调整广场排序的权限')
    return
  }
  if (savingPlazaId.value !== null || resettingPlaza.value) return
  const priority = normalizePlazaPriority(plazaDraft[row.spaceId] ?? row.priority ?? 0)
  if (priority === null) {
    ElMessage.warning('优先级必须是 0-999999 的整数')
    return
  }
  savingPlazaId.value = row.spaceId
  try {
    const { data } = await updateAdminPlazaOrder([{ spaceId: row.spaceId, priority }])
    if (!data?.success) throw new Error(data?.message || '广场排序保存失败')
    ElMessage.success('广场排序已保存')
    // 保存成功后丢弃该行草稿，再用服务端顺序刷新列表。
    delete plazaDraft[row.spaceId]
    await loadPlazaOrder()
  } catch (e) {
    // 失败时保留输入，方便管理员确认目标后重试；不自动刷新，避免冲掉未保存的值。
    ElMessage.error(e.response?.data?.message || e.message || '广场排序保存失败')
  } finally {
    savingPlazaId.value = null
  }
}

async function resetPlazaOrder() {
  if (!canWritePlazaOrder.value) {
    ElMessage.warning('当前账号没有调整广场排序的权限')
    return
  }
  if (resettingPlaza.value || savingPlazaId.value !== null) return
  try {
    await ElMessageBox.confirm(
      '恢复默认后，所有公开空间的优先级都会变为 0，恋爱广场按首次公开时间排序。确定继续吗？',
      '恢复默认排序',
      {
        confirmButtonText: '恢复默认值',
        cancelButtonText: '取消',
        type: 'warning',
        modalClass: 'admin-modal-overlay',
      },
    )
  } catch {
    return
  }
  resettingPlaza.value = true
  try {
    const { data } = await resetAdminPlazaOrder()
    if (!data?.success) throw new Error(data?.message || '恢复默认排序失败')
    ElMessage.success('已恢复默认排序')
    Object.keys(plazaDraft).forEach((key) => { delete plazaDraft[key] })
    await loadPlazaOrder()
  } catch (e) {
    ElMessage.error(e.response?.data?.message || e.message || '恢复默认排序失败')
  } finally {
    resettingPlaza.value = false
  }
}

async function openDetail(row) {
  const requestId = ++detailSequence
  detailVisible.value = true
  detailLoading.value = true
  detail.value = null
  activeTab.value = 'overview'
  try {
    const { data } = await fetchAdminSpaceDetail(row.spaceId)
    if (requestId !== detailSequence) return
    if (!data?.success) throw new Error(data?.message || '空间详情加载失败')
    detail.value = data.data
  } catch (e) {
    if (requestId !== detailSequence) return
    ElMessage.error(e.response?.data?.message || e.message || '空间详情加载失败')
    detailVisible.value = false
  } finally {
    if (requestId === detailSequence) detailLoading.value = false
  }
}

async function promptReason(row) {
  try {
    const result = await ElMessageBox.prompt(buildRestorePromptMessage(row), '人工恢复情侣空间', {
      confirmButtonText: '确认恢复',
      cancelButtonText: '取消',
      customClass: ADMIN_RESTORE_MESSAGE_BOX_CLASS,
      modalClass: 'admin-modal-overlay',
      inputType: 'textarea',
      inputPlaceholder: '请填写恢复原因（必填）',
      inputValidator: value => (String(value || '').trim().length > 0 ? true : '请填写恢复原因'),
    })
    return String(result.value || '').trim()
  } catch {
    return ''
  }
}

async function restore(row) {
  if (restoringId.value !== null) return
  // 查询权限不能用于恢复：后端会独立校验 admin:space:restore，前端同样在提交前拦截一次。
  if (!canRestoreSpace.value) {
    ElMessage.warning('当前账号没有人工恢复空间的权限')
    return
  }
  if (row.status !== 5) {
    ElMessage.warning('只有双方已解绑的空间才能人工恢复')
    return
  }
  if (!row.restorable) {
    ElMessage.warning(row.restoreBlockReason || '当前空间不满足人工恢复条件')
    return
  }
  const reason = await promptReason(row)
  if (!reason) return
  restoringId.value = row.spaceId
  try {
    const { data } = await restoreAdminSpace(row.spaceId, reason)
    // 业务失败也要保留 errorCode：后续刷新分支依赖它判断是否属于冲突/状态已变化。
    if (!data?.success) throw createAdminRestoreFailureError(data, '人工恢复失败')
    ElMessage.success(buildRestoreSuccessMessage(data.data))
    // 恢复成功后详情可能已过期（成员、状态、邀请都被改写），必须重新拉取。
    if (detail.value?.spaceId === row.spaceId) {
      await openDetail({ spaceId: row.spaceId })
    }
    await load()
  } catch (e) {
    ElMessage.error(e.response?.data?.message || e.message || '人工恢复失败')
    // 业务失败（冲突/状态已变化）时同步刷新，避免页面继续展示过期的恢复资格。
    if (e.response?.data?.errorCode) {
      if (detail.value?.spaceId === row.spaceId) {
        await openDetail({ spaceId: row.spaceId })
      }
      await load()
    }
  } finally {
    restoringId.value = null
  }
}

async function restoreDetail() {
  if (!detail.value) return
  const conflicts = Array.isArray(detail.value.restore?.conflictSpaces) ? detail.value.restore.conflictSpaces : []
  await restore({
    spaceId: detail.value.spaceId,
    spaceName: detail.value.spaceName,
    spaceCode: detail.value.spaceCode,
    status: detail.value.status,
    restorable: detail.value.restore?.restorable,
    restoreBlockReason: detail.value.restore?.restoreBlockReason,
    conflictSpaceCount: conflicts.length,
    autoClosableConflictSpaceCount: conflicts.filter(conflict => conflict.autoClosable === true).length,
  })
}

/* -------------------- 已销毁空间留档：加载 / 详情 / 恢复 -------------------- */

let archiveLoadSequence = 0
let archiveDetailSequence = 0

async function loadArchives() {
  const requestId = ++archiveLoadSequence
  archiveLoading.value = true
  archiveError.value = ''
  try {
    const { data } = await fetchAdminSpaceArchivePage({
      current: archiveCurrent.value,
      size: archivePageSize.value,
      keyword: archiveFilters.keyword.trim() || undefined,
      restored: typeof archiveFilters.restored === 'boolean' ? archiveFilters.restored : undefined,
    })
    if (requestId !== archiveLoadSequence) return
    if (!data?.success) throw new Error(data?.message || '销毁留档列表加载失败')
    archiveRows.value = Array.isArray(data.data?.records) ? data.data.records : []
    archiveTotal.value = Number(data.data?.total) || 0
  } catch (e) {
    if (requestId !== archiveLoadSequence) return
    archiveRows.value = []
    archiveTotal.value = 0
    archiveError.value = e.response?.data?.message || e.message || '销毁留档列表加载失败'
  } finally {
    if (requestId === archiveLoadSequence) archiveLoading.value = false
  }
}

function applyArchiveFilters() {
  if (archiveCurrent.value === 1) loadArchives()
  else archiveCurrent.value = 1
}

async function openArchiveDetail(row) {
  const requestId = ++archiveDetailSequence
  archiveDetailVisible.value = true
  archiveDetailLoading.value = true
  archiveDetail.value = null
  try {
    const { data } = await fetchAdminSpaceArchiveDetail(row.archiveId)
    if (requestId !== archiveDetailSequence) return
    if (!data?.success) throw new Error(data?.message || '销毁留档详情加载失败')
    archiveDetail.value = data.data
  } catch (e) {
    if (requestId !== archiveDetailSequence) return
    ElMessage.error(e.response?.data?.message || e.message || '销毁留档详情加载失败')
    archiveDetailVisible.value = false
  } finally {
    if (requestId === archiveDetailSequence) archiveDetailLoading.value = false
  }
}

/** 从留档恢复前必须填写审计原因。 */
async function promptArchiveReason(row) {
  try {
    const result = await ElMessageBox.prompt(buildArchiveRestorePromptMessage(row),
      '从销毁留档恢复情侣空间', {
        confirmButtonText: '确认恢复',
        cancelButtonText: '取消',
        customClass: ADMIN_RESTORE_MESSAGE_BOX_CLASS,
        modalClass: 'admin-modal-overlay',
        inputType: 'textarea',
        inputPlaceholder: '请填写恢复原因（必填）',
        inputValidator: value => (String(value || '').trim().length > 0 ? true : '请填写恢复原因'),
      })
    return String(result.value || '').trim()
  } catch {
    return ''
  }
}

async function restoreArchive(row) {
  if (restoringArchiveId.value !== null) return
  if (!hasAdminPermission(ADMIN_PERMISSIONS.SPACE_RESTORE)) {
    ElMessage.warning('当前账号没有从留档恢复空间的权限')
    return
  }
  if (row.restoredAt) {
    ElMessage.info('该留档已恢复，无需重复操作')
    return
  }
  if (!row.restorable) {
    ElMessage.warning(row.restoreBlockReason || '当前留档不满足恢复条件')
    return
  }
  const conflicts = Array.isArray(row.conflicts) ? row.conflicts : []
  const reason = await promptArchiveReason({
    spaceId: row.spaceId,
    spaceName: row.spaceName,
    spaceCode: row.spaceCode,
    archiveRound: row.archiveRound,
    archiveStoryCount: row.archiveStoryCount,
    archivePhotoCount: row.archivePhotoCount,
    archiveMessageCount: row.archiveMessageCount,
    archiveAnniversaryCount: row.archiveAnniversaryCount,
    destroyedAt: row.destroyedAt,
    creatorDisplayName: row.creatorDisplayName,
    conflictCount: conflicts.length,
  })
  if (!reason) return
  restoringArchiveId.value = row.archiveId
  try {
    const { data } = await restoreAdminSpaceFromArchive(row.archiveId, reason)
    // 业务失败（20097~20101）必须保留 errorCode，才能触发下面的详情/列表刷新。
    if (!data?.success) throw createAdminRestoreFailureError(data, '从留档恢复失败')
    ElMessage.success(buildArchiveRestoreSuccessMessage({
      spaceName: row.spaceName,
      spaceCode: row.spaceCode,
      spaceId: row.spaceId,
      ...data.data,
    }))
    // 恢复成功后详情已过期（成员、状态、空间列表都被改写），必须重新拉取。
    if (archiveDetail.value?.archiveId === row.archiveId) {
      await openArchiveDetail({ archiveId: row.archiveId })
    }
    await loadArchives()
  } catch (e) {
    ElMessage.error(e.response?.data?.message || e.message || '从留档恢复失败')
    // 业务失败（冲突 / 已恢复 / 状态已变化）时同步刷新，避免继续展示过期的恢复资格。
    if (e.response?.data?.errorCode) {
      if (archiveDetail.value?.archiveId === row.archiveId) {
        await openArchiveDetail({ archiveId: row.archiveId })
      }
      await loadArchives()
    }
  } finally {
    restoringArchiveId.value = null
  }
}

async function restoreArchiveDetail() {
  if (!archiveDetail.value) return
  const detail = archiveDetail.value
  await restoreArchive({
    archiveId: detail.archiveId,
    spaceId: detail.spaceId,
    spaceName: detail.spaceName,
    spaceCode: detail.spaceCode,
    archiveRound: detail.archiveRound,
    archiveStoryCount: detail.storyCount,
    archivePhotoCount: detail.photoCount,
    archiveMessageCount: detail.messageCount,
    archiveAnniversaryCount: detail.anniversaryCount,
    destroyedAt: detail.destroyedAt,
    creatorDisplayName: detail.creatorDisplayName,
    restoredAt: detail.restoredAt,
    restorable: detail.restorable,
    restoreBlockReason: detail.restoreBlockReason,
    conflicts: detail.conflicts,
  })
}

watch([current, pageSize], load)
watch([archiveCurrent, archivePageSize], loadArchives)
watch([plazaCurrent, plazaPageSize], loadPlazaOrder)
onMounted(load)
</script>

<style scoped>
.detail-card { border: 1px solid #e2e8f0; border-radius: 12px; padding: 12px; }
.detail-label { font-size: 11px; color: #94a3b8; }
.detail-value { margin-top: 4px; font-size: 13px; color: #334155; }
.space-detail-tabs :deep(.el-tabs__header) { margin-bottom: 16px; }
</style>
