import { type Event, type EventTemplate, getEventHash, nip13 } from 'nostr-tools'
import { APP_TAG, boardTag, slugFromTag } from './boards'
import { config } from './config'
import { geohashLadder } from './geo'
import { dateTime } from './i18n'
import { isHex64 } from './keys'
import { APPROVED, LABEL_SPACE } from './moderation'
import type { Photo } from './photos'
import { ContactError, clean, guardSecret, holdsContact, maskContacts } from './text'

export const CATEGORIES = ['offer', 'seek', 'ride', 'misc'] as const
export type Category = (typeof CATEGORIES)[number]

export interface Ride {
  from: string
  to: string
  at: number | null
}

export interface ZapTarget {
  pubkey: string
  relay: string
  weight: number
}

export interface Pin {
  id: string
  pubkey: string
  createdAt: number
  text: string
  category: Category
  board: string | null
  geohash: string | null
  price: number | null
  ride: Ride | null
  expires: number | null
  event: Event
}

export interface PinDraft {
  text: string
  category: Category
  board: string | null
  geohash?: string | null
  price?: number | null
  ride?: Ride | null
  /** Seconds from now. null: no expiry. */
  ttl?: number | null
  photo?: Photo | null
  split: ZapTarget[]
}

export const MAX_TEXT = 1000
/** Longer texts from other apps are cut first. Running the patterns over a huge one would freeze the page. */
export const MAX_SHOWN = 4000
const TRAILING_TAG = /(?:^|\s)#pinwall\w{0,80}$/i

export const now = (): number => Math.floor(Date.now() / 1000)
const tag = (e: { tags: string[][] }, name: string) => e.tags.find((t) => t[0] === name)

/** Notes from other apps may contain contact data that our own form refuses. */
export const publicText = (text: string): string => (config.hideContacts ? maskContacts(text) : text)

export function guardPublic(...texts: (string | undefined)[]): void {
  guardSecret(...texts)
  if (config.hideContacts && texts.some((t) => t && holdsContact(t))) throw new ContactError()
}

/** The text without the board hashtags at its end. */
export function plainText(content: string): string {
  let text = clean(content.slice(0, MAX_SHOWN)).trimEnd()
  for (let m = TRAILING_TAG.exec(text); m; m = TRAILING_TAG.exec(text)) text = text.slice(0, m.index).trimEnd()
  return publicText(text.trimStart())
}

const isCategory = (v: unknown): v is Category => CATEGORIES.includes(v as Category)

/** Zap splits as in NIP-57, appendix G. No split means no tag at all. */
export const splitTags = (split: ZapTarget[]): string[][] =>
  split.length > 1 ? split.map((s) => ['zap', s.pubkey, s.relay, String(s.weight)]) : []

/** Address, hash and size of a photo (NIP-92). */
export const photoTag = (photo: Photo): string[] => [
  'imeta',
  `url ${photo.url}`,
  'm image/jpeg',
  `x ${photo.sha256}`,
  `dim ${photo.width}x${photo.height}`,
]

/** Hashes of the photos that were uploaded with a note. */
export const photosOf = (e: Event): string[] =>
  e.tags
    .filter((t) => t[0] === 'imeta')
    .map((t) => t.find((x) => x.startsWith('x '))?.slice(2))
    .filter(isHex64)

export const rideLine = (ride: Ride): string => `${ride.from} → ${ride.to}${ride.at ? `, ${dateTime(ride.at)}` : ''}`

export function buildPin(draft: PinDraft): EventTemplate {
  guardPublic(draft.text, draft.ride?.from, draft.ride?.to)
  const created_at = now()
  const text = draft.text.trim().slice(0, MAX_TEXT)
  const ride = draft.category === 'ride' && draft.ride?.from && draft.ride.to ? draft.ride : null
  const tags: string[][] = [['t', APP_TAG]]
  if (draft.board) tags.push(['t', boardTag(draft.board)])
  for (const g of geohashLadder(draft.geohash ?? '')) tags.push(['g', g])
  tags.push(['category', draft.category])
  if (ride) tags.push(['ride', ride.from, ride.to, ride.at ? String(ride.at) : ''])
  if (draft.price && draft.price > 0) tags.push(['price', String(Math.round(draft.price)), 'SAT'])
  if (draft.ttl) tags.push(['expiration', String(created_at + draft.ttl)])
  if (draft.photo) tags.push(photoTag(draft.photo))
  tags.push(...splitTags(draft.split), ['client', 'Pinwall'])
  // Readable text first, so the note makes sense in other Nostr apps too.
  const parts = [
    ride ? rideLine(ride) : '',
    text,
    draft.photo?.url ?? '',
    `#${draft.board ? boardTag(draft.board) : APP_TAG}`,
  ]
  return { kind: 1, created_at, tags, content: parts.filter(Boolean).join('\n\n') }
}

/** True for answers to another note (NIP-10), which never hang on the wall. */
export const isReply = (e: Event): boolean => e.tags.some((t) => t[0] === 'e' && t[3] !== 'mention')

/** When an event expires (NIP-40), or 0. */
export const expiryOf = (e: Event): number => {
  const until = Number(tag(e, 'expiration')?.[1])
  return Number.isFinite(until) && until > 0 ? until : 0
}
export const isExpired = (e: Event, at = now()): boolean => expiryOf(e) > 0 && expiryOf(e) <= at

/** The note an answer belongs to (NIP-10, with and without markers). */
export function rootOf(e: Event): string | null {
  const refs = e.tags.filter((t) => t[0] === 'e' && t[3] !== 'mention' && isHex64(t[1]))
  return (refs.find((t) => t[3] === 'root') ?? refs[0])?.[1] ?? null
}

/**
 * Nostr began in 2020; anything older is forged and can crash date formatting.
 * A timestamp in the future would keep a note at the top for good.
 */
export const isPlausible = (e: Event, at = now()): boolean =>
  Number.isInteger(e.created_at) && e.created_at > 1577836800 && e.created_at <= at + 900

/** Notes with a content warning (NIP-36) are left out, because the board cannot blur them. */
export const isSensitive = (e: Event): boolean => e.tags.some((t) => t[0] === 'content-warning')

export const isTooOld = (e: Event, at = now()): boolean =>
  config.maxAgeDays > 0 && e.created_at < at - config.maxAgeDays * 86400

export function parsePin(e: Event, at = now()): Pin | null {
  if (e.kind !== 1 || !isPlausible(e, at) || isReply(e) || isExpired(e, at) || isSensitive(e) || isTooOld(e, at))
    return null
  const tags = e.tags.filter((t) => t[0] === 't').map((t) => (t[1] ?? '').toLowerCase())
  const board = tags.map(slugFromTag).find((s): s is string => !!s) ?? null
  if (!board && !tags.includes(APP_TAG)) return null

  let text = plainText(e.content)
  let ride: Ride | null = null
  const r = tag(e, 'ride')
  if (r?.[1] && r[2]) {
    const when = Number(r[3])
    const [from, to] = [r[1], r[2]].map((x) => publicText(clean(x.slice(0, 80))).trim()) as [string, string]
    ride = !from || !to ? null : { from, to, at: Number.isFinite(when) && when > 0 && when < 1e11 ? when : null }
    const [first, ...rest] = text.split('\n')
    if (ride && first?.includes(from) && first.includes(to) && first.includes('→')) text = rest.join('\n').trim()
  }
  if (!text && !ride) return null

  const p = tag(e, 'price')
  const price = p?.[2]?.toUpperCase() === 'SAT' ? Math.round(Number(p[1])) : NaN
  const c = tag(e, 'category')?.[1]
  const g = e.tags.filter((t) => t[0] === 'g' && /^[0-9bcdefghjkmnp-z]{3,12}$/.test(t[1] ?? '')).map((t) => t[1]!)
  const until = expiryOf(e)
  return {
    id: e.id,
    pubkey: e.pubkey,
    createdAt: Math.min(e.created_at, at),
    text,
    category: isCategory(c) ? c : ride ? 'ride' : 'misc',
    board,
    geohash: g.sort((a, b) => b.length - a.length)[0] ?? null,
    price: Number.isFinite(price) && price > 0 && price <= 1e9 ? price : null,
    ride,
    expires: until > 0 && until < 1e11 ? until : null,
    event: e,
  }
}

/** Who gets a zap on this note, in shares. Falls back to the author. */
export function zapTargets(e: Event): ZapTarget[] {
  const seen = new Set<string>()
  const all = e.tags.filter((t) => t[0] === 'zap' && isHex64(t[1]) && !seen.has(t[1]!) && seen.add(t[1]!)).slice(0, 5)
  const weighted = all.some((t) => t[3] !== undefined && t[3] !== '')
  const targets = all
    .map((t) => ({ pubkey: t[1]!, relay: t[2] ?? '', weight: weighted ? Number(t[3]) || 0 : 1 }))
    .filter((t) => t.weight > 0 && Number.isFinite(t.weight))
  return targets.length ? targets : [{ pubkey: e.pubkey, relay: '', weight: 1 }]
}

/** Leading zero bits of an event id (NIP-13). */
export const workOf = (e: Event): number => nip13.getPow(e.id)

/**
 * Proof of work (NIP-13) against floods, set by minPow in config.js. A single
 * note takes a moment, thousands of them take hours.
 */
export async function mine(template: EventTemplate, pubkey: string, bits: number): Promise<EventTemplate> {
  if (bits <= 0) return template
  const nonce = ['nonce', '0', String(bits)]
  const tags = [...template.tags, nonce]
  const draft = { ...template, tags, pubkey }
  for (let n = 0; ; n++) {
    nonce[1] = String(n)
    if (nip13.getPow(getEventHash(draft)) >= bits) return { ...template, tags }
    if (n % 1000 === 999) await new Promise((r) => setTimeout(r))
  }
}

export function buildReply(root: Event, parent: Event, text: string, split: ZapTarget[], relay: string): EventTemplate {
  guardPublic(text)
  const tags: string[][] = [['e', root.id, relay, 'root', root.pubkey]]
  if (parent.id !== root.id) tags.push(['e', parent.id, relay, 'reply', parent.pubkey])
  // NIP-10: tag everybody who is already part of the thread.
  const heard = parent.tags.filter((t) => t[0] === 'p' && isHex64(t[1])).map((t) => t[1]!)
  for (const p of [...new Set([root.pubkey, parent.pubkey, ...heard])].slice(0, 30)) tags.push(['p', p])
  tags.push(...splitTags(split), ['client', 'Pinwall'])
  return { kind: 1, created_at: now(), tags, content: text.trim().slice(0, MAX_TEXT) }
}

export const buildRemoval = (id: string): EventTemplate => ({
  kind: 5,
  created_at: now(),
  tags: [
    ['e', id],
    ['k', '1'],
  ],
  content: '',
})

export type ReportReason = 'spam' | 'profanity' | 'illegal' | 'nudity' | 'other'
export const buildReport = (e: Pick<Event, 'id' | 'pubkey'>, reason: ReportReason): EventTemplate => ({
  kind: 1984,
  created_at: now(),
  tags: [
    ['e', e.id, reason],
    ['p', e.pubkey],
  ],
  content: '',
})

/** A moderator lets a note stand, whatever others report (NIP-32). */
export const buildApproval = (e: Pick<Event, 'id' | 'pubkey'>): EventTemplate => ({
  kind: 1985,
  created_at: now(),
  tags: [
    ['L', LABEL_SPACE],
    ['l', APPROVED, LABEL_SPACE],
    ['e', e.id],
    ['p', e.pubkey],
  ],
  content: '',
})
