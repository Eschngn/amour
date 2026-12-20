import api from '@/axios'

/**
 * 管理台操作日志只读接口。
 *
 * 仅分页查询与查看单条详情，不提供写入、更新、删除能力；
 * 管理员登录态与 admin:audit:query 权限由 @/axios 的 Authorization 头与后端统一校验。
 * 结果范围由后端限定为 Web 端与微信小程序端请求，管理控制台请求在列表与详情中均不返回。
 */

/** 分页查询操作日志（请求体字段见 buildOperationLogPagePayload）。 */
export function fetchAdminOperationLogPage(payload) {
  return api.post('/admin/operation-log/list', payload)
}

/** 按记录 ID 查询单条操作日志详情。 */
export function fetchAdminOperationLogDetail(payload) {
  return api.post('/admin/operation-log/detail', payload)
}
