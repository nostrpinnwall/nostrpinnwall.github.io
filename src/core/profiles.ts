import type { Event, EventTemplate } from 'nostr-tools'
import { config, isPublicRelay } from './config'
import { getLang } from './i18n'
import { isFreshKey, type Signer } from './identity'
import { aliasFor, hexToNpub } from './keys'
import { net } from './net'
import { guardPublic, now, publicText } from './pins'
import { load, save } from './store'
import { clean, guardSecret, skeleton } from './text'

export interface Profile {
  name: string
  lud16: string
  about: string
  createdAt: number
}

const known = new Map<string, Profile>()
const asked = new Set<string>()
let queue = new Set<string>()
let timer: ReturnType<typeof setTimeout> | undefined
const listeners = new Set<(pubkey: string) => void>()

export function onProfile(fn: (pubkey: string) => void): () => void {
  listeners.add(fn)
  return () => listeners.delete(fn)
}

export const isLightningAddress = (v: unknown): v is string =>
  typeof v === 'string' && /^[a-z0-9._+-]{1,64}@[a-z0-9-]+(\.[a-z0-9-]+)*(:\d{2,5})?$/i.test(v)

export function parseProfile(e: Event): Profile | null {
  if (e.kind !== 0) return null
  try {
    const raw: unknown = JSON.parse(e.content)
    if (!raw || typeof raw !== 'object') return null
    const j = raw as Record<string, unknown>
    const str = (v: unknown, max: number) =>
      typeof v === 'string'
        ? clean(v.slice(0, 1000))
            .replace(/\u200c|\u200d|[·•∙⋅‧・]/g, ' ')
            .replace(/\s+/g, ' ')
            .trim()
            .slice(0, max)
        : ''
    return {
      name: publicText(str(j.display_name, 40) || str(j.name, 40)),
      lud16: isLightningAddress(j.lud16) ? j.lud16.toLowerCase() : '',
      about: str(j.about, 200),
      createdAt: e.created_at,
    }
  } catch {
    return null
  }
}

/** Public keys by name skeleton, to spot names that look alike. */
const twins = new Map<string, Set<string>>()

function learn(e: Event): void {
  const p = parseProfile(e)
  if (!p || (known.get(e.pubkey)?.createdAt ?? -1) >= p.createdAt) return
  known.set(e.pubkey, p)
  const look = skeleton(p.name)
  if (look) twins.set(look, (twins.get(look) ?? new Set<string>()).add(e.pubkey))
  listeners.forEach((l) => l(e.pubkey))
}

/** Returns the cached profile and loads missing ones in a batch. */
export function profile(pubkey: string): Profile | undefined {
  if (!asked.has(pubkey)) {
    asked.add(pubkey)
    queue.add(pubkey)
    if (!timer)
      timer = setTimeout(() => {
        const authors = [...queue]
        queue = new Set()
        timer = undefined
        for (let i = 0; i < authors.length; i += 150) {
          const chunk = authors.slice(i, i + 150)
          void net()
            .query([{ kinds: [0], authors: chunk }], 4000)
            .then(({ events, answered }) => {
              events.forEach(learn)
              // Probably offline, so allow another attempt.
              if (!answered) chunk.forEach((a) => known.has(a) || asked.delete(a))
            })
        }
      }, 120)
  }
  return known.get(pubkey)
}

const checked = new Map<string, number>()

/**
 * The latest profile. An address found within the last minute is used again;
 * with `calm` even a missing one, so forged receipts cannot cause a storm of requests.
 */
export async function freshProfile(pubkey: string, relayHint = '', calm = false): Promise<Profile | undefined> {
  if ((calm || known.get(pubkey)?.lud16) && Date.now() - (checked.get(pubkey) ?? 0) < 60000) return known.get(pubkey)
  checked.set(pubkey, Date.now())
  asked.add(pubkey)
  const relays = isPublicRelay(relayHint) ? [...net().relays(), relayHint] : undefined
  const { events } = await net().query([{ kinds: [0], authors: [pubkey] }], 4000, relays)
  events.forEach(learn)
  return known.get(pubkey)
}

/**
 * Names are not unique on Nostr. If two look alike, part of the key is added.
 * Only people named in config.js may call themselves Pinwall.
 */
export function displayName(pubkey: string): string {
  const name = profile(pubkey)?.name
  if (!name) return aliasFor(pubkey, getLang())
  const look = skeleton(name)
  if (look.includes(skeleton('pinwall')) && pubkey !== config.supportPubkey && !config.moderators.includes(pubkey))
    return aliasFor(pubkey, getLang())
  const alike = [...(twins.get(look) ?? [])].some((p) => p !== pubkey && skeleton(known.get(p)?.name ?? '') === look)
  return alike ? `${name.length > 16 ? `${name.slice(0, 15)}…` : name} ·${hexToNpub(pubkey).slice(5, 9)}` : name
}

export interface ProfilePatch {
  name?: string
  lud16?: string
}

/**
 * Merges the patch into the latest kind-0 event. Otherwise the picture and bio
 * from other Nostr apps would be lost.
 */
export async function saveProfile(
  s: Signer,
  patch: ProfilePatch,
  /** `fresh`: the key was just created. `anew`: the user agreed to replace a missing profile. */
  mode: '' | 'fresh' | 'anew' = '',
): Promise<void> {
  guardSecret(patch.lud16)
  guardPublic(patch.name)
  const { events, answered } =
    mode === 'fresh' ? { events: [], answered: true } : await net().query([{ kinds: [0], authors: [s.pubkey] }], 5000)
  const latest = events.sort((a, b) => b.created_at - a.created_at)[0]
  let base: Record<string, unknown> = {}
  if (latest) {
    try {
      const parsed: unknown = JSON.parse(latest.content)
      if (parsed && typeof parsed === 'object') base = parsed as Record<string, unknown>
    } catch {
      /* unreadable profile: start a new one */
    }
  } else if (isFreshKey()) {
    base = load<Record<string, unknown>>('profile', {})
  } else if (!answered) {
    throw new Error('profile-unreachable')
  } else if (mode !== 'anew') {
    // The profile may be on relays we do not know, and a new one would replace it.
    throw new Error('profile-missing')
  }
  const next: Record<string, unknown> = { ...base }
  if (patch.name !== undefined) {
    next.name = patch.name
    if ('display_name' in next) next.display_name = patch.name
  }
  if (patch.lud16 !== undefined) {
    if (patch.lud16) next.lud16 = patch.lud16
    else delete next.lud16
  }
  const template: EventTemplate = {
    kind: 0,
    created_at: Math.max(now(), (latest?.created_at ?? 0) + 1),
    tags: latest?.tags ?? [],
    content: JSON.stringify(next),
  }
  const event = await s.sign(template)
  const result = await net().publish(event)
  if (!result.ok) throw new Error('publish-failed')
  save('profile', next)
  learn(event)
}
