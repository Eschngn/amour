<template>
  <!--
    详情页顶部返回栏：始终可见（sticky 在顶栏下方），滚动到正文底部也能直接返回。
    - 宽度与正文容器一致，不遮挡内容：外层不再占据额外高度，正文按原布局下移；
    - 背景带模糊与描边，滚动时压在正文之上仍然可读；
    - solid 用于栏内还承载标题/筛选内容、正文直接从栏下滚过的页面：
      实心底色避免正文从渐变里透出；
    - 实测自身高度写入 --detail-return-bar-height，正文里依赖栏高的吸顶元素据此对齐；
    - 顶部偏移读取 --site-header-height，移动端二级导航变高也不会被遮挡；
    - 底部额外留 safe-area，避免 iPhone 横屏时按钮贴到屏幕边缘；
    - title 插槽把页面标题放在返回按钮右侧，仅在需要时由页面控制显示；
    - panel 插槽用于「吸顶补充内容」（例如滚出视口后的分类筛选）：
      窄屏时绝对定位在栏下方、不改变栏高，桌面端收进同一行，
      出现/消失都不会推挤正文，避免滚动时跳动。
  -->
  <div
    ref="barRef"
    class="story-return-bar pointer-events-none sticky z-30"
    :class="{ 'is-solid': solid }"
    :style="barStyle"
  >
    <div class="relative mx-auto w-full max-w-5xl px-4 sm:px-6 lg:px-8 sm:flex sm:items-center sm:gap-3">
      <div class="flex shrink-0 items-center gap-2 py-2.5 sm:gap-3">
        <component
          :is="asLink ? RouterLink : 'button'"
          v-bind="controlProps"
          :aria-label="ariaLabel || label"
          class="story-return-button pointer-events-auto group inline-flex min-h-[2.25rem] shrink-0 items-center gap-1.5 whitespace-nowrap rounded-full border border-rose-200 bg-white/90 px-3.5 py-2 text-xs font-semibold text-rose-600 shadow-sm shadow-rose-100/60 backdrop-blur-md transition hover:border-rose-300 hover:bg-rose-50 hover:text-rose-700 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-rose-400 focus-visible:ring-offset-2"
          @click="onActivate"
        >
          <svg class="h-3.5 w-3.5 shrink-0 transition group-hover:-translate-x-0.5" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true">
            <path d="M19 12H5m6 6-6-6 6-6" stroke-linecap="round" stroke-linejoin="round" />
          </svg>
          {{ label }}
        </component>

        <!-- 吸顶状态下的页面标题：分类仍可见时由页面控制不渲染。 -->
        <slot name="title" />
      </div>

      <slot name="panel" />
    </div>
  </div>
</template>

<script setup>
import { computed, onBeforeUnmount, onMounted, ref } from 'vue'
import { RouterLink } from 'vue-router'

/**
 * 详情页返回栏。
 *
 * 优先用 RouterLink 保留真实链接语义（可右键新标签打开、读屏可识别为链接）；
 * 需要在返回前做来源判断时传 `link: false`，此时渲染为 button 并触发 activate。
 */
const props = defineProps({
  /** 返回按钮文字，例如“返回故事列表”。 */
  label: { type: String, default: '返回' },
  /** RouterLink 目标；仅在 link=true 时生效。 */
  to: { type: [String, Object], default: null },
  /** 覆盖读屏名称；默认与可见文案一致，避免名称与视觉文案不一致。 */
  ariaLabel: { type: String, default: '' },
  /** 是否渲染为链接。关闭时渲染 button，由 activate 决定跳转。 */
  link: { type: Boolean, default: true },
  /** 吸顶时与顶栏的额外间距（px）。 */
  offset: { type: Number, default: 0 },
  /**
   * 实心背景：栏内还承载标题/筛选等正文入口时开启，
   * 避免正文从返回栏的渐变里透出、与栏内内容互相干扰。
   */
  solid: { type: Boolean, default: false },
})

const emit = defineEmits(['activate'])

const asLink = computed(() => props.link && props.to != null)

const controlProps = computed(() => (asLink.value ? { to: props.to } : { type: 'button' }))

const barStyle = computed(() => ({
  top: `calc(var(--site-header-height, 64px) + ${props.offset}px)`,
  paddingBottom: 'env(safe-area-inset-bottom, 0px)',
}))

const barRef = ref(null)
let barResizeObserver = null

/**
 * 把栏元素暴露给页面：页面要把列表首项定位到吸顶组合下方时，
 * 用它量出栏与栏下分类面板的真实位置。
 */
defineExpose({ barEl: barRef })

/**
 * 把返回栏真实高度写进 CSS 变量：
 * 移动端带 safe-area 时高度会变，正文里的吸顶元素据此对齐，
 * 写死 3.5rem 会在这些场景下露出缝隙或重叠。
 */
function measureBarHeight() {
  const element = barRef.value
  if (!element || typeof document === 'undefined') return
  const height = element.getBoundingClientRect().height
  if (height > 0) {
    // 保留小数：吸顶栏高度可能是 56.5px 这类值，取整会让对齐差一个像素。
    document.documentElement.style.setProperty('--detail-return-bar-height', `${height}px`)
  }
}

onMounted(() => {
  measureBarHeight()
  if (typeof ResizeObserver === 'undefined' || !barRef.value) return
  barResizeObserver = new ResizeObserver(measureBarHeight)
  barResizeObserver.observe(barRef.value)
})

onBeforeUnmount(() => {
  barResizeObserver?.disconnect()
  barResizeObserver = null
})

function onActivate(event) {
  if (asLink.value) return
  emit('activate', event)
}
</script>

<style scoped>
/*
 * 吸顶背景：从页面底色过渡到透明，让按钮区域的文字不被正文切断。
 * 不用纯色块，避免滚动时出现明显的“贴片”感。
 */
.story-return-bar {
  background: linear-gradient(
    to bottom,
    rgba(252, 250, 247, 0.96) 0%,
    rgba(252, 250, 247, 0.9) 68%,
    rgba(252, 250, 247, 0) 100%
  );
  backdrop-filter: blur(6px);
  -webkit-backdrop-filter: blur(6px);
}

/*
 * 实心模式：栏内承载标题/筛选、正文从栏下滚过时使用。
 * 底部用 inset 阴影画一条分隔线，不占布局高度。
 */
.story-return-bar.is-solid {
  background: rgba(252, 250, 247, 0.97);
  box-shadow: inset 0 -1px 0 rgba(254, 205, 211, 0.75);
}

.story-return-button {
  /* 触控目标不小于 36px 高，移动端更容易点中。 */
  min-width: 0;
}

@media (prefers-reduced-motion: reduce) {
  .story-return-button {
    transition: none;
  }
}
</style>
