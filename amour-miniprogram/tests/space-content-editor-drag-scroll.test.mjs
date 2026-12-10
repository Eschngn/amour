import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'

// 断言直接读取真实源码文件，避免自造字符串导致测试与实现脱节。
const wxml = readFileSync(new URL('../miniprogram/pages/space-content-editor/index.wxml', import.meta.url), 'utf8')
const source = readFileSync(new URL('../miniprogram/pages/space-content-editor/index.js', import.meta.url), 'utf8')

test('相册编辑页拖拽排序时锁住外层 scroll-view 滚动', () => {
  // 拖动排序期间据此关闭页面滚动，避免图片拖动过程中外层页面跟着滚导致落点下标错位。
  assert.match(wxml, /scroll-y="\{\{!imageDragging\}\}"/)
  // 不允许再出现裸的 scroll-y 常量（本次回归的原始形态）。
  assert.doesNotMatch(wxml, /scroll-y(?!\s*=\s*")/)
})

test('scroll-y 绑定是 imageDragging 的取反，拖拽中关闭滚动、非拖拽恢复滚动', () => {
  const match = /scroll-y="\{\{([^}]+)\}\}"/.exec(wxml)
  assert.ok(match, '未找到 scroll-y 的数据绑定表达式')
  assert.equal(match[1], '!imageDragging')
  // 用与 WXML 相同的语义求值：仅支持单个前导 ! 与布尔标量。
  const evaluateScrollY = (imageDragging) => (match[1].startsWith('!') ? !imageDragging : imageDragging)
  assert.equal(evaluateScrollY(true), false, '拖拽中应关闭页面滚动')
  assert.equal(evaluateScrollY(false), true, '非拖拽应恢复页面滚动')
})

test('拖拽态在长按开始、换序结束、取消、页面卸载、隐藏与保存时都能复位', () => {
  assert.match(source, /imageDragging:\s*true/)
  assert.match(source, /applyImageOrder\(list\) \{[\s\S]*?imageDragging:\s*false/)
  assert.match(source, /resetImageDragState\(\) \{[\s\S]*?imageDragging:\s*false/)
  assert.match(source, /onUnload\(\) \{[\s\S]*?this\.resetImageDragState\(\)/)
  assert.match(source, /onHide\(\) \{[\s\S]*?this\.resetImageDragState\(\)/)
  assert.match(source, /async onSave\(\) \{[\s\S]*?this\.resetImageDragState\(\)/)
})

test('touchcancel 与 touchend 走同一条复位路径', () => {
  assert.match(wxml, /bindtouchcancel="onImageTouchEnd"/)
  assert.match(wxml, /bindtouchend="onImageTouchEnd"/)
  assert.match(source, /onImageTouchEnd\(event\) \{[\s\S]*?this\.onImageDragEnd\(event\)/)
})

test('拖动排序不再保留未使用的 imageTouchStart 死状态', () => {
  assert.doesNotMatch(wxml, /imageTouchStart/)
  assert.doesNotMatch(source, /onImageTouchStart/)
  assert.doesNotMatch(source, /imageTouchStart/)
})
