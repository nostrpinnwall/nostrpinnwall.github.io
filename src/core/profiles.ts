import type { Event, EventTemplate } from 'nostr-tools'
import { config, isLightningAddress, isPublicRelay } from './config'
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
const listeners = new Set<(pubkey: string) => void>()

export function onProfile(fn: (pubkey: string) => void): () => void {
  listeners.add(fn)
  return () => listeners.delete(fn)
}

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

let batch: { authors: Set<string>; done: Promise<boolean> } | null = null

/**
 * Collects lookups for a moment, because relays limit the number of open
 * requests. Resolves to false if no relay has answered.
 */
function lookUp(pubkey: string): Promise<boolean> {
  if (!batch) {
    const authors = new Set<string>()
    const run = async () => {
      await new Promise((r) => setTimeout(r, 120))
      batch = null
      const all = [...authors]
      const parts = Array.from({ length: Math.ceil(all.length / 150) }, (_, n) => all.slice(n * 150, (n + 1) * 150))
      const answers = await Promise.all(parts.map((part) => net().query([{ kinds: [0], authors: part }], 4000)))
      for (const { events } of answers) events.forEach(learn)
      return answers.every((a) => a.answered)
    }
    batch = { authors, done: run() }
  }
  batch.authors.add(pubkey)
  return batch.done
}

/** Returns the cached profile and loads missing ones in the background. */
export function profile(pubkey: string): Profile | undefined {
  if (!asked.has(pubkey)) {
    asked.add(pubkey)
    void lookUp(pubkey).then((answered) => {
      // Probably offline, so allow another attempt.
      if (!answered && !known.has(pubkey)) asked.delete(pubkey)
    })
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
  if (isPublicRelay(relayHint)) {
    const { events } = await net().query([{ kinds: [0], authors: [pubkey] }], 4000, [...net().relays(), relayHint])
    events.forEach(learn)
  } else {
    await lookUp(pubkey)
  }
  return known.get(pubkey)
}

/** The operator's address is fixed in config.js, so no profile can redirect donations. */
const fixedAddress = (pubkey: string): string => (pubkey === config.supportPubkey ? config.supportAddress : '')

/** Lightning address of a person, as far as it is known. */
export const addressOf = (pubkey: string): string => fixedAddress(pubkey) || (profile(pubkey)?.lud16 ?? '')

/** The latest Lightning address. See freshProfile for the parameters. */
export const freshAddress = async (pubkey: string, relayHint = '', calm = false): Promise<string> =>
  fixedAddress(pubkey) || ((await freshProfile(pubkey, relayHint, calm))?.lud16 ?? '')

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
