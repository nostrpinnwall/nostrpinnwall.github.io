import {
  type Event,
  type EventTemplate,
  finalizeEvent,
  generateSecretKey,
  getPublicKey,
  nip19,
  nip44,
  verifyEvent,
} from 'nostr-tools'
import { bytesToHex, hexToBytes, isHex64 } from './keys'
import { drop, load, onOtherTab, save } from './store'

export interface Signer {
  readonly kind: 'local' | 'extension'
  readonly pubkey: string
  sign(template: EventTemplate): Promise<Event>
  encrypt(peer: string, text: string): Promise<string>
  decrypt(peer: string, payload: string): Promise<string>
}

interface Nip07 {
  getPublicKey(): Promise<string>
  signEvent(e: EventTemplate): Promise<Event>
  nip44?: {
    encrypt(peer: string, text: string): Promise<string>
    decrypt(peer: string, payload: string): Promise<string>
  }
}

type Stored =
  { type: 'local'; secret: string; origin: 'generated' | 'imported' } | { type: 'extension'; pubkey: string }

export const extension = (): Nip07 | undefined => (globalThis as { nostr?: Nip07 }).nostr

export class LocalSigner implements Signer {
  readonly kind = 'local'
  readonly pubkey: string
  constructor(private readonly secret: Uint8Array) {
    this.pubkey = getPublicKey(secret)
  }
  async sign(template: EventTemplate): Promise<Event> {
    return finalizeEvent({ ...template }, this.secret)
  }
  async encrypt(peer: string, text: string): Promise<string> {
    return nip44.encrypt(text, nip44.getConversationKey(this.secret, peer))
  }
  async decrypt(peer: string, payload: string): Promise<string> {
    return nip44.decrypt(payload, nip44.getConversationKey(this.secret, peer))
  }
}

/** The browser extension is missing, refused to sign, or returned something else. */
export class SignError extends Error {}

class ExtensionSigner implements Signer {
  readonly kind = 'extension'
  constructor(readonly pubkey: string) {}

  private get api(): Nip07 {
    const api = extension()
    if (!api) throw new SignError('extension is gone')
    return api
  }

  async sign(template: EventTemplate): Promise<Event> {
    const e = await this.api.signEvent(template).catch(() => {
      throw new SignError('refused')
    })
    // The user may have switched accounts in the extension.
    if (e.pubkey !== this.pubkey) throw new SignError('another account')
    if (!verifyEvent(e) || e.kind !== template.kind || e.content !== template.content)
      throw new SignError('altered event')
    return e
  }
  async encrypt(peer: string, text: string): Promise<string> {
    if (!this.api.nip44) throw new Error('no-nip44')
    return this.api.nip44.encrypt(peer, text)
  }
  async decrypt(peer: string, payload: string): Promise<string> {
    if (!this.api.nip44) throw new Error('no-nip44')
    return this.api.nip44.decrypt(peer, payload)
  }
}

let current: Signer | null = null
let restored = false
const listeners = new Set<() => void>()

function set(signer: Signer | null): void {
  current = signer
  restored = true
  listeners.forEach((l) => l())
}

export function onIdentity(fn: () => void): () => void {
  listeners.add(fn)
  return () => listeners.delete(fn)
}

export function signer(): Signer | null {
  if (!restored) {
    restored = true
    const stored = load<Stored | null>('identity', null)
    if (stored?.type === 'local' && isHex64(stored.secret)) current = new LocalSigner(hexToBytes(stored.secret))
    else if (stored?.type === 'extension' && isHex64(stored.pubkey)) current = new ExtensionSigner(stored.pubkey)
  }
  return current
}

/** True if the key was created here and is not used in other apps yet. */
export const isFreshKey = (): boolean => {
  const s = load<Stored | null>('identity', null)
  return s?.type === 'local' && s.origin === 'generated'
}

export function useSecret(secret: Uint8Array, origin: 'generated' | 'imported'): Signer {
  save('identity', { type: 'local', secret: bytesToHex(secret), origin } satisfies Stored)
  drop('profile')
  const s = new LocalSigner(secret)
  set(s)
  return s
}

const pause = (ms: number) => new Promise((r) => setTimeout(r, ms))
let claiming: Promise<Signer> | null = null

/**
 * Creates a key on first use.
 *
 * Two tabs may do this at the same time, and localStorage reaches other tabs
 * with a delay. The lock is therefore held until the new key has been synced.
 * Otherwise the second key would overwrite the first.
 */
export function ensureSigner(): Promise<Signer> {
  const have = signer()
  if (have) return Promise.resolve(have)
  claiming ??= new Promise<Signer>((resolve, reject) => {
    const claim = async () => {
      await pause(100)
      if (!current) restored = false
      const there = signer()
      if (there) return resolve(there)
      resolve(useSecret(generateSecretKey(), 'generated'))
      await pause(400)
    }
    const locks = globalThis.navigator?.locks
    // Locks are not available in some iframes.
    const run = locks ? locks.request('pinwall-key', claim).catch(() => claim()) : claim()
    run.catch(reject)
  }).finally(() => (claiming = null))
  return claiming
}

onOtherTab('identity', () => {
  const before = current?.pubkey
  current = null
  restored = false
  if (signer()?.pubkey !== before) listeners.forEach((l) => l())
})

export async function useExtension(): Promise<Signer> {
  const api = extension()
  if (!api) throw new SignError('no extension')
  const pubkey = await api.getPublicKey()
  if (!isHex64(pubkey)) throw new SignError('invalid key')
  save('identity', { type: 'extension', pubkey } satisfies Stored)
  drop('profile')
  const s = new ExtensionSigner(pubkey)
  set(s)
  return s
}

export function exportSecret(): string | null {
  const s = load<Stored | null>('identity', null)
  return s?.type === 'local' ? nip19.nsecEncode(hexToBytes(s.secret)) : null
}

export function forgetIdentity(): void {
  drop('identity')
  drop('profile')
  set(null)
}
