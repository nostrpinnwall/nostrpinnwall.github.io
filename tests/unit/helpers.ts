import { webcrypto } from 'node:crypto'
import { type Event, finalizeEvent, generateSecretKey, getPublicKey } from 'nostr-tools'
import { MemoryNet } from '../../src/core/demo'
import { LocalSigner } from '../../src/core/identity'
import type { PayInfo } from '../../src/core/lnurl'
import { useNet } from '../../src/core/net'
import { buildPin } from '../../src/core/pins'

// Node 18 does not offer the browser's crypto by itself.
if (!globalThis.crypto) Object.defineProperty(globalThis, 'crypto', { value: webcrypto })

export const key = () => generateSecretKey()
export const pk = (s: Uint8Array) => getPublicKey(s)
export const wait = (ms: number) => new Promise((r) => setTimeout(r, ms))
export async function world() {
  const relay = new MemoryNet()
  useNet(relay)
  const author = key(),
    house = key(),
    provider = key(),
    payer = new LocalSigner(key())
  const profile = (s: Uint8Array, lud16: string) =>
    finalizeEvent({ kind: 0, created_at: 1, tags: [], content: JSON.stringify({ name: 'x', lud16 }) }, s)
  relay.add(profile(author, 'author@demo.invalid'))
  relay.add(profile(house, 'house@demo.invalid'))
  const info: PayInfo = {
    callback: 'https://x.invalid',
    minMsat: 1000,
    maxMsat: 1e9,
    nostrPubkey: pk(provider),
    commentAllowed: 0,
  }
  const note = finalizeEvent(
    buildPin({
      text: 'Bohrmaschine',
      category: 'offer',
      board: 'erbach-he',
      split: [
        { pubkey: pk(author), relay: '', weight: 95 },
        { pubkey: pk(house), relay: '', weight: 5 },
      ],
    }),
    author,
  )
  return { relay, author, house, provider, payer, info, note }
}

/** Remembers where every event was sent. */

export class Postbook extends MemoryNet {
  readonly sent: { event: Event; relays: string[]; only: boolean }[] = []
  override async publish(event: Event, relays: string[] = [], only = false) {
    this.sent.push({ event, relays, only })
    return super.publish(event)
  }
}
