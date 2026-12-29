import { de, type TextKey } from '../locales/de'
import { en } from '../locales/en'
import { settings } from './store'

export type { TextKey }

export type Lang = 'de' | 'en'
let forced: Lang | null = null
export function forceLang(lang: string | null): void {
  forced = lang === 'de' || lang === 'en' ? lang : null
}
export function getLang(): Lang {
  const auto = (globalThis.navigator?.language ?? 'de').toLowerCase().startsWith('de') ? 'de' : 'en'
  return forced ?? settings().lang ?? auto
}
/** The browser's regional format if it matches the language of the app. */
export const locale = (): string => {
  const own = globalThis.navigator?.language ?? ''
  return own.toLowerCase().startsWith(getLang()) && own.includes('-') ? own : getLang() === 'de' ? 'de-DE' : 'en-GB'
}

const CURRENCIES: Record<string, string> = {
  GB: 'GBP',
  US: 'USD',
  CA: 'CAD',
  AU: 'AUD',
  CH: 'CHF',
  LI: 'CHF',
  JP: 'JPY',
}
/** Guessed from the region, with euros as the default. */
export const currency = (): string => CURRENCIES[locale().split('-').at(-1)?.toUpperCase() ?? ''] ?? 'EUR'

export function t(key: TextKey, vars: Record<string, string | number> = {}): string {
  const text: string = (getLang() === 'de' ? de : en)[key]
  return text.replace(/\{(\w+)\}/g, (_, name: string) => {
    const v = vars[name]
    return typeof v === 'number' ? fmt(v) : (v ?? '')
  })
}
export const fmt = (n: number): string => n.toLocaleString(locale(), { maximumFractionDigits: 1 })
export const money = (n: number): string =>
  n.toLocaleString(locale(), { style: 'currency', currency: currency(), maximumFractionDigits: n >= 100 ? 0 : 2 })

export function ago(unix: number): string {
  const s = Math.max(0, Date.now() / 1000 - unix)
  if (s < 60) return t('justNow')
  const f = new Intl.RelativeTimeFormat(locale(), { numeric: 'auto', style: 'short' })
  if (s < 3600) return f.format(-Math.floor(s / 60), 'minute')
  if (s < 86400) return f.format(-Math.floor(s / 3600), 'hour')
  if (s < 86400 * 7) return f.format(-Math.floor(s / 86400), 'day')
  return new Date(unix * 1000).toLocaleDateString(locale(), { day: 'numeric', month: 'short' })
}
export function dateTime(unix: number): string {
  const d = new Date(unix * 1000)
  const day = d.toLocaleDateString(locale(), { weekday: 'short', day: 'numeric', month: 'numeric' })
  const time = d.toLocaleTimeString(locale(), { hour: '2-digit', minute: '2-digit' })
  return getLang() === 'de' ? `${day} um ${time} Uhr` : `${day}, ${time}`
}
export const shortDate = (unix: number): string =>
  new Date(unix * 1000).toLocaleDateString(locale(), { day: 'numeric', month: 'short' })
