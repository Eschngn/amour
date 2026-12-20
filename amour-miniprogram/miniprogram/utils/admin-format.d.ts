/** utils/admin-format.js 的类型声明。 */

export const EMPTY_VALUE: string
export const ADMIN_CLIENT_TYPE_LABELS: Readonly<Record<string, string>>
export const ADMIN_PAGE_COPY: Readonly<{
  loading: string
  empty: string
  loadFailed: string
  forbidden: string
  sessionExpired: string
}>

export function normalizeAdminText(value: unknown): string
export function formatAdminText(value: unknown): string
export function formatAdminNumber(value: unknown, decimals?: number): string
export function formatAdminPercent(value: unknown, decimals?: number): string
export function formatAdminCountShort(value: unknown): string
export function formatAdminDurationMs(value: unknown): string
export function parseAdminDate(value: unknown): Date | null
export function formatAdminDate(value: unknown): string
export function formatAdminDateTime(value: unknown): string
export function formatAdminDateRange(startDate: unknown, endDate: unknown): string
export function adminChangeDirection(rate: unknown): 'up' | 'down' | 'flat' | 'none'
export function formatAdminChangeRate(rate: unknown): string
export function describeAdminComparison(
  rate: unknown,
  previousValue: unknown,
  unit?: string,
): { direction: string; tone: string; text: string; detail: string }
export function formatAdminClientType(clientType: unknown): string
export function formatAdminHttpMethod(method: unknown): string
export function isAdminSuccessHttpStatus(status: unknown): boolean
export function formatAdminTimezoneLabel(timezone: unknown): string
export function describeAdminError(error: unknown, fallback?: string): string

export const formatCount: typeof formatAdminNumber
export const formatPercentValue: typeof formatAdminPercent
export const formatTextOrDash: typeof formatAdminText
export const describeComparison: typeof describeAdminComparison
