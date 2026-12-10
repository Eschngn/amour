import test from 'node:test'
import assert from 'node:assert/strict'
import {
  MAX_PHOTO_IMAGE_URL_LENGTH,
  MAX_PHOTO_IMAGES,
  addPhotoImage,
  addPhotoImages,
  canAddPhotoImages,
  hasDuplicatePhotoImage,
  isSafePhotoImage,
  movePhotoImage,
  movePhotoImageDown,
  movePhotoImageToTop,
  movePhotoImageUp,
  normalizePhotoImages,
  photoCoverImage,
  photoImagesCountLabel,
  remainingPhotoImageSlots,
  removePhotoImage,
  resolvePhotoImages,
  validatePhotoImages,
} from './photoImages.js'

const urls = (count, prefix = 'https://cdn.test/p') =>
  Array.from({ length: count }, (_, index) => `${prefix}${index + 1}.jpg`)

test('上限常量与统一契约一致（9 张 / 500 字符）', () => {
  assert.equal(MAX_PHOTO_IMAGES, 9)
  // 与后端 PhotoImages.MAX_URL_LENGTH、小程序 space-content-rules.js 保持一致。
  assert.equal(MAX_PHOTO_IMAGE_URL_LENGTH, 500)
})

test('空数组回退到旧单图 url', () => {
  assert.deepEqual(resolvePhotoImages({ images: [], url: 'https://cdn.test/a.jpg' }), ['https://cdn.test/a.jpg'])
  assert.deepEqual(resolvePhotoImages({ url: 'https://cdn.test/a.jpg' }), ['https://cdn.test/a.jpg'])
  assert.deepEqual(normalizePhotoImages(undefined, { fallbackUrl: 'https://cdn.test/a.jpg' }), ['https://cdn.test/a.jpg'])
})

test('images 优先于 url，且保持顺序（images[0] 即封面）', () => {
  const photo = { images: ['https://cdn.test/b.jpg', 'https://cdn.test/a.jpg'], url: 'https://cdn.test/a.jpg' }
  assert.deepEqual(resolvePhotoImages(photo), ['https://cdn.test/b.jpg', 'https://cdn.test/a.jpg'])
  assert.equal(photoCoverImage(photo), 'https://cdn.test/b.jpg')
})

test('完全没有图片时返回空数组，封面为空字符串', () => {
  assert.deepEqual(resolvePhotoImages({}), [])
  assert.deepEqual(resolvePhotoImages(null), [])
  assert.equal(photoCoverImage({ url: '' }), '')
})

test('非法 URL 被过滤（javascript:、data:、空白、非字符串）', () => {
  assert.equal(isSafePhotoImage('javascript:alert(1)'), false)
  assert.equal(isSafePhotoImage('data:image/png;base64,AAAA'), false)
  assert.equal(isSafePhotoImage('   '), false)
  assert.equal(isSafePhotoImage('/upload/a.jpg'), true)
  assert.deepEqual(
    normalizePhotoImages([
      'https://cdn.test/ok.jpg',
      'javascript:alert(1)',
      'data:image/png;base64,AAAA',
      '',
      null,
      { url: 'https://cdn.test/nested.jpg' },
      { src: '/upload/rel.jpg' },
    ]),
    ['https://cdn.test/ok.jpg', 'https://cdn.test/nested.jpg', '/upload/rel.jpg'],
  )
})

test('非法 URL 全被过滤后仍然可以回退 url', () => {
  assert.deepEqual(
    normalizePhotoImages(['javascript:alert(1)'], { fallbackUrl: '/upload/fallback.jpg' }),
    ['/upload/fallback.jpg'],
  )
})

test('去重按首次出现保留', () => {
  assert.deepEqual(normalizePhotoImages(['https://cdn.test/a.jpg', 'https://cdn.test/a.jpg', '/upload/b.jpg']), [
    'https://cdn.test/a.jpg',
    '/upload/b.jpg',
  ])
  assert.equal(hasDuplicatePhotoImage(['https://cdn.test/a.jpg', ' https://cdn.test/a.jpg ']), true)
  assert.equal(hasDuplicatePhotoImage(['https://cdn.test/a.jpg', '/upload/b.jpg']), false)
})

test('9 张上限：归一化截断到 9 张，超出部分丢弃', () => {
  const many = urls(12)
  const result = normalizePhotoImages(many)
  assert.equal(result.length, 9)
  assert.deepEqual(result, many.slice(0, 9))
})

test('追加：满 9 张后不再添加，剩余数量为 0', () => {
  let images = []
  for (let index = 0; index < 9; index += 1) {
    images = addPhotoImage(images, `https://cdn.test/p${index + 1}.jpg`)
  }
  assert.equal(images.length, 9)
  assert.equal(remainingPhotoImageSlots(images), 0)
  assert.equal(canAddPhotoImages(images), false)
  assert.deepEqual(addPhotoImage(images, 'https://cdn.test/extra.jpg'), images)
})

test('追加：非法地址与重复地址不改变列表', () => {
  const images = ['https://cdn.test/a.jpg']
  assert.deepEqual(addPhotoImage(images, 'not-a-url'), images)
  assert.deepEqual(addPhotoImage(images, 'https://cdn.test/a.jpg'), images)
  assert.deepEqual(addPhotoImage(images, 'https://cdn.test/b.jpg'), ['https://cdn.test/a.jpg', 'https://cdn.test/b.jpg'])
  // 不原地修改入参
  assert.deepEqual(images, ['https://cdn.test/a.jpg'])
})

test('批量追加：逐项返回新增与被拒绝原因（invalid/duplicate/limit）', () => {
  const existing = urls(8)
  const result = addPhotoImages(existing, [
    'https://cdn.test/new1.jpg',
    'https://cdn.test/new2.jpg',
    'https://cdn.test/p1.jpg',
    'javascript:alert(1)',
  ])
  assert.deepEqual(result.added, ['https://cdn.test/new1.jpg'])
  assert.deepEqual(result.images, [...existing, 'https://cdn.test/new1.jpg'])
  assert.deepEqual(result.rejected, [
    { url: 'https://cdn.test/new2.jpg', reason: 'limit' },
    { url: 'https://cdn.test/p1.jpg', reason: 'duplicate' },
    { url: 'javascript:alert(1)', reason: 'invalid' },
  ])
})

test('批量追加全部成功时上限为 9 张', () => {
  const result = addPhotoImages([], urls(9))
  assert.equal(result.images.length, 9)
  assert.deepEqual(result.rejected, [])
  const overflow = addPhotoImages(result.images, urls(10).slice(9))
  assert.deepEqual(overflow.added, [])
  assert.deepEqual(overflow.rejected, [{ url: urls(10)[9], reason: 'limit' }])
})

test('删除首图后封面变成下一张', () => {
  const images = ['https://cdn.test/a.jpg', 'https://cdn.test/b.jpg', 'https://cdn.test/c.jpg']
  const next = removePhotoImage(images, 0)
  assert.deepEqual(next, ['https://cdn.test/b.jpg', 'https://cdn.test/c.jpg'])
  assert.equal(photoCoverImage({ images: next }), 'https://cdn.test/b.jpg')
  // 原数组未被修改
  assert.deepEqual(images, ['https://cdn.test/a.jpg', 'https://cdn.test/b.jpg', 'https://cdn.test/c.jpg'])
})

test('删除：下标越界或非法时原样返回', () => {
  const images = ['https://cdn.test/a.jpg', '/upload/b.jpg']
  assert.deepEqual(removePhotoImage(images, 5), images)
  assert.deepEqual(removePhotoImage(images, -1), images)
  assert.deepEqual(removePhotoImage(images, 'x'), images)
  assert.deepEqual(removePhotoImage([], 0), [])
})

test('顺序调整后顺序保持，且不丢图', () => {
  const images = urls(4)
  const moved = movePhotoImage(images, 0, 3)
  assert.deepEqual(moved, [images[1], images[2], images[3], images[0]])
  assert.equal(moved.length, 4)
  assert.deepEqual(movePhotoImage(images, 2, 0), [images[2], images[0], images[1], images[3]])
})

test('上移 / 下移 / 置顶的边界行为', () => {
  const images = urls(3)
  assert.deepEqual(movePhotoImageUp(images, 0), images)
  assert.deepEqual(movePhotoImageUp(images, 1), [images[1], images[0], images[2]])
  assert.deepEqual(movePhotoImageDown(images, 2), images)
  assert.deepEqual(movePhotoImageDown(images, 0), [images[1], images[0], images[2]])
  assert.deepEqual(movePhotoImageToTop(images, 2), [images[2], images[0], images[1]])
  assert.deepEqual(movePhotoImageToTop(images, 0), images)
  assert.equal(photoCoverImage({ images: movePhotoImageToTop(images, 2) }), images[2])
})

test('非法下标移动时保持原顺序', () => {
  const images = urls(3)
  assert.deepEqual(movePhotoImage(images, -1, 1), images)
  assert.deepEqual(movePhotoImage(images, 0, 9), images)
  assert.deepEqual(movePhotoImage(images, 1, 1), images)
})

test('保存前校验：至少一张 / 上限 / 重复 / 非法地址', () => {
  assert.deepEqual(validatePhotoImages([]), { ok: false, images: [], error: '请上传照片' })
  assert.deepEqual(validatePhotoImages(urls(10)).ok, false)
  assert.match(validatePhotoImages(urls(10)).error, /最多 9 张/)
  assert.equal(validatePhotoImages(['https://cdn.test/a.jpg', 'https://cdn.test/a.jpg']).ok, false)
  assert.equal(validatePhotoImages(['javascript:alert(1)']).ok, false)
  const ok = validatePhotoImages(['https://cdn.test/a.jpg', '/upload/b.jpg'])
  assert.deepEqual(ok, { ok: true, images: ['https://cdn.test/a.jpg', '/upload/b.jpg'], error: '' })
  assert.equal(validatePhotoImages([], { required: false }).ok, true)
})

test('保存前校验：超长图片地址被拒并给出行内中文提示', () => {
  // 恰好 500 字符（https:// + 492 个 a）通过，501 字符被拒。
  const exact = `https://${'a'.repeat(492)}`
  assert.equal(exact.length, 500)
  assert.equal(MAX_PHOTO_IMAGE_URL_LENGTH, 500)
  assert.deepEqual(validatePhotoImages([exact]), { ok: true, images: [exact], error: '' })

  const tooLong = `https://${'a'.repeat(493)}`
  assert.equal(tooLong.length, 501)
  const rejected = validatePhotoImages([tooLong])
  assert.equal(rejected.ok, false)
  assert.equal(rejected.images.length, 0)
  assert.equal(rejected.error, '图片地址不能超过 500 个字符')
  // 与小程序完全同文案，用户看到的行内提示三端一致。
  assert.match(rejected.error, /图片地址不能超过 500 个字符/)

  // 超长地址与非法地址混排时，优先报长度问题（与后端校验顺序一致）。
  assert.equal(validatePhotoImages(['javascript:alert(1)', tooLong]).error, '图片地址不能超过 500 个字符')
})

test('读取路径不按长度过滤：历史超长地址仍可展示，只在保存时拦截', () => {
  const legacyLong = `https://cdn.test/${'b'.repeat(520)}`
  assert.equal(isSafePhotoImage(legacyLong), true)
  assert.deepEqual(normalizePhotoImages([legacyLong]), [legacyLong])
  assert.deepEqual(resolvePhotoImages({ images: [legacyLong] }), [legacyLong])
  assert.equal(photoCoverImage({ url: legacyLong }), legacyLong)
  // 但保存前校验会拦下，避免把非法历史数据再次写库。
  assert.equal(validatePhotoImages([legacyLong]).ok, false)
})

test('已选数量文案展示剩余可添加张数', () => {
  assert.equal(photoImagesCountLabel([]), '已选 0/9，还可添加 9 张')
  assert.equal(photoImagesCountLabel(urls(3)), '已选 3/9，还可添加 6 张')
  assert.equal(photoImagesCountLabel(urls(9)), '已选 9/9，还可添加 0 张')
  assert.equal(photoImagesCountLabel(urls(12)), '已选 9/9，还可添加 0 张')
})
