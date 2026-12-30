import { npubToHex } from './keys'
import { LOOKS } from './store'

export const THEMES = [...LOOKS, 'plain', 'plain-dark', 'purple', 'light'] as const

export interface Config {
  supportPubkey: string | null
  /** Lightning address for donations. Empty = the one in the profile of supportPubkey. */
  supportAddress: string
  /** Percentages offered for donations. */
  supportChoices: number[]
  demoOnly: boolean
  minPow: number
  /** Share of active people whose reports hide a note without a moderator. 0 = never. */
  autoHidePercent: number
  /** Older notes are not shown. 0 = no limit. */
  maxAgeDays: number
  /** Refuse or mask phone numbers, email addresses and account numbers. */
  hideContacts: boolean
  /** Offer to load pictures from links. */
  loadImages: boolean
  /** Blossom server for photos, without a slash at the end. Empty = no uploads. */
  photoServer: string
  photoTerms: string
  /** How the board looks unless a page that embeds it says otherwise. */
  theme: (typeof THEMES)[number]
  operator: string
  contact: string
  relays: string[]
  moderators: string[]
  /** Only these boards exist on this copy. Empty = every board. */
  boards: string[]
  /** Only these people are shown. Empty = everybody. */
  members: string[]
  imprintUrl: string
  privacyUrl: string
  sourceUrl: string
  priceUrl: string
  /** Wallet providers that are contacted automatically to verify zaps. */
  walletHosts: string[]
}

/** Large providers. A request there does not reveal the reader to the author of a note. */
const WALLET_HOSTS = [
  'getalby.com',
  'walletofsatoshi.com',
  'primal.net',
  'strike.me',
  'blink.sv',
  'blitzwalletapp.com',
  'coinos.io',
  'minibits.cash',
  'npub.cash',
  'zeuspay.com',
  'zbd.gg',
  'fountain.fm',
  'stacker.news',
  'rizful.com',
]

const FALLBACK_RELAYS = ['wss://offchain.pub', 'wss://nos.lol', 'wss://relay.primal.net']

export const isLightningAddress = (v: unknown): v is string =>
  typeof v === 'string' && /^[a-z0-9._+-]{1,64}@[a-z0-9-]+(\.[a-z0-9-]+)*(:\d{2,5})?$/i.test(v)

export function clampPercent(value: unknown, max: number): number {
  const n = Number(value)
  if (!Number.isFinite(n) || n <= 0) return 0
  return Math.min(max, Math.round(n * 10) / 10)
}

export function isRelayUrl(value: unknown): value is string {
  if (typeof value !== 'string') return false
  try {
    const url = new URL(value)
    const local = url.hostname === 'localhost' || url.hostname === '127.0.0.1'
    return url.protocol === 'wss:' || (url.protocol === 'ws:' && local)
  } catch {
    return false
  }
}

/**
 * True for names on the open internet. Addresses from strangers must not send
 * a reader's browser to a router, a printer or the reader's own computer.
 */
export function isPublicHost(host: string): boolean {
  try {
    // The URL parser turns 2130706433, 0x7f.1 and the like into plain 127.0.0.1.
    const name = new URL(`https://${host}`).hostname.replace(/\.$/, '')
    if (name.startsWith('[') || /^\d+(\.\d+){3}$/.test(name) || !name.includes('.')) return false
    return !/\.(?:local|localhost|localdomain|lan|home|internal|intranet|corp|private|arpa|test|box|ip)$/.test(name)
  } catch {
    return false
  }
}

/** Stricter check for relays from other people's events. */
export const isPublicRelay = (value: unknown): value is string =>
  isRelayUrl(value) && value.startsWith('wss://') && isPublicHost(new URL(value).host)

/** Links from config.js and notes must be http(s) before they become an href. */
export function safeHttpUrl(value: unknown): string {
  if (typeof value !== 'string' || !value) return ''
  try {
    const url = new URL(value, globalThis.location?.href)
    return url.protocol === 'https:' || url.protocol === 'http:' ? url.href : ''
  } catch {
    return ''
  }
}

export function readConfig(raw: Record<string, unknown> = {}): Config {
  const support = typeof raw.supportNpub === 'string' ? raw.supportNpub.trim() : ''
  const supportPubkey = support ? npubToHex(support) : null
  if (support && !supportPubkey) console.warn('Pinwall: supportNpub in config.js is not a valid npub.')
  const address = typeof raw.supportAddress === 'string' ? raw.supportAddress.trim().toLowerCase() : ''
  if (address && !isLightningAddress(address))
    console.warn('Pinwall: supportAddress in config.js is not a valid Lightning address.')
  const relays = Array.isArray(raw.relays) ? raw.relays.filter(isRelayUrl) : []
  const keys = (list: unknown) =>
    Array.isArray(list) ? list.map((m) => npubToHex(String(m))).filter((m): m is string => !!m) : []
  const moderators = keys(raw.moderators)
  return {
    supportPubkey,
    supportAddress: isLightningAddress(address) ? address : '',
    supportChoices: (Array.isArray(raw.supportChoices) ? raw.supportChoices : [5, 10, 20])
      .map((n) => clampPercent(n, 20))
      .filter((n) => n > 0)
      .slice(0, 5),
    demoOnly: raw.demoOnly === true,
    minPow: Math.min(24, Math.max(0, Math.floor(Number(raw.minPow) || 0))),
    autoHidePercent: clampPercent(raw.autoHidePercent ?? 10, 100),
    maxAgeDays: Math.min(3650, Math.max(0, Math.floor(Number(raw.maxAgeDays) || 0))),
    hideContacts: raw.hideContacts !== false,
    loadImages: raw.loadImages !== false,
    photoServer: safeHttpUrl(raw.photoServer).replace(/\/+$/, ''),
    photoTerms: safeHttpUrl(raw.photoTerms),
    theme: THEMES.find((x) => x === raw.theme) ?? 'bright',
    operator: typeof raw.operator === 'string' ? raw.operator.trim().slice(0, 200) : '',
    contact: typeof raw.contact === 'string' ? raw.contact.trim().slice(0, 200) : '',
    relays: relays.length ? relays : FALLBACK_RELAYS,
    moderators,
    boards: Array.isArray(raw.boards) ? raw.boards.map(String).filter(Boolean) : [],
    members: keys(raw.members),
    imprintUrl: safeHttpUrl(raw.imprintUrl),
    privacyUrl: safeHttpUrl(raw.privacyUrl),
    sourceUrl: safeHttpUrl(raw.sourceUrl),
    priceUrl: safeHttpUrl(raw.priceUrl),
    walletHosts: [
      ...WALLET_HOSTS,
      ...(Array.isArray(raw.walletHosts) ? raw.walletHosts : []).map((h) => String(h).toLowerCase()),
    ],
  }
}

export const config: Config = readConfig((globalThis as { PINWALL_CONFIG?: Record<string, unknown> }).PINWALL_CONFIG)
