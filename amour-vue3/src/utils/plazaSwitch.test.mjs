import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { normalizePlazaSwitchEnabled } from './plazaSwitch.js'

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const readSource = relativePath => readFileSync(resolve(ROOT, relativePath), 'utf8')

test('开关负载仅在明确 enabled=false 时视为关闭', () => {
  assert.equal(normalizePlazaSwitchEnabled({ enabled: false }), false)
  assert.equal(normalizePlazaSwitchEnabled({ enabled: true }), true)
})

test('enabled 缺失、非布尔或非法负载一律按开启兜底', () => {
  assert.equal(normalizePlazaSwitchEnabled({}), true)
  assert.equal(normalizePlazaSwitchEnabled(null), true)
  assert.equal(normalizePlazaSwitchEnabled(undefined), true)
  assert.equal(normalizePlazaSwitchEnabled(false), true)
  assert.equal(normalizePlazaSwitchEnabled(true), true)
  assert.equal(normalizePlazaSwitchEnabled('false'), true)
  assert.equal(normalizePlazaSwitchEnabled(0), true)
  assert.equal(normalizePlazaSwitchEnabled([]), true)
  assert.equal(normalizePlazaSwitchEnabled({ enabled: '0' }), true)
  assert.equal(normalizePlazaSwitchEnabled({ enabled: 0 }), true)
  assert.equal(normalizePlazaSwitchEnabled({ enabled: null }), true)
})

test('前端 API 提供匿名查询开关接口', () => {
  const apiSource = readSource('api/gallery.js')
  assert.match(apiSource, /export function fetchPlazaSwitch\(\)/)
  assert.match(apiSource, /api\.post\('\/gallery\/switch', \{\}\)/)
})

test('顶栏桌面与移动两处恋爱广场入口都受 plazaEnabled 控制', () => {
  const source = readSource('components/frontend/SiteHeader.vue')
  const plazaLinks = source.match(/<RouterLink\b[^>]*\bto="\/plaza"[^>]*>/g) || []
  assert.equal(plazaLinks.length, 2)
  for (const link of plazaLinks) {
    assert.match(link, /\bv-if="plazaEnabled"/)
  }
  assert.match(source, /import \{[^}]*\bensurePlazaSwitch\b[^}]*\} from '@\/utils\/plazaSwitch'/)
  assert.match(source, /onMounted\(\(\) => \{[\s\S]*?ensurePlazaSwitch\(\)/)
})

test('路由守卫：开关关闭时未登录访客跳登录页，已登录用户访问 /plaza* 回首页且不再形成登录循环', () => {
  const source = readSource('router/index.js')
  assert.match(source, /import \{ ensurePlazaSwitch \} from '@\/utils\/plazaSwitch\.js'/)
  const guardBlock = source.slice(
    source.indexOf("if (!to.path.startsWith('/admin'))"),
    source.indexOf('const moduleByPath'),
  )
  assert.ok(guardBlock.length > 0)
  assert.match(guardBlock, /const isPlazaRoute = to\.path === '\/plaza' \|\| to\.path\.startsWith\('\/plaza\/'\)/)
  assert.match(guardBlock, /if \(to\.path === '\/' \|\| isPlazaRoute\) \{/)
  assert.match(guardBlock, /await ensurePlazaSwitch\(\)/)
  // 未登录访客跳登录页并保留回跳地址；只有未登录时才跳登录，避免登录成功后回到首页又被送回登录页。
  assert.match(guardBlock, /if \(!isFrontendAuthenticated\(\)\) \{[\s\S]*?path: '\/login'[\s\S]*?redirect: to\.fullPath/)
  // 已登录用户访问 /plaza* 回首页，而不是再跳登录页。
  assert.match(guardBlock, /if \(isPlazaRoute\) return \{ path: '\/' \}/)
  assert.doesNotMatch(guardBlock, /if \(!plazaSwitchOn\) return \{ path: '\/login' \}/)
  assert.doesNotMatch(guardBlock, /return \{ path: '\/plaza' \}/)
})

test('其他页面的恋爱广场入口受 plazaEnabled 控制，避免把用户送进已关闭模块', () => {
  const home = readSource('pages/frontend/MyCoupleSpaceHome.vue')
  const homeLinks = home.match(/<RouterLink\b[^>]*\bto="\/plaza"[^>]*>/g) || []
  assert.equal(homeLinks.length, 2)
  for (const link of homeLinks) {
    assert.match(link, /\bv-if="plazaEnabled"/)
  }

  const index = readSource('pages/frontend/index.vue')
  const indexLink = index.match(/<RouterLink\b[^>]*\bto="\/plaza"[^>]*>/g) || []
  assert.equal(indexLink.length, 1)
  assert.match(indexLink[0], /\bv-if="plazaEnabled"/)

  const setup = readSource('pages/frontend/SpaceSetupPage.vue')
  assert.match(setup, /<template v-if="plazaEnabled">[\s\S]*?to="\/plaza"/)
  assert.match(setup, /v-if="plazaEnabled" to="\/plaza" class="btn-secondary">返回恋爱广场/)
  assert.match(setup, /plazaEnabled \? '返回恋爱广场' : '返回首页'/)

  const studio = readSource('pages/frontend/SpaceStudioPage.vue')
  assert.match(studio, /v-if="plazaEnabled" to="\/plaza" class="btn-secondary">返回恋爱广场/)

  const login = readSource('pages/frontend/FrontendLogin.vue')
  assert.match(login, /v-if="plazaEnabled"/)
  assert.match(login, /ensurePlazaSwitch\(\)/)
})

test('广场页关闭时不发起列表请求并渲染关闭空态，作为已登录用户的兜底', () => {
  const source = readSource('pages/frontend/LovePlazaPage.vue')
  assert.match(source, /const plazaClosed = ref\(false\)/)
  assert.match(source, /v-if="plazaClosed"/)
  assert.match(source, /恋爱广场已关闭/)
  const initBlock = source.slice(
    source.indexOf('async function init()'),
    source.indexOf('onMounted(init)'),
  )
  assert.match(initBlock, /const enabled = await ensurePlazaSwitch\(\)/)
  assert.match(initBlock, /plazaClosed\.value = true/)
  const ensureIndex = initBlock.indexOf('await ensurePlazaSwitch()')
  const loadIndex = initBlock.indexOf('await loadPlaza()')
  assert.ok(ensureIndex > -1 && loadIndex > -1 && ensureIndex < loadIndex,
    '开关检查必须发生在列表请求之前')
})
