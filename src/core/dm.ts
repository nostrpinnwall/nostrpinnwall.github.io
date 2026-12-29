import { type Event, finalizeEvent, generateSecretKey, getEventHash, nip44, verifyEvent } from 'nostr-tools'
import { isPublicRelay } from './config'
import { isFreshKey, type Signer } from './identity'
import { isHex64 } from './keys'
import { net, uniqueRelays } from './net'
import { now } from './pins'
import { load, save } from './store'
import { clean, guardSecret } from './text'

/** Private messages: NIP-17. Relays see neither sender nor text. */
export interface Message {
  id: string
  from: string
  peer: string
  text: string
  createdAt: number
}

const jitter = () => now() - Math.floor(Math.random() * 172800)

interface Rumor {
  id: string
  pubkey: string
  created_at: number
  kind: number
  tags: string[][]
  content: string
}

export async function wrap(s: Signer, rumor: Rumor, recipient: string): Promise<Event> {
  const seal = await s.sign({
    kind: 13,
    created_at: jitter(),
    tags: [],
    content: await s.encrypt(recipient, JSON.stringify(rumor)),
  })
  const once = generateSecretKey()
  return finalizeEvent(
    {
      kind: 1059,
      created_at: jitter(),
      tags: [['p', recipient]],
      content: nip44.encrypt(JSON.stringify(seal), nip44.getConversationKey(once, recipient)),
    },
    once,
  )
}

export async function unwrap(s: Signer, gift: Event): Promise<Message | null> {
  try {
    const seal = JSON.parse(await s.decrypt(gift.pubkey, gift.content)) as Event
    if (seal.kind !== 13 || !verifyEvent(seal)) return null
    const rumor = JSON.parse(await s.decrypt(seal.pubkey, seal.content)) as Rumor
    // Only the seal is signed. Without this check the sender could be forged.
    if (rumor.pubkey !== seal.pubkey || rumor.kind !== 14 || typeof rumor.content !== 'string') return null
    if (!Number.isInteger(rumor.created_at) || rumor.created_at < 1577836800) return null
    const others = rumor.tags.filter((t) => t[0] === 'p' && isHex64(t[1]) && t[1] !== s.pubkey).map((t) => t[1]!)
    const mine = rumor.pubkey === s.pubkey
    const peer = mine ? others[0] : rumor.pubkey
    if (!peer || (mine && others.length !== 1)) return null
    return {
      id: getEventHash(rumor),
      from: rumor.pubkey,
      peer,
      text: clean(rumor.content.slice(0, 5000)),
      createdAt: Math.min(rumor.created_at, now()),
    }
  } catch {
    return null
  }
}

interface Mailbox {
  /** Whether the recipient has published relays for private messages (kind 10050). */
  found: boolean
  relays: string[]
}
const boxes = new Map<string, Promise<Mailbox>>()
export function mailbox(pubkey: string): Promise<Mailbox> {
  let hit = boxes.get(pubkey)
  if (!hit) {
    hit = net()
      .query([{ kinds: [10050], authors: [pubkey] }], 4000)
      .then(({ events }) => {
        const latest = events.sort((a, b) => b.created_at - a.created_at)[0]
        if (!latest) boxes.delete(pubkey)
        const relays = (latest?.tags ?? []).filter((t) => t[0] === 'relay' && isPublicRelay(t[1])).map((t) => t[1]!)
        return { found: !!latest, relays: relays.slice(0, 4) }
      })
    boxes.set(pubkey, hit)
  }
  return hit
}

/**
 * Publishes the relay lists of a key that was created here: for private messages
 * (kind 10050) and for notes and answers (NIP-65). Imported keys have their own
 * lists, which stay untouched.
 */
export async function announceRelays(s: Signer): Promise<void> {
  if (!isFreshKey() || load('inbox', '') === s.pubkey) return
  const relays = net().relays()
  const lists = [
    { kind: 10050, tags: relays.slice(0, 3).map((r) => ['relay', r]) },
    { kind: 10002, tags: relays.slice(0, 4).map((r) => ['r', r]) },
  ]
  const sent = await Promise.all(
    lists.map(async (l) => (await net().publish(await s.sign({ ...l, created_at: now(), content: '' }))).ok > 0),
  )
  if (sent.every(Boolean)) save('inbox', s.pubkey)
}

/** Sends to the recipient's relays (kind 10050), or to those of this board if there are none. */
const deliver = async (gift: Event, box: Mailbox) => net().publish(gift, box.relays, box.relays.length > 0)

export async function sendMessage(s: Signer, peer: string, text: string): Promise<Message> {
  guardSecret(text)
  const base = { pubkey: s.pubkey, created_at: now(), kind: 14, tags: [['p', peer]], content: text.trim() }
  const rumor: Rumor = { ...base, id: getEventHash(base) }
  const [theirs, own] = await Promise.all([mailbox(peer), mailbox(s.pubkey)])
  const sent = await deliver(await wrap(s, rumor, peer), theirs)
  if (!sent.ok) throw new Error('publish-failed')
  // A copy for the sender, so the chat is complete on every device.
  void deliver(await wrap(s, rumor, s.pubkey), own)
  return { id: rumor.id, from: s.pubkey, peer, text: rumor.content, createdAt: rumor.created_at }
}

const MAX_MAIL = 3000

export class Inbox {
  readonly messages = new Map<string, Message>()
  private seen = new Set<string>()
  private stop: (() => void) | null = null
  private closed = false
  ready = false

  constructor(
    private readonly s: Signer,
    private readonly changed: () => void,
  ) {
    void mailbox(s.pubkey).then((own) => {
      if (this.closed) return
      this.stop = net().subscribe(
        [{ kinds: [1059], '#p': [s.pubkey], limit: 500 }],
        {
          onevent: (e) => void this.take(e),
          oneose: () => {
            this.ready = true
            this.changed()
          },
          auth: (t) => s.sign(t),
        },
        uniqueRelays([...net().relays(), ...own.relays]),
      )
    })
  }

  private async take(gift: Event): Promise<void> {
    // Relays may ignore the limit, and every message has to be decrypted.
    if (this.seen.has(gift.id) || this.seen.size >= MAX_MAIL) return
    this.seen.add(gift.id)
    const m = await unwrap(this.s, gift)
    if (m && !this.closed) this.add(m)
  }

  add(m: Message): void {
    if (this.messages.has(m.id)) return
    this.messages.set(m.id, m)
    this.changed()
  }

  /** Newest conversation first, messages within it oldest first. */
  conversations(): { peer: string; messages: Message[] }[] {
    const byPeer = new Map<string, Message[]>()
    for (const m of this.messages.values()) byPeer.set(m.peer, [...(byPeer.get(m.peer) ?? []), m])
    return [...byPeer]
      .map(([peer, messages]) => ({ peer, messages: messages.sort((a, b) => a.createdAt - b.createdAt) }))
      .sort((a, b) => b.messages.at(-1)!.createdAt - a.messages.at(-1)!.createdAt)
  }

  close(): void {
    this.closed = true
    this.stop?.()
  }
}
