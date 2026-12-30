import { nip19 } from 'nostr-tools'
import qrcode from 'qrcode-generator'
import { config, safeHttpUrl } from '../core/config'
import { t } from '../core/i18n'
import { hueFor } from '../core/keys'
import type { Verdict } from '../core/moderation'
import { h, icon } from './dom'

/** The key decides the colour. */
export const avatar = (pubkey: string): HTMLElement =>
  h('span', { class: 'marble', 'aria-hidden': 'true', style: { '--hue': String(hueFor(pubkey)) } })

const LINK = /(https?:\/\/[^\s<>"']+|nostr:n(?:pub|profile|event|ote|addr)1[02-9ac-hj-np-z]+)/g
const IMAGE = /\.(?:jpe?g|png|webp|gif|avif)(?:\?.*)?$/i

/** Some photo servers put the key of the uploader in front of their name. */
const shortHost = (hostname: string): string => hostname.replace(/^npub1[a-z0-9]{58}\./, '')

/** Images the reader has asked for. They stay visible when a note is drawn again. */
const opened = new Set<string>()
export const rememberOpened = (url: string): void => void opened.add(url)

const photo = (url: string): HTMLElement =>
  h('img', { src: url, alt: '', class: 'photo', referrerpolicy: 'no-referrer', loading: 'lazy' })

/** Turns links into nodes. Images load on request only, because they reveal the reader's IP. */
export function richText(text: string, images = false): (Node | string)[] {
  const out: (Node | string)[] = []
  for (const part of text.split(LINK)) {
    if (!part) continue
    if (part.startsWith('nostr:')) {
      out.push(h('span', { class: 'mention' }, `${part.slice(6, 18)}…`))
      continue
    }
    const trail = /^https?:/.test(part) ? (/[.,;:!?)\]]+$/.exec(part)?.[0] ?? '') : ''
    const raw = trail ? part.slice(0, -trail.length) : part
    const url = /^https?:\/\//.test(raw) ? safeHttpUrl(raw) : ''
    if (!url) {
      out.push(part)
      continue
    }
    const { hostname, pathname } = new URL(url)
    const picture = config.loadImages && !config.demoOnly && url.startsWith('https:') && IMAGE.test(url)
    if (picture && !images) {
      out.push(h('span', { class: 'photo-tag' }, icon('camera'), t('photo')))
    } else if (picture) {
      const holder = h(
        'button',
        {
          type: 'button',
          class: 'btn quiet small',
          onclick: () => {
            opened.add(url)
            holder.replaceWith(photo(url))
          },
        },
        t('showImage', { host: shortHost(hostname) }),
      )
      out.push(opened.has(url) ? photo(url) : holder)
    } else {
      const path = pathname.length > 1 ? (pathname.length > 18 ? `${pathname.slice(0, 16)}…` : pathname) : ''
      out.push(
        h('a', { href: url, target: '_blank', rel: 'noopener noreferrer nofollow ugc' }, shortHost(hostname) + path),
      )
    }
    if (trail) out.push(trail)
  }
  return out
}

export function qr(text: string, label: string): SVGSVGElement {
  const code = qrcode(0, text.length > 600 ? 'L' : 'M')
  code.addData(text)
  code.make()
  const n = code.getModuleCount()
  let d = ''
  for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) if (code.isDark(y, x)) d += `M${x} ${y}h1v1h-1z`
  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg')
  svg.setAttribute('viewBox', `-4 -4 ${n + 8} ${n + 8}`)
  svg.setAttribute('role', 'img')
  svg.setAttribute('aria-label', label)
  svg.setAttribute('class', 'qr')
  svg.setAttribute('shape-rendering', 'crispEdges')
  const part = (name: string, attrs: Record<string, string>) => {
    const el = document.createElementNS('http://www.w3.org/2000/svg', name)
    for (const [k, v] of Object.entries(attrs)) el.setAttribute(k, v)
    svg.append(el)
  }
  part('rect', { x: '-4', y: '-4', width: String(n + 8), height: String(n + 8), fill: '#fff' })
  part('path', { d, fill: '#140522' })
  return svg
}

export const noteCode = (id: string): string => nip19.noteEncode(id)
export function noteId(code: string): string | null {
  try {
    const d = nip19.decode(code)
    if (d.type === 'note') return d.data
    if (d.type === 'nevent') return d.data.id
  } catch {
    /* not a valid reference */
  }
  return null
}

export const field = (label: string, control: HTMLElement, hint?: string | Node): HTMLElement =>
  h(
    'label',
    { class: 'field' },
    h('span', { class: 'label' }, label),
    control,
    hint ? h('span', { class: 'hint' }, hint) : null,
  )

export const iconButton = (
  name: Parameters<typeof icon>[0],
  label: string,
  onclick: () => void,
  cls = 'round',
): HTMLButtonElement =>
  h('button', { type: 'button', class: cls, 'aria-label': label, title: label, onclick }, icon(name))

export const backLink = (href: string): HTMLElement =>
  h('a', { class: 'back', href }, icon('back'), t(href === '#/' ? 'home' : 'back'))

const REASONS = ['spam', 'profanity', 'illegal', 'nudity'] as const
const reasonText = (reason: string): string => t(`reason_${REASONS.find((r) => r === reason) ?? 'other'}`)

/**
 * Explains to moderators and authors why a note is hidden. Everybody else does
 * not see it at all.
 */
export function verdictText(verdict: Verdict, mine: boolean): string {
  const { hiddenBy, reports, reason } = verdict
  if (!hiddenBy) return reports && !mine ? t('reportsFor', { n: reports }) : ''
  const what = t(hiddenBy === 'moderator' ? 'hiddenByModerator' : 'hiddenByReports', {
    n: reports,
    reason: reasonText(reason),
  })
  return mine && config.contact ? `${what} ${t('hiddenAppeal', { contact: config.contact })}` : what
}
