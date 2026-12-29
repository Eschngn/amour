import assert from 'node:assert/strict'
import test from 'node:test'
import {
  CLIENT_TYPE_OPTIONS,
  DEFAULT_PAGE_SIZE,
  MAX_PAGE_SIZE,
  REQUEST_NAME_MAP,
  REPORTING_PATH_PREFIXES,
  isReportingRequest,
  buildOperationLogPagePayload,
  clientTypeBadgeClass,
  clientTypeLabel,
  createEmptyOperationLogFilters,
  formatDurationMs,
  formatTextOrDash,
  formatUserMeta,
  formatUserPrimary,
  httpMethodLabel,
  httpStatusBadgeClass,
  isOperationLogFailed,
  normalizeClientType,
  normalizePageNumber,
  normalizePageSize,
  operationLogRequestName,
  operationLogStatusBadgeClass,
  rawTextOrDash,
  resolveRequestName,
  toOptionalNumber,
} from './operationLogQuery.js'

test('空筛选条件只发送默认分页参数（默认第 1 页、每页 20）', () => {
  assert.deepEqual(buildOperationLogPagePayload(createEmptyOperationLogFilters(), {}), {
    current: 1,
    size: 20,
  })
  assert.deepEqual(buildOperationLogPagePayload(), { current: 1, size: 20 })
  assert.deepEqual(buildOperationLogPagePayload(null, null), { current: 1, size: 20 })
})

test('时间范围转为 startTime / endTime，支持只填一端', () => {
  const range = ['2026-12-01 00:00:00', '2026-12-18 23:59:59']
  const payload = buildOperationLogPagePayload(
    { ...createEmptyOperationLogFilters(), timeRange: range },
    { current: 2, size: 50 },
  )
  assert.equal(payload.startTime, '2026-12-01 00:00:00')
  assert.equal(payload.endTime, '2026-12-18 23:59:59')
  assert.equal(payload.current, 2)
  assert.equal(payload.size, 50)

  const startOnly = buildOperationLogPagePayload({ timeRange: ['2026-12-01 00:00:00', ''] })
  assert.equal(startOnly.startTime, '2026-12-01 00:00:00')
  assert.equal('endTime' in startOnly, false)

  const endOnly = buildOperationLogPagePayload({ timeRange: [null, '2026-12-18 23:59:59'] })
  assert.equal('startTime' in endOnly, false)
  assert.equal(endOnly.endTime, '2026-12-18 23:59:59')

  // 不修改调用方传入的时间数组。
  assert.deepEqual(range, ['2026-12-01 00:00:00', '2026-12-18 23:59:59'])
})

test('空值、空串与纯空白字段不会出现在请求体中', () => {
  const payload = buildOperationLogPagePayload({
    timeRange: ['  ', null],
    userId: '',
    clientType: '  ',
    onlyFailed: false,
    requestName: '   ',
    httpMethod: '',
    httpStatus: '',
    businessErrorCode: '   ',
    traceId: '',
    requestPath: '\t ',
  }, { current: 1, size: 20 })
  assert.deepEqual(payload, { current: 1, size: 20 })
})

test('文本条件去除首尾空白，精确字段原样传给后端', () => {
  const payload = buildOperationLogPagePayload({
    requestName: '  查询情侣空间  ',
    businessErrorCode: '  AUTH_401  ',
    traceId: '  trace-abc-123  ',
    requestPath: '  /admin/space/list  ',
  })
  assert.equal(payload.requestName, '查询情侣空间')
  assert.equal(payload.businessErrorCode, 'AUTH_401')
  assert.equal(payload.traceId, 'trace-abc-123')
  assert.equal(payload.requestPath, '/admin/space/list')
})

test('用户 ID 与状态码按数字处理，0 不被吞掉，非法值忽略', () => {
  const payload = buildOperationLogPagePayload({
    userId: ' 42 ',
    httpStatus: 200,
  })
  assert.strictEqual(payload.userId, 42)
  assert.strictEqual(payload.httpStatus, 200)

  const zero = buildOperationLogPagePayload({ userId: 0, httpStatus: '0' })
  assert.strictEqual(zero.userId, 0)
  assert.strictEqual(zero.httpStatus, 0)

  const invalid = buildOperationLogPagePayload({
    userId: 'abc',
    httpStatus: Number.NaN,
  })
  assert.equal('userId' in invalid, false)
  assert.equal('httpStatus' in invalid, false)
  assert.equal(toOptionalNumber(Number.POSITIVE_INFINITY), undefined)
  assert.equal(toOptionalNumber('12px'), undefined)
  assert.equal(toOptionalNumber(null), undefined)
  assert.equal(toOptionalNumber('  7 '), 7)
})

test('请求端只接受 Web 端与微信小程序端（去空白、转小写），旧 httpMethod 条件不再发送', () => {
  const payload = buildOperationLogPagePayload({
    clientType: '  MINIPROGRAM ',
    httpMethod: '  post ',
  })
  assert.equal(payload.clientType, 'miniprogram')
  assert.equal('httpMethod' in payload, false)

  assert.equal(normalizeClientType(' Web '), 'web')
  assert.equal(normalizeClientType('miniprogram'), 'miniprogram')
  assert.equal(normalizeClientType('unknown'), '')
  assert.equal(normalizeClientType('admin'), '')
  assert.equal(normalizeClientType('ios'), '')
  assert.equal(normalizeClientType(''), '')
  assert.equal(normalizeClientType(null), '')

  const invalid = buildOperationLogPagePayload({ clientType: 'ios', httpMethod: '   ' })
  assert.equal('clientType' in invalid, false)
  assert.equal('httpMethod' in invalid, false)
  // 手工传入管理控制台/未知请求端值时不向后端发送该筛选（后端也不会返回管理控制台日志）。
  assert.equal('clientType' in buildOperationLogPagePayload({ clientType: 'admin' }), false)
  assert.equal('clientType' in buildOperationLogPagePayload({ clientType: 'unknown' }), false)
})

test('只看请求失败与请求名称：onlyFailed 仅布尔 true 发送，requestName 去空白后发送', () => {
  const failedOnly = buildOperationLogPagePayload({ onlyFailed: true, requestName: ' 登录 ' })
  assert.strictEqual(failedOnly.onlyFailed, true)
  assert.strictEqual(failedOnly.requestName, '登录')

  // 假值、字符串 'true'、数字 1 等非布尔 true 均不发送 onlyFailed。
  for (const onlyFailed of [false, null, undefined, '', 0, 1, 'true']) {
    const payload = buildOperationLogPagePayload({ onlyFailed })
    assert.equal('onlyFailed' in payload, false, `onlyFailed=${String(onlyFailed)} 不应发送`)
  }

  const blankName = buildOperationLogPagePayload({ requestName: '  \t ' })
  assert.equal('requestName' in blankName, false)
})

test('页码与每页条数归一化：默认 20、最大 100', () => {
  assert.equal(DEFAULT_PAGE_SIZE, 20)
  assert.equal(MAX_PAGE_SIZE, 100)
  assert.equal(normalizePageNumber(undefined), 1)
  assert.equal(normalizePageNumber(0), 1)
  assert.equal(normalizePageNumber(-3), 1)
  assert.equal(normalizePageNumber('3'), 3)
  assert.equal(normalizePageNumber('abc'), 1)
  assert.equal(normalizePageNumber(2.9), 2)

  assert.equal(normalizePageSize(undefined), 20)
  assert.equal(normalizePageSize(0), 20)
  assert.equal(normalizePageSize(-10), 20)
  assert.equal(normalizePageSize(30), 30)
  assert.equal(normalizePageSize(100), 100)
  assert.equal(normalizePageSize(500), 100)
  assert.equal(normalizePageSize('50'), 50)

  const payload = buildOperationLogPagePayload({}, { current: '0', size: 999 })
  assert.deepEqual(payload, { current: 1, size: 100 })
})

test('重置构造每次返回独立的空条件对象', () => {
  const first = createEmptyOperationLogFilters()
  const second = createEmptyOperationLogFilters()
  assert.deepEqual(first, {
    timeRange: null,
    userId: null,
    clientType: null,
    onlyFailed: false,
    requestName: '',
    httpStatus: null,
    businessErrorCode: '',
    traceId: '',
    requestPath: '',
  })
  assert.notEqual(first, second)

  // 模拟页面 Object.assign 重置：原对象被清空，另一个空条件对象不受影响。
  const pageFilters = { ...first, userId: 12, onlyFailed: true, requestName: '登录', requestPath: '/x', timeRange: ['a', 'b'] }
  Object.assign(pageFilters, createEmptyOperationLogFilters())
  assert.deepEqual(pageFilters, second)
  second.userId = 99
  assert.equal(first.userId, null)
  assert.equal(pageFilters.userId, null)
})

test('请求端标签映射与标签配色：筛选项仅保留 Web 端与微信小程序端', () => {
  assert.equal(clientTypeLabel('web'), 'Web端')
  assert.equal(clientTypeLabel('miniprogram'), '微信小程序端')
  assert.equal(clientTypeLabel('unknown'), '未知')
  assert.equal(clientTypeLabel('other'), '未知')
  assert.equal(clientTypeLabel(''), '未知')
  assert.equal(clientTypeLabel(null), '未知')
  assert.deepEqual(CLIENT_TYPE_OPTIONS.map(item => [item.value, item.label]), [
    ['web', 'Web端'],
    ['miniprogram', '微信小程序端'],
  ])
  assert.equal(CLIENT_TYPE_OPTIONS.some(item => item.value === 'unknown'), false)
  assert.equal(CLIENT_TYPE_OPTIONS.some(item => item.value === 'admin'), false)
  assert.match(clientTypeBadgeClass('web'), /bg-sky-50/)
  assert.match(clientTypeBadgeClass('miniprogram'), /bg-emerald-50/)
  assert.match(clientTypeBadgeClass(undefined), /bg-slate-100/)
})

test('具体请求名称按接口定义与 request_path / http_method 生成', () => {
  assert.equal(resolveRequestName('/gallery/spaces', 'POST'), '恋爱广场公开空间分页')
  assert.equal(resolveRequestName('/gallery/switch', 'POST'), '查询恋爱广场开关')
  assert.equal(resolveRequestName('  /space/review/status ', 'get'), '查看空间公开审核状态')
  assert.equal(resolveRequestName('/api/photo/page/', ' post '), '前台分页查询相册照片')
  assert.equal(resolveRequestName('/story/manage/node/global-order', 'POST'), '批量调整全部故事全局顺序')
  assert.equal(resolveRequestName('/unknown/path', 'POST'), '未知接口（POST /unknown/path）')
  assert.equal(resolveRequestName('', 'POST'), '-')
  assert.equal(resolveRequestName(null, null), '-')

  // 列表行/详情行优先展示后端返回的 requestName，缺失时按路径与方法兜底。
  assert.equal(operationLogRequestName({ requestName: ' 后端名称 ', requestPath: '/gallery/spaces', httpMethod: 'POST' }), '后端名称')
  assert.equal(operationLogRequestName({ requestPath: '/space/status', httpMethod: 'POST' }), '查看当前空间状态')
  assert.equal(operationLogRequestName(null), '-')
  assert.ok(REQUEST_NAME_MAP['POST /gallery/spaces'])
  assert.ok(REQUEST_NAME_MAP['POST /gallery/switch'])
})

test('上报数据请求判定与后端排除口径一致', () => {
  assert.deepEqual(REPORTING_PATH_PREFIXES, ['/analytics', '/api/analytics'])
  assert.equal(isReportingRequest('/analytics/page-view'), true)
  assert.equal(isReportingRequest('/api/analytics/page-view'), true)
  assert.equal(isReportingRequest('/analytics/page-view/'), true)
  assert.equal(isReportingRequest('/analytics'), true)
  assert.equal(isReportingRequest('/api/analytics'), true)
  assert.equal(isReportingRequest('/analytics/page-view?from=home'), true)
  assert.equal(isReportingRequest('/space/status'), false)
  assert.equal(isReportingRequest('/gallery/spaces'), false)
  assert.equal(isReportingRequest('/analytics-dashboard'), false)
  assert.equal(isReportingRequest(''), false)
  assert.equal(isReportingRequest(null), false)
  // 名称映射仍保留既有接口名，但上报请求不会在列表中展示。
  assert.equal(resolveRequestName('/analytics/page-view', 'POST'), '上报页面浏览')
})

test('请求方法标签为空时显示短横线', () => {
  assert.equal(httpMethodLabel('get'), 'GET')
  assert.equal(httpMethodLabel(' Delete '), 'DELETE')
  assert.equal(httpMethodLabel(''), '-')
  assert.equal(httpMethodLabel(null), '-')
})

test('状态码成功/失败配色与耗时文案', () => {
  assert.match(httpStatusBadgeClass(200), /emerald/)
  assert.match(httpStatusBadgeClass(302), /emerald/)
  assert.match(httpStatusBadgeClass(400), /rose/)
  assert.match(httpStatusBadgeClass(500), /rose/)
  assert.match(httpStatusBadgeClass(null), /slate/)
  assert.equal(httpStatusBadgeClass(undefined), httpStatusBadgeClass(null))

  assert.equal(formatDurationMs(0), '0 ms')
  assert.equal(formatDurationMs(158), '158 ms')
  assert.equal(formatDurationMs('32'), '32 ms')
  assert.equal(formatDurationMs(null), '-')
  assert.equal(formatDurationMs('abc'), '-')
})

test('统一请求失败口径：状态码异常、业务错误码或异常摘要非空均视为失败', () => {
  assert.equal(isOperationLogFailed({ httpStatus: 200, businessErrorCode: '', exceptionSummary: '' }), false)
  assert.equal(isOperationLogFailed({ httpStatus: 204, businessErrorCode: null, exceptionSummary: null }), false)
  assert.equal(isOperationLogFailed({ httpStatus: 302, businessErrorCode: '  ', exceptionSummary: '  ' }), false)
  // HTTP 200 但存在业务错误码或异常摘要，同样判定为失败。
  assert.equal(isOperationLogFailed({ httpStatus: 200, businessErrorCode: ' 50012 ', exceptionSummary: '' }), true)
  assert.equal(isOperationLogFailed({ httpStatus: 200, businessErrorCode: '', exceptionSummary: ' 超时 ' }), true)
  assert.equal(isOperationLogFailed({ httpStatus: 200, businessErrorCode: 'BIZ_ERROR', exceptionSummary: '异常' }), true)
  // 状态码不在 200-399（含缺失/未知）视为失败。
  assert.equal(isOperationLogFailed({ httpStatus: 199 }), true)
  assert.equal(isOperationLogFailed({ httpStatus: 400 }), true)
  assert.equal(isOperationLogFailed({ httpStatus: 500 }), true)
  assert.equal(isOperationLogFailed({ httpStatus: 0 }), true)
  assert.equal(isOperationLogFailed({}), true)
  assert.equal(isOperationLogFailed(null), true)

  assert.match(operationLogStatusBadgeClass({ httpStatus: 200, businessErrorCode: '', exceptionSummary: '' }), /emerald/)
  assert.match(operationLogStatusBadgeClass({ httpStatus: 200, businessErrorCode: 'BIZ', exceptionSummary: '' }), /rose/)
  assert.match(operationLogStatusBadgeClass({ httpStatus: 500 }), /rose/)
})

test('普通展示文案去空白兜底为短横线，正文只读原样保留', () => {
  assert.equal(formatTextOrDash('  hello '), 'hello')
  assert.equal(formatTextOrDash(''), '-')
  assert.equal(formatTextOrDash(null), '-')
  assert.equal(formatTextOrDash(0), '0')

  // 正文不 trim、不解析、不二次脱敏：存储值是什么就展示什么。
  const stored = '  {"token":"[REDACTED]","note":"原始截断文本…"}\n'
  assert.equal(rawTextOrDash(stored), stored)
  assert.equal(rawTextOrDash('  [REDACTED]  '), '  [REDACTED]  ')
  assert.equal(rawTextOrDash(''), '-')
  assert.equal(rawTextOrDash(null), '-')
  assert.equal(rawTextOrDash(undefined), '-')
})

test('日志用户主副文案：昵称、用户 ID、恋语 ID 缺失时分别兜底', () => {
  assert.equal(formatUserPrimary({ userDisplayName: ' 管理员 ', userId: 7 }), '管理员（ID 7）')
  assert.equal(formatUserPrimary({ userId: 7 }), '用户 #7')
  assert.equal(formatUserPrimary({ userDisplayName: '  ' }), '-')
  assert.equal(formatUserPrimary(null), '-')

  assert.equal(formatUserMeta({ userDisplayName: '管理员', userId: 7, userAmourId: 'AM-01' }), '恋语 ID AM-01')
  assert.equal(formatUserMeta({ userId: 7, userAmourId: '' }), 'ID 7')
  assert.equal(formatUserMeta({ userAmourId: ' AM-01 ' }), '恋语 ID AM-01')
  assert.equal(formatUserMeta({}), '-')
})
