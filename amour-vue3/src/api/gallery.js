import api from '@/axios'

/**
 * 查询恋爱广场模块总开关。
 *
 * 匿名可访问，返回 { enabled }；服务端配置缺失或查询异常时默认返回开启。
 * 调用方请求失败时应按开启兜底，避免开关接口异常导致整个广场不可用。
 *
 * @returns {Promise<import('axios').AxiosResponse>}
 */
export function fetchPlazaSwitch() {
  return api.post('/gallery/switch', {})
}

/**
 * 恋爱广场公开空间分页。
 *
 * @param {{ current?: number, size?: number }} params
 * @returns {Promise<import('axios').AxiosResponse>}
 */
export function fetchPublicSpaces(params = {}) {
  const query = params || {}
  return api.post('/gallery/spaces', {
    current: query.current ?? 1,
    size: query.size ?? 10,
  })
}

/**
 * 恋爱广场公开空间详情。
 *
 * @param {number|string} spaceId
 * @returns {Promise<import('axios').AxiosResponse>}
 */
export function fetchPublicSpaceDetail(spaceId) {
  return api.post('/gallery/space/detail', { spaceId })
}

/**
 * 恋爱广场公开故事详情，按需加载完整正文。
 *
 * @param {number|string} spaceId
 * @param {number|string} storyId
 * @returns {Promise<import('axios').AxiosResponse>}
 */
export function fetchPublicStoryDetail(spaceId, storyId) {
  return api.post('/gallery/space/story/detail', { spaceId, storyId })
}
