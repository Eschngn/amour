/** utils/admin-access.js 的类型声明。 */
import type { AuthSession } from './auth'

export type AdminAccessLevel = 'admin'

export interface AdminEntry {
  readonly id: string
  readonly label: string
  readonly route: string
  readonly description: string
}

export const ADMIN_ENTRIES: readonly AdminEntry[]
export const ADMIN_ACCESS_LEVEL: AdminAccessLevel
export const ADMIN_REQUIRED_NOTICE: string
export const ADMIN_CONFIRMED_STATUSES: readonly string[]

export function normalizeAdminRoute(route: string | null | undefined): string
export function isPlatformAdmin(auth: Partial<AuthSession> | null | undefined): boolean
export function isAdminRoute(route: string | null | undefined): boolean
export function findAdminEntry(idOrRoute: string | null | undefined): AdminEntry | null
export function isConfirmedSessionStatus(status: string | null | undefined): boolean
export function hasAdminAccess(status: string | null | undefined, auth: Partial<AuthSession> | null | undefined): boolean
