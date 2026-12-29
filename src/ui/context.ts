import { slugify } from '../core/boards'
import { config, THEMES } from '../core/config'
import { npubToHex } from '../core/keys'
import { chooseLook, chosenLook, LOOKS, type Look, type Settings, settings, updateSettings } from '../core/store'
import { isFramed } from '../core/wallet'

const q = new URLSearchParams(globalThis.location?.search ?? '')
const embed = q.get('embed') === '1'

/** Accent colour of the embedding page with a readable text colour. */
export function accentOf(value: string | null): { colour: string; on: string } | null {
  const m = /^#?([0-9a-f]{6})$/i.exec(value ?? '')
  if (!m) return null
  const [r, g, b] = [0, 2, 4].map((i) => {
    const c = parseInt(m[1]!.slice(i, i + 2), 16) / 255
    return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4
  }) as [number, number, number]
  const light = 0.2126 * r + 0.7152 * g + 0.0722 * b
  return { colour: `#${m[1]!.toLowerCase()}`, on: light > 0.179 ? '#111111' : '#ffffff' }
}

/** Options from the URL, set by the embedding page. */
export const ctx = {
  embed,
  demo: config.demoOnly || q.get('demo') === '1',
  board: slugify(q.get('board') ?? '') || null,
  layout: q.get('layout') === 'list' ? ('list' as const) : ('board' as const),
  theme: THEMES.find((x) => x === q.get('theme')) ?? (embed ? null : chosenLook()) ?? config.theme,
  accent: accentOf(q.get('accent')),
  names: q.get('names') === '1',
  // Ignored in plain links. Otherwise a stranger could share a link that hides notes.
  moderators: (embed && isFramed ? (q.get('mods') ?? '') : '')
    .split(',')
    .map(npubToHex)
    .filter((m): m is string => !!m)
    .slice(0, 20),
  lang: q.get('lang'),
  /** Guided demo, and the page to return to. */
  tour: q.get('tour') === '1',
  back: q.get('back') ?? '',
}

export const appBase = (): string => location.origin + location.pathname.replace(/[^/]*$/, '')
/** Address in the full app, outside of an iframe. */
export const fullUrl = (hash: string): string => `${appBase()}${ctx.demo ? '?demo=1' : ''}${hash}`
export const go = (hash: string): void => {
  location.hash = hash
}

/** True for the two themes that can be switched at runtime. */
export const isModern = (): boolean => LOOKS.some((x) => x === ctx.theme)

export const cssVar = (name: string): string => getComputedStyle(document.documentElement).getPropertyValue(name).trim()

/** Colours of the categories, empty in black and white. */
export const noteColours = (): string[] =>
  ctx.theme === 'bright' ? ['--offer', '--seek', '--ride', '--misc'].map(cssVar) : []

export const wordmarkOf = (): string => (isModern() ? `wordmark-${ctx.theme}.svg` : 'wordmark.svg')

/**
 * Applies theme and brightness to the page. Canvas and SVG code listens for
 * `pinwall:look` to redraw.
 */
export function dress(): void {
  const { dataset } = document.documentElement
  dataset.theme = ctx.theme
  if (isModern()) dataset.lights = settings().lights
  document.dispatchEvent(new CustomEvent('pinwall:look'))
}
export function wear(look: Look): void {
  ctx.theme = look
  chooseLook(look)
  dress()
}
export function setLights(lights: Settings['lights']): void {
  updateSettings({ lights })
  dress()
}
