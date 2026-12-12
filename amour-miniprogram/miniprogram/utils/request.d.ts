export class ApiError extends Error {
  statusCode: number
  errorCode: string
  /** 该错误对应的接口地址，便于排查环境配置 */
  baseUrl?: string
  /** 连接失败时记录实际尝试过的地址 */
  attempts?: string[]
  isNetworkError?: boolean
  /** 仅开发版：已尝试地址 + 排查清单，帮助定位真机连不上后端的问题 */
  devHint?: string
}

export function post<T>(path: string, data?: WechatMiniprogram.IAnyObject): Promise<T>
export function uploadFile<T>(path: string, filePath: string, name?: string): Promise<T>
export function getApiBaseUrl(): string
export function getApiBaseUrlCandidates(): string[]
/** 清空探活缓存：清缓存 / 换网络后由调试入口手动触发 */
export function resetProbedBaseUrl(): void
