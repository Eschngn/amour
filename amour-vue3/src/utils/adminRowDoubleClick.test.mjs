import assert from 'node:assert/strict'
import test from 'node:test'

import {
  ADMIN_RECORD_INTERACTIVE_SELECTOR,
  handleRowDoubleClick,
  isInteractiveRowTarget,
  resolveRowEventTarget,
} from './adminRowDoubleClick.js'

/* ------------------------------------------------------------------ *
 * 一个极简的 DOM 替身：只实现 closest / getAttribute / classList，
 * 但选择器匹配逻辑按真实 CSS 语义实现（tag、.class、[attr]、[attr="v"]、:not(...)），
 * 这样测试断言的是「守卫真的基于 closest 判定」，而不是自证一个桩函数。
 * ------------------------------------------------------------------ */

const ATTR_PATTERN = /\[\s*([\w-]+)\s*(?:=\s*(?:"([^"]*)"|'([^']*)'|([^\]\s]*))\s*)?\]/g
const NOT_PATTERN = /:not\(([^()]*)\)/g

function matchesSimple(node, selector) {
  let rest = selector.trim()
  if (!rest) return false

  const negated = []
  rest = rest.replace(NOT_PATTERN, (_match, inner) => {
    negated.push(inner.trim())
    return ''
  })

  const attrs = []
  rest = rest.replace(ATTR_PATTERN, (_match, name, doubleQuoted, singleQuoted, bare) => {
    const value = doubleQuoted ?? singleQuoted ?? bare
    attrs.push({ name, value: value === undefined ? undefined : value })
    return ''
  })

  const classes = []
  rest = rest.replace(/\.([\w-]+)/g, (_match, name) => {
    classes.push(name)
    return ''
  })

  const tag = rest.trim()
  if (tag && tag !== '*' && String(node.tagName).toLowerCase() !== tag.toLowerCase()) return false
  for (const name of classes) if (!node.classList.contains(name)) return false
  for (const attr of attrs) {
    const actual = node.getAttribute(attr.name)
    if (attr.value === undefined) {
      if (actual === null) return false
    } else if (actual !== attr.value) {
      return false
    }
  }
  for (const inner of negated) if (matchesComplex(node, inner)) return false
  return true
}

function matchesComplex(node, selector) {
  return selector.split(',').some(part => matchesSimple(node, part))
}

/**
 * 创建 DOM 替身节点。
 *
 * @param {string} tagName
 * @param {{ class?: string, attrs?: Record<string, string>, parent?: object|null }} options
 */
function createElement(tagName, options = {}) {
  const attrs = { ...(options.attrs || {}) }
  const classes = new Set(String(options.class || '').split(/\s+/).filter(Boolean))
  const node = {
    nodeType: 1,
    tagName: String(tagName).toUpperCase(),
    parentElement: options.parent || null,
    classList: {
      contains: name => classes.has(name),
    },
    getAttribute: name => (Object.prototype.hasOwnProperty.call(attrs, name) ? attrs[name] : null),
    closest(selector) {
      let current = node
      while (current) {
        if (current.nodeType === 1 && matchesComplex(current, selector)) return current
        current = current.parentElement
      }
      return null
    },
  }
  return node
}

function createTextNode(text, parent) {
  return { nodeType: 3, nodeValue: text, parentElement: parent, parentNode: parent }
}

/** 构造一条 td → tr 的行内链路，方便复用。 */
function createRowChain() {
  const tr = createElement('tr', { class: 'hover:bg-slate-50/70' })
  const td = createElement('td', { class: 'px-4 py-4', parent: tr })
  const span = createElement('span', { class: 'font-medium text-slate-800', parent: td })
  const text = createTextNode('空间名', span)
  return { tr, td, span, text }
}

/* ------------------------------ 目标解析 ------------------------------ */

test('resolveRowEventTarget：Element 直接返回自身', () => {
  const { span } = createRowChain()
  assert.equal(resolveRowEventTarget(span), span)
})

test('resolveRowEventTarget：文本节点退回父元素，双击按钮内文字仍按按钮判断', () => {
  const button = createElement('button', { class: 'admin-table-action' })
  const label = createTextNode('编辑', button)
  assert.equal(resolveRowEventTarget(label), button)
  assert.equal(isInteractiveRowTarget(label), true)
})

test('resolveRowEventTarget：null / 无 closest 的对象返回 null，且按「非交互」处理', () => {
  assert.equal(resolveRowEventTarget(null), null)
  assert.equal(resolveRowEventTarget(undefined), null)
  assert.equal(resolveRowEventTarget('button'), null)
  assert.equal(resolveRowEventTarget({ foo: 1 }), null)
  assert.equal(isInteractiveRowTarget(null), false)
  assert.equal(isInteractiveRowTarget({ foo: 1 }), false)
})

/* --------------------------- 交互元素命中判定 --------------------------- */

test('原生可交互节点全部命中守卫', () => {
  const cases = [
    createElement('button'),
    createElement('a', { attrs: { href: '/admin/users' } }),
    createElement('input', { attrs: { type: 'number' } }),
    createElement('textarea'),
    createElement('select'),
    createElement('option'),
    createElement('label'),
    createElement('summary'),
    createElement('div', { attrs: { contenteditable: 'true' } }),
  ]
  for (const node of cases) {
    assert.equal(isInteractiveRowTarget(node), true, `${node.tagName} 应被守卫拦截`)
  }
})

test('contenteditable="false" 不算可编辑区域，双击可以打开详情', () => {
  const node = createElement('div', { attrs: { contenteditable: 'false' } })
  assert.equal(isInteractiveRowTarget(node), false)
})

test('Element Plus 控件内部节点（span/i/div）通过 closest 命中组件容器', () => {
  const checkbox = createElement('label', { class: 'el-checkbox' })
  const checkboxInner = createElement('span', { class: 'el-checkbox__inner', parent: checkbox })
  assert.equal(isInteractiveRowTarget(checkboxInner), true)

  const switchWrapper = createElement('div', { class: 'el-switch' })
  const switchCore = createElement('span', { class: 'el-switch__core', parent: switchWrapper })
  assert.equal(isInteractiveRowTarget(switchCore), true)

  const selectWrapper = createElement('div', { class: 'el-select' })
  const selectInner = createElement('div', { class: 'el-select__wrapper', parent: selectWrapper })
  const selectText = createElement('span', { parent: selectInner })
  assert.equal(isInteractiveRowTarget(selectText), true)

  const inputNumber = createElement('div', { class: 'el-input-number' })
  const inputNumberInner = createElement('input', { parent: inputNumber })
  assert.equal(isInteractiveRowTarget(inputNumberInner), true)

  const upload = createElement('div', { class: 'el-upload' })
  const uploadTrigger = createElement('div', { class: 'el-upload__trigger', parent: upload })
  assert.equal(isInteractiveRowTarget(uploadTrigger), true)
})

test('操作列整格与行内按钮（.admin-table-action）都拦截双击', () => {
  const { tr } = createRowChain()
  const actionCell = createElement('td', { class: 'admin-table-actions', parent: tr })
  const group = createElement('div', { class: 'admin-table-action-group admin-table-action-group--double', parent: actionCell })
  const button = createElement('button', { class: 'admin-table-action text-slate-600', parent: group })
  const buttonIcon = createElement('svg', { parent: button })

  assert.equal(isInteractiveRowTarget(actionCell), true)
  assert.equal(isInteractiveRowTarget(group), true)
  assert.equal(isInteractiveRowTarget(button), true)
  assert.equal(isInteractiveRowTarget(buttonIcon), true)
})

test('data-no-row-dblclick 显式退出双击详情（例如可点击的配置图片）', () => {
  const { td } = createRowChain()
  const image = createElement('img', { class: 'config-table-image', attrs: { 'data-no-row-dblclick': '' }, parent: td })
  assert.equal(isInteractiveRowTarget(image), true)
})

test('普通内容单元格 / 行本身不算交互元素，双击应放行', () => {
  const { tr, td, span, text } = createRowChain()
  for (const node of [tr, td, span]) {
    assert.equal(isInteractiveRowTarget(node), false)
  }
  assert.equal(isInteractiveRowTarget(text), false)
})

test('选择器常量覆盖了任务约定的全部关键字', () => {
  for (const token of [
    'button',
    'a[href]',
    'input',
    'textarea',
    'select',
    'label',
    '[contenteditable]',
    '.el-checkbox',
    '.el-radio',
    '.el-switch',
    '.el-input',
    '.el-select',
    '.el-upload',
    '.admin-table-action',
    '[data-no-row-dblclick]',
  ]) {
    assert.ok(ADMIN_RECORD_INTERACTIVE_SELECTOR.includes(token), `选择器缺少 ${token}`)
  }
})

/* ------------------------------ 处理器行为 ------------------------------ */

test('handleRowDoubleClick：普通区域打开详情并返回 true', () => {
  const { td } = createRowChain()
  let opened = 0
  const result = handleRowDoubleClick({ target: td }, () => { opened += 1 })
  assert.equal(result, true)
  assert.equal(opened, 1)
})

test('handleRowDoubleClick：交互元素上不打开详情并返回 false', () => {
  const button = createElement('button', { class: 'admin-table-action' })
  let opened = 0
  const result = handleRowDoubleClick({ target: button }, () => { opened += 1 })
  assert.equal(result, false)
  assert.equal(opened, 0)
})

test('handleRowDoubleClick：不改动事件默认行为，也不阻止冒泡（保留文本选中与行单击）', () => {
  const { span } = createRowChain()
  const calls = []
  const event = {
    target: span,
    preventDefault: () => calls.push('preventDefault'),
    stopPropagation: () => calls.push('stopPropagation'),
  }
  handleRowDoubleClick(event, () => {})
  assert.deepEqual(calls, [])
})

test('handleRowDoubleClick：缺少 openDetail 或事件对象时安全返回', () => {
  const { td } = createRowChain()
  assert.equal(handleRowDoubleClick({ target: td }, undefined), true)
  assert.equal(handleRowDoubleClick(null, () => {}), false)
  assert.equal(handleRowDoubleClick({}, () => {}), true)
})

test('handleRowDoubleClick：close 抛错（选择器异常）时不炸掉双击，也不误开详情', () => {
  const target = {
    nodeType: 1,
    closest() {
      throw new Error('invalid selector')
    },
  }
  let opened = 0
  assert.equal(handleRowDoubleClick({ target }, () => { opened += 1 }), false)
  assert.equal(opened, 0)
})
