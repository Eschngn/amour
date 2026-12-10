<template>
  <div>
    <div class="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1">
      <label v-if="label" :for="inputId" class="field-label">
        {{ label }}
        <span v-if="required" class="field-requirement">必填</span>
        <span v-else class="field-requirement-optional">选填</span>
      </label>
      <p :id="`${inputId}-count`" class="text-[11px] font-semibold text-stone-500" role="status" aria-live="polite">
        {{ countLabel }}
      </p>
    </div>

    <!-- 文件选择器是唯一入口；支持一次多选，逐张上传后把返回地址追加到 images。 -->
    <input
      :id="inputId"
      ref="fileInputRef"
      type="file"
      accept="image/jpeg,image/png,image/webp,image/gif"
      multiple
      class="sr-only"
      tabindex="-1"
      :disabled="disabled || uploading || !canAdd"
      :aria-required="required ? 'true' : 'false'"
      :aria-describedby="`${inputId}-count`"
      @change="onFilesChange"
    >

    <div class="mt-1 flex flex-wrap items-center gap-2">
      <button
        type="button"
        class="btn-secondary w-fit"
        :data-image-field-trigger="inputId"
        :disabled="disabled || uploading || !canAdd"
        :aria-label="addButtonLabel"
        @click="openFilePicker"
      >
        {{ uploading ? '上传中…' : (count ? '继续添加图片' : '添加图片') }}
      </button>
      <span class="text-[11px] text-stone-400">
        {{ canAdd ? '支持多选，一次可选择多张' : `已达到 ${limit} 张上限，请先删除再添加` }}
      </span>
    </div>

    <!-- 多图缩略图：第一张即封面；拖拽手柄与上移/下移/置顶按钮共用同一套顺序。 -->
    <ul
      v-if="images.length"
      ref="listRef"
      class="mt-3 grid grid-cols-2 gap-2 sm:grid-cols-3"
      role="list"
      aria-label="已上传的图片"
    >
      <li
        v-for="(image, index) in images"
        :key="image.id"
        :data-sort-index="index"
        :data-sort-id="image.id"
        :aria-grabbed="imageSort.dragging && imageSort.dragIndex === index ? 'true' : 'false'"
        class="studio-sortable-item overflow-hidden rounded-xl border border-stone-200 bg-white"
        :class="imageSort.dragging && imageSort.dragIndex === index ? 'studio-sort-placeholder relative z-10' : ''"
        @pointerdown="imageSort.onRowPointerDown(index, $event)"
      >
        <div class="relative">
          <button
            type="button"
            class="group relative block aspect-square w-full overflow-hidden bg-stone-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-rose-300"
            :aria-label="`预览第 ${index + 1} 张图片`"
            @click="openPreview(index)"
          >
            <img
              v-if="!brokenImages.includes(image.url)"
              :src="image.url"
              :alt="`第 ${index + 1} 张图片`"
              class="h-full w-full object-cover"
              @error="markBroken(image.url)"
            >
            <span v-else class="flex h-full w-full items-center justify-center px-2 text-center text-[10px] leading-4 text-stone-400">
              图片无法加载
            </span>
            <span class="pointer-events-none absolute inset-x-0 bottom-0 bg-stone-950/55 py-1 text-center text-[10px] font-semibold text-white opacity-0 transition group-hover:opacity-100">
              点击预览
            </span>
          </button>
          <span class="pointer-events-none absolute left-1.5 top-1.5 rounded-full bg-stone-950/70 px-1.5 py-0.5 text-[10px] font-semibold text-white">
            {{ index + 1 }}
          </span>
          <span
            v-if="index === 0"
            class="pointer-events-none absolute right-1.5 top-1.5 rounded-full bg-rose-600 px-1.5 py-0.5 text-[10px] font-semibold text-white"
          >
            封面
          </span>
        </div>

        <div class="flex flex-wrap items-center gap-1 border-t border-stone-100 px-1.5 py-1.5">
          <SortHandleButton
            :label="`第 ${index + 1} 张图片`"
            :position="index + 1"
            :disabled="disabled || uploading || images.length < 2"
            :saving="false"
            :disabled-hint="uploading ? '图片上传中' : '至少需要两张图片才能调整顺序'"
            @drag-start="imageSort.startDrag(index, $event)"
            @move-up="moveImage(index, -1)"
            @move-down="moveImage(index, 1)"
          />
          <button
            type="button"
            class="btn-ghost !px-1.5 !py-1 !text-[10px]"
            :disabled="index === 0"
            :aria-label="`上移第 ${index + 1} 张图片`"
            title="上移一位"
            @click="moveImage(index, -1)"
          >
            上移
          </button>
          <button
            type="button"
            class="btn-ghost !px-1.5 !py-1 !text-[10px]"
            :disabled="index >= images.length - 1"
            :aria-label="`下移第 ${index + 1} 张图片`"
            title="下移一位"
            @click="moveImage(index, 1)"
          >
            下移
          </button>
          <button
            type="button"
            class="btn-ghost !px-1.5 !py-1 !text-[10px]"
            :disabled="index === 0"
            :aria-label="`将第 ${index + 1} 张图片设为封面`"
            title="置顶为封面"
            @click="moveToTop(index)"
          >
            置顶
          </button>
          <button
            type="button"
            class="btn-ghost !px-1.5 !py-1 !text-[10px] !text-stone-400 hover:!text-rose-600"
            :disabled="disabled || uploading"
            :aria-label="`删除第 ${index + 1} 张图片`"
            title="删除这张图片"
            @click="removeAt(index)"
          >
            删除
          </button>
        </div>
      </li>
    </ul>

    <div v-else class="mt-3 flex h-24 items-center justify-center rounded-xl border border-dashed border-stone-200 bg-stone-50 text-xs text-stone-400">
      还没有上传图片，第一张会作为笔记封面
    </div>

    <p v-if="hint" class="field-hint">{{ hint }}</p>
    <p v-else class="field-hint">支持 JPG、PNG、WebP、GIF，单张最大 5MB，最多 9 张。</p>

    <p v-if="justUploadedCount > 0" class="mt-2 text-[11px] leading-5 text-emerald-600" role="status">
      已上传 {{ justUploadedCount }} 张图片，记得保存当前笔记。
    </p>

    <!-- 上传失败/被拒绝的图片逐项列出文件名，已成功的图片保持不动。 -->
    <div v-if="failures.length" class="mt-2 rounded-lg border border-rose-200 bg-rose-50/80 px-3 py-2" role="alert">
      <p class="text-xs font-semibold text-rose-700">以下图片未添加成功，可重新选择上传：</p>
      <ul class="mt-1 space-y-0.5">
        <li
          v-for="failure in failures"
          :key="failure.key"
          class="break-words text-[11px] leading-5 text-rose-700"
        >
          {{ failure.name }}：{{ failure.message }}
        </li>
      </ul>
    </div>

    <SpaceImagePreview
      :open="previewIndex >= 0"
      :images="previewImages"
      :initial-index="previewIndex"
      @close="previewIndex = -1"
    />
  </div>
</template>

<script setup>
import { computed, reactive, ref, watch } from 'vue'
import SpaceImagePreview from '@/components/frontend/space-studio/SpaceImagePreview.vue'
import SortHandleButton from '@/components/frontend/space-studio/SortHandleButton.vue'
import { uploadSpaceImage } from '@/api/spaceContent'
import { ensureSuccess, readContentErrorMessage } from '@/utils/spaceContent'
import { useDragSort } from '@/composables/useDragSort'
import {
  MAX_PHOTO_IMAGES,
  addPhotoImages,
  movePhotoImageDown,
  movePhotoImageToTop,
  movePhotoImageUp,
  normalizePhotoImages,
  photoImagesCountLabel,
  remainingPhotoImageSlots,
  removePhotoImage,
} from '@/utils/photoImages'

/**
 * 相册笔记多图上传区。
 *
 * 约定（与后端契约一致）：
 * - `modelValue` 是有序字符串数组 `images`，`images[0]` 即封面；
 * - 最多 9 张，超出时禁用添加并给出中文提示；
 * - 逐张上传，失败逐项列出文件名，已上传成功的图片不会丢失；
 * - 顺序调整复用 `useDragSort.js`，同时提供上移/下移/置顶按钮与键盘操作。
 */
const props = defineProps({
  modelValue: { type: Array, default: () => [] },
  label: { type: String, default: '' },
  inputId: { type: String, required: true },
  hint: { type: String, default: '' },
  disabled: { type: Boolean, default: false },
  required: { type: Boolean, default: false },
  max: { type: Number, default: MAX_PHOTO_IMAGES },
})

const emit = defineEmits(['update:modelValue', 'uploading'])

const ALLOWED_TYPES = ['image/jpeg', 'image/png', 'image/webp', 'image/gif']
const MAX_SIZE = 5 * 1024 * 1024
const REJECT_REASON_LABELS = {
  invalid: '图片地址不可用，请重新选择',
  duplicate: '这张图片已经添加过了',
  limit: `最多只能添加 ${MAX_PHOTO_IMAGES} 张图片`,
}

const fileInputRef = ref(null)
const localImages = ref([])
const uploadingCount = ref(0)
const failures = ref([])
const justUploadedCount = ref(0)
const brokenImages = ref([])
const previewIndex = ref(-1)

const limit = computed(() => Math.max(1, Math.floor(Number(props.max) || MAX_PHOTO_IMAGES)))
const uploading = computed(() => uploadingCount.value > 0)
const count = computed(() => localImages.value.length)
const canAdd = computed(() => remainingPhotoImageSlots(localImages.value, limit.value) > 0)
const countLabel = computed(() => photoImagesCountLabel(localImages.value, limit.value))
const addButtonLabel = computed(() => (
  canAdd.value ? '添加图片，可一次选择多张' : `已达到 ${limit.value} 张上限，请先删除图片`
))

/** 拖拽排序项需要稳定 `id`，这里用「下标 + 地址」保证顺序变化可被检测。 */
const dragImages = ref([])

function syncDragImages() {
  dragImages.value = localImages.value.map((url, index) => ({
    id: `photo-image-${index}-${url}`,
    url,
  }))
}

const images = computed(() => dragImages.value)

const previewImages = computed(() => localImages.value.map((url, index) => ({
  src: url,
  alt: `已上传第 ${index + 1} 张图片`,
  title: index === 0 ? '封面图片' : `第 ${index + 1} 张图片`,
})))

const dragSort = useDragSort({
  items: dragImages,
  enabled: () => !props.disabled && !uploading.value && dragImages.value.length > 1,
  onDrop: async (ordered) => {
    commit(ordered.map(item => item.url))
  },
})

const imageSort = reactive({
  dragging: dragSort.dragging,
  dragIndex: dragSort.dragIndex,
  startDrag: dragSort.startDrag,
  onRowPointerDown: dragSort.onRowPointerDown,
})
const listRef = dragSort.listRef

watch(() => props.modelValue, (value) => {
  const next = normalizePhotoImages(value, { max: limit.value })
  if (next.join('\n') === localImages.value.join('\n')) return
  localImages.value = next
  syncDragImages()
}, { immediate: true, deep: true })

/** 统一提交入口：归一化后同步内部排序项并把新数组交给父表单。 */
function commit(next) {
  localImages.value = normalizePhotoImages(next, { max: limit.value })
  syncDragImages()
  emit('update:modelValue', localImages.value.slice())
}

function openFilePicker() {
  if (props.disabled || uploading.value || !canAdd.value) return
  fileInputRef.value?.click()
}

function markBroken(url) {
  if (brokenImages.value.includes(url)) return
  brokenImages.value = [...brokenImages.value, url]
}

function openPreview(index) {
  previewIndex.value = index
}

function moveImage(index, offset) {
  if (props.disabled || uploading.value) return
  const target = index + offset
  if (target < 0 || target >= localImages.value.length) return
  const next = offset < 0
    ? movePhotoImageUp(localImages.value, index)
    : movePhotoImageDown(localImages.value, index)
  commit(next)
}

function moveToTop(index) {
  if (props.disabled || uploading.value) return
  commit(movePhotoImageToTop(localImages.value, index))
}

function removeAt(index) {
  if (props.disabled || uploading.value) return
  justUploadedCount.value = 0
  const next = removePhotoImage(localImages.value, index)
  // 删除后停留的位置收敛到新的最后一张，避免预览索引越界。
  if (previewIndex.value >= next.length) previewIndex.value = -1
  if (!next.length) failures.value = []
  commit(next)
}

function validateLocalFile(file) {
  if (!ALLOWED_TYPES.includes(file.type)) return '只支持 JPG、PNG、WebP 或 GIF 图片'
  if (file.size > MAX_SIZE) return '图片不能超过 5MB'
  return ''
}

function failureKey(name, index) {
  return `${name}-${index}`
}

/**
 * 逐张上传：每成功一张立即写回表单，失败项按文件名汇总，
 * 这样部分失败时用户已上传的图片不会丢失。
 */
async function onFilesChange(event) {
  const files = Array.from(event.target.files || [])
  // 允许连续选择同一批文件时仍然触发 change。
  event.target.value = ''
  if (!files.length) return

  failures.value = []
  justUploadedCount.value = 0
  if (props.disabled || uploading.value) return

  const slots = remainingPhotoImageSlots(localImages.value, limit.value)
  if (slots <= 0) {
    failures.value = [{
      key: failureKey(files[0].name, 0),
      name: files[0].name,
      message: `已达到 ${limit.value} 张上限，请先删除图片`,
    }]
    return
  }

  const acceptedFiles = files.slice(0, slots)
  const overflowFiles = files.slice(slots)
  const nextFailures = overflowFiles.map((file, index) => ({
    key: failureKey(file.name, acceptedFiles.length + index),
    name: file.name,
    message: `已达到 ${limit.value} 张上限，本次未添加`,
  }))

  uploadingCount.value = acceptedFiles.length
  emit('uploading', true)
  let addedCount = 0

  try {
    for (let index = 0; index < acceptedFiles.length; index += 1) {
      const file = acceptedFiles[index]
      const invalidMessage = validateLocalFile(file)
      if (invalidMessage) {
        nextFailures.push({ key: failureKey(file.name, index), name: file.name, message: invalidMessage })
        continue
      }
      try {
        const data = ensureSuccess(await uploadSpaceImage(file), '图片上传失败，请稍后重试')
        const url = typeof data?.url === 'string' ? data.url.trim() : ''
        if (!url) throw new Error('上传成功但没有返回图片地址')
        const result = addPhotoImages(localImages.value, [url], { max: limit.value })
        if (result.added.length) {
          addedCount += 1
          commit(result.images)
        } else {
          nextFailures.push({
            key: failureKey(file.name, index),
            name: file.name,
            message: REJECT_REASON_LABELS[result.rejected[0]?.reason] || '图片未添加成功',
          })
        }
      } catch (error) {
        nextFailures.push({
          key: failureKey(file.name, index),
          name: file.name,
          message: readContentErrorMessage(error, '图片上传失败，请稍后重试'),
        })
      }
      uploadingCount.value = Math.max(0, uploadingCount.value - 1)
    }
  } finally {
    uploadingCount.value = 0
    emit('uploading', false)
    failures.value = nextFailures
    justUploadedCount.value = addedCount
    // 上传失败后仍然把焦点留在添加按钮，方便重新选择。
    if (nextFailures.length) fileInputRef.value?.blur?.()
  }
}

defineExpose({ uploading })
</script>
