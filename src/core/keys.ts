import { nip19 } from 'nostr-tools'

const HEX64 = /^[0-9a-f]{64}$/

export function isHex64(value: unknown): value is string {
  return typeof value === 'string' && HEX64.test(value)
}

export function npubToHex(value: string): string | null {
  const v = value.trim().replace(/^nostr:/, '')
  if (HEX64.test(v)) return v
  try {
    const d = nip19.decode(v)
    if (d.type === 'npub') return d.data
    if (d.type === 'nprofile') return d.data.pubkey
  } catch {
    /* not a valid key */
  }
  return null
}

export const hexToNpub = (hex: string): string => nip19.npubEncode(hex)

export function hexToBytes(hex: string): Uint8Array {
  if (!/^([0-9a-f]{2})*$/i.test(hex)) throw new Error('hex')
  const out = new Uint8Array(hex.length / 2)
  for (let i = 0; i < out.length; i++) out[i] = parseInt(hex.slice(i * 2, i * 2 + 2), 16)
  return out
}

export const bytesToHex = (bytes: Uint8Array): string =>
  Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('')

/** Accepts nsec1… or 64 hex characters. */
export function parseSecretKey(value: string): Uint8Array | null {
  const v = value.trim()
  try {
    if (HEX64.test(v.toLowerCase())) return hexToBytes(v.toLowerCase())
    const d = nip19.decode(v)
    if (d.type === 'nsec') return d.data
  } catch {
    /* not a valid key */
  }
  return null
}

const FIRST: Record<string, string[]> = {
  de: [
    'Flinker',
    'Lila',
    'Wilder',
    'Goldener',
    'Schneller',
    'Frecher',
    'Turbo',
    'Kosmischer',
    'Lauter',
    'Schräger',
    'Heißer',
    'Doppelter',
    'Blinkender',
    'Rasanter',
    'Eiserner',
    'Magischer',
  ],
  en: [
    'Swift',
    'Purple',
    'Wild',
    'Golden',
    'Speedy',
    'Cheeky',
    'Turbo',
    'Cosmic',
    'Loud',
    'Tilted',
    'Hot',
    'Double',
    'Blinking',
    'Rapid',
    'Iron',
    'Magic',
  ],
}
const SECOND: Record<string, string[]> = {
  de: [
    'Flipper',
    'Bumper',
    'Kicker',
    'Plunger',
    'Spinner',
    'Looping',
    'Jackpot',
    'Multiball',
    'Slingshot',
    'Tilt',
    'Freispiel',
    'Highscore',
    'Orbit',
    'Bonus',
    'Blitz',
    'Kugelfang',
  ],
  en: [
    'Flipper',
    'Bumper',
    'Kicker',
    'Plunger',
    'Spinner',
    'Loop',
    'Jackpot',
    'Multiball',
    'Slingshot',
    'Tilt',
    'Freegame',
    'Highscore',
    'Orbit',
    'Bonus',
    'Bolt',
    'Drain',
  ],
}

/** A stable nickname for people who have not set a name. */
export function aliasFor(pubkey: string, lang = 'de'): string {
  const n = (i: number) => parseInt(pubkey.slice(i, i + 2), 16) || 0
  const a = FIRST[lang] ?? FIRST.de!
  const b = SECOND[lang] ?? SECOND.de!
  return `${a[n(0) % a.length]} ${b[n(2) % b.length]} ${(n(4) % 90) + 10}`
}

export const hueFor = (pubkey: string): number => Math.round(((parseInt(pubkey.slice(6, 10), 16) || 0) / 65535) * 360)
