/** utils/plaza-switch.js 的类型声明。 */

export const PLAZA_SWITCH_CACHE_MS: number

export type PlazaSwitchFetcher = () => Promise<{ enabled?: boolean } | unknown>

export interface EnsurePlazaSwitchOptions {
  force?: boolean
  fetcher?: PlazaSwitchFetcher
}

export function normalizePlazaSwitchEnabled(data: unknown): boolean
export function ensurePlazaSwitch(options?: EnsurePlazaSwitchOptions): Promise<boolean>
export function getPlazaSwitchEnabled(): boolean
export function isPlazaSwitchLoaded(): boolean
export function resolvePublicFallbackRoute(): string
export function invalidatePlazaSwitchCache(): void
export function setPlazaSwitchEnabledForTests(enabled: boolean): void
