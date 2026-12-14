<script setup>
/**
 * 恋爱广场详情页轻量分页控件：上一页 / 下一页 + 当前页指示。
 * 只在一页装不下时渲染，保持与前端页面一致的 Tailwind 风格；不引入 el-pagination。
 */
import { computed } from 'vue'

const props = defineProps({
  page: { type: Number, required: true },
  pageCount: { type: Number, required: true },
  total: { type: Number, default: 0 },
  label: { type: String, default: '' },
})

const emit = defineEmits(['prev', 'next'])

const visible = computed(() => props.pageCount > 1)
const canPrev = computed(() => props.page > 1)
const canNext = computed(() => props.page < props.pageCount)
</script>

<template>
  <nav
    v-if="visible"
    class="plaza-list-pagination mt-5 flex flex-wrap items-center justify-center gap-3 text-sm text-slate-500"
    :aria-label="label ? `${label}分页` : '列表分页'"
  >
    <button
      type="button"
      class="inline-flex items-center gap-1 rounded-full border border-rose-200 bg-white px-4 py-2 text-sm font-medium text-rose-600 transition hover:border-rose-300 hover:bg-rose-50 disabled:cursor-not-allowed disabled:opacity-40 disabled:hover:border-rose-200 disabled:hover:bg-white"
      :disabled="!canPrev"
      :aria-label="`${label || '列表'}上一页`"
      @click="emit('prev')"
    >
      <span aria-hidden="true">‹</span>
      上一页
    </button>
    <span class="tabular-nums" aria-live="polite">
      {{ page }} / {{ pageCount }} 页
      <span v-if="total" class="ml-1 text-slate-400">· 共 {{ total }}</span>
    </span>
    <button
      type="button"
      class="inline-flex items-center gap-1 rounded-full border border-rose-200 bg-white px-4 py-2 text-sm font-medium text-rose-600 transition hover:border-rose-300 hover:bg-rose-50 disabled:cursor-not-allowed disabled:opacity-40 disabled:hover:border-rose-200 disabled:hover:bg-white"
      :disabled="!canNext"
      :aria-label="`${label || '列表'}下一页`"
      @click="emit('next')"
    >
      下一页
      <span aria-hidden="true">›</span>
    </button>
  </nav>
</template>
