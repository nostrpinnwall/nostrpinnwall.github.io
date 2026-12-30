/** Fallback, because localStorage can throw inside third-party iframes. */
const memory = new Map<string, string>()

function rawGet(key: string): string | null {
  try {
    return globalThis.localStorage?.getItem(key) ?? memory.get(key) ?? null
  } catch {
    return memory.get(key) ?? null
  }
}

function rawSet(key: string, value: string | null): boolean {
  if (value === null) memory.delete(key)
  else memory.set(key, value)
  try {
    if (value === null) globalThis.localStorage?.removeItem(key)
    else globalThis.localStorage?.setItem(key, value)
    return true
  } catch {
    keeps = false
    return false
  }
}

/** False once localStorage has failed, as in some iframes or with a full disk. */
let keeps = true
export const isKept = (): boolean => keeps

let namespace = 'pinwall:'
export function setNamespace(ns: string): void {
  namespace = ns
}

export function load<T>(key: string, fallback: T): T {
  const raw = rawGet(namespace + key)
  if (raw === null) return fallback
  try {
    return JSON.parse(raw) as T
  } catch {
    return fallback
  }
}

/** Returns false when the browser did not persist the value. */
export const save = (key: string, value: unknown): boolean => rawSet(namespace + key, JSON.stringify(value))
export const drop = (key: string): boolean => rawSet(namespace + key, null)

/** Fires when another tab or a second embedded board changes the value. */
export function onOtherTab(key: string, fn: () => void): void {
  globalThis.addEventListener?.('storage', (e) => {
    const changed = (e as StorageEvent).key
    if (changed === null || changed === namespace + key) fn()
  })
}

export interface SavedBoard {
  slug: string
  label: string
}

export interface Settings {
  lang: 'de' | 'en' | null
  /** Light by default, regardless of prefers-color-scheme. */
  lights: 'on' | 'off'
  relays: string[] | null
  /** Donation in percent. null = never answered, 0 = no. */
  supportPercent: number | null
  supportAsked: boolean
  showFiat: boolean
  nwc: string
  boards: SavedBoard[]
  muted: string[]
  hidden: string[]
  /** Everything older counts as read. Set when an existing key is imported. */
  lastSeen: number
  /** Ids that were on screen. Timestamps of other people are not reliable enough. */
  seen: string[]
  backupDone: boolean
  /** Hints stay hidden until this time (ms). */
  nudgeAfter: number
}

const DEFAULTS: Settings = {
  lang: null,
  lights: 'on',
  relays: null,
  supportPercent: null,
  supportAsked: false,
  showFiat: true,
  nwc: '',
  boards: [],
  muted: [],
  hidden: [],
  lastSeen: 0,
  seen: [],
  backupDone: false,
  nudgeAfter: 0,
}

type Listener = () => void
const listeners = new Set<Listener>()
let cache: Settings | null = null

export function settings(): Settings {
  cache ??= { ...DEFAULTS, ...load<Partial<Settings>>('settings', {}) }
  return cache
}

export function updateSettings(patch: Partial<Settings>): void {
  cache = null // another tab may have written in the meantime
  cache = { ...settings(), ...patch }
  save('settings', cache)
  listeners.forEach((l) => l())
}

/** Removes everything personal. Language, relays and display settings stay. */
export function forgetPerson(): void {
  const { lang, lights, relays, showFiat } = settings()
  updateSettings({ ...DEFAULTS, lang, lights, relays, showFiat })
  drop('inbox')
  drop('photos')
}

export function onSettings(fn: Listener): () => void {
  listeners.add(fn)
  return () => listeners.delete(fn)
}

onOtherTab('settings', () => {
  cache = null
  listeners.forEach((l) => l())
})

export function rememberBoard(board: SavedBoard): void {
  const boards = settings().boards.filter((b) => b.slug !== board.slug)
  updateSettings({ boards: [board, ...boards].slice(0, 24) })
}

export function forgetBoard(slug: string): void {
  updateSettings({ boards: settings().boards.filter((b) => b.slug !== slug) })
}

export function markSeen(ids: string[]): void {
  const known = new Set(settings().seen)
  const fresh = ids.filter((id) => !known.has(id))
  if (fresh.length) updateSettings({ seen: [...settings().seen, ...fresh].slice(-1500) })
}

export function mute(pubkey: string): void {
  updateSettings({ muted: [...new Set([...settings().muted, pubkey])] })
}

export function hide(id: string): void {
  updateSettings({ hidden: [...settings().hidden.filter((h) => h !== id), id].slice(-500) })
}

export function unhide(id: string): void {
  updateSettings({ hidden: settings().hidden.filter((h) => h !== id) })
}

export const LOOKS = ['bright', 'mono'] as const
export type Look = (typeof LOOKS)[number]
/** Stored without the namespace, so demo and real board share it. */
export const chosenLook = (): Look | null => {
  const look = rawGet('pinwall-look')
  return LOOKS.find((x) => x === look) ?? null
}
export const chooseLook = (look: Look): boolean => rawSet('pinwall-look', look)
