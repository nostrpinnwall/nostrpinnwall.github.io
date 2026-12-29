import { type Event, type Filter, finalizeEvent, getEventHash, getPublicKey, matchFilters, nip57 } from 'nostr-tools'
import { onlyBoards } from './boards'
import { config } from './config'
import { type DemoZap, demoContent, PEOPLE, type Who } from './demo-content'
import { wrap } from './dm'
import { getLang } from './i18n'
import { LocalSigner, signer } from './identity'
import { invoiceMsat, type PayInfo, useLnurl } from './lnurl'
import { type Net, type PublishResult, type SubscribeHandlers, useNet } from './net'
import { buildPin, buildReply, now, parsePin, type ZapTarget } from './pins'
import { setNamespace } from './store'
import { useDemoWallet, WalletError } from './wallet'
import { buildZapRequest } from './zaps'

/** An in-memory relay. The demo and the unit tests run on it without a network. */
export class MemoryNet implements Net {
  private events = new Map<string, Event>()
  private subs = new Set<{ filters: Filter[]; h: SubscribeHandlers }>()

  relays = () => ['wss://demo.invalid']
  status = () => ({ connected: 1, total: 1 })

  private find(filters: Filter[]): Event[] {
    const out = new Map<string, Event>()
    for (const f of filters) {
      ;[...this.events.values()]
        .filter((e) => matchFilters([f], e))
        .sort((a, b) => b.created_at - a.created_at)
        .slice(0, f.limit ?? 1000)
        .forEach((e) => out.set(e.id, e))
    }
    return [...out.values()]
  }

  subscribe(filters: Filter[], h: SubscribeHandlers): () => void {
    const sub = { filters, h }
    this.subs.add(sub)
    queueMicrotask(() => {
      if (!this.subs.has(sub)) return
      this.find(filters).forEach((e) => h.onevent(e))
      h.oneose?.()
    })
    return () => void this.subs.delete(sub)
  }

  async query(filters: Filter[]): Promise<{ events: Event[]; answered: boolean }> {
    return { events: this.find(filters), answered: true }
  }

  async publish(event: Event): Promise<PublishResult> {
    if (!this.events.has(event.id)) {
      this.events.set(event.id, event)
      for (const { filters, h } of [...this.subs]) if (matchFilters(filters, event)) h.onevent(event)
    }
    return { ok: 1, total: 1, errors: [] }
  }

  add(event: Event): void {
    this.events.set(event.id, event)
  }
}

const secret = (n: number) => new Uint8Array(32).fill(n)
const PROVIDER = secret(250)
const HOUSE = secret(251)

/** Parses as an invoice for the given amount, but no wallet can pay it. */
export function fakeInvoice(msat: number): string {
  const chars = 'qpzry9x8gf2tvdw0s3jn54khce6mua7l'
  const tail = Array.from(crypto.getRandomValues(new Uint8Array(180)), (b) => chars[b % 32]).join('')
  return `lnbc${msat * 10}p1${tail}`
}

function receipt(request: Event, bolt11: string, at = now()): Event {
  return finalizeEvent(
    nip57.makeZapReceipt({ zapRequest: JSON.stringify(request), bolt11, paidAt: new Date(at * 1000) }),
    PROVIDER,
  )
}

export async function startDemo(): Promise<void> {
  setNamespace('pinwall-demo:')
  const content = demoContent(getLang())
  const relay = new MemoryNet()
  useNet(relay)
  config.supportPubkey = getPublicKey(HOUSE)
  config.supportAddress = ''
  config.supportChoices = [5, 10, 20]
  config.moderators = []
  // The limits from config.js would hide the sample boards and people.
  config.boards = []
  config.members = []
  config.minPow = 0
  config.priceUrl = ''
  // Otherwise a link could put any text into the heading of a public demo.
  if (config.demoOnly) onlyBoards([...content.boards, 'pinwall'])

  const signers = Object.fromEntries(
    Object.entries(PEOPLE).map(([who, n]) => [who, new LocalSigner(secret(n))]),
  ) as Record<Who, LocalSigner>
  const card = (key: Uint8Array, name: string) =>
    finalizeEvent(
      {
        kind: 0,
        created_at: 1700000000,
        tags: [],
        content: JSON.stringify({ name, lud16: `${name.toLowerCase().replace(/[^a-z0-9]/g, '')}@demo.invalid` }),
      },
      key,
    )
  for (const [who, n] of Object.entries(PEOPLE)) relay.add(card(secret(n), content.names[who as Who]))
  relay.add(card(HOUSE, 'Pinwall'))

  const split = (author: string): ZapTarget[] =>
    author === signers.nadine.pubkey || author === signers.meike.pubkey
      ? [
          { pubkey: author, relay: '', weight: 95 },
          { pubkey: config.supportPubkey!, relay: '', weight: 5 },
        ]
      : [{ pubkey: author, relay: '', weight: 100 }]
  const zap = async (note: Event, z: DemoZap, at: number) => {
    const request = await signers[z.from].sign(
      buildZapRequest({ pubkey: note.pubkey, relay: '', sats: z.sats }, note, z.comment, relay.relays()),
    )
    relay.add(receipt(request, fakeInvoice(z.sats * 1000), at))
  }

  for (const s of content.notes) {
    const at = now() - s.minutes * 60
    const author = signers[s.who]
    const pin = await author.sign({
      ...buildPin({
        text: s.text,
        category: s.category,
        board: s.board,
        geohash: content.places[s.board] ?? null,
        price: s.price ?? null,
        ride: s.ride ?? null,
        split: split(author.pubkey),
      }),
      created_at: at,
    })
    relay.add(pin)
    let step = 1
    for (const { who, text, zap: thanks } of s.answers ?? []) {
      const when = at + Math.round((s.minutes * 60 * step++) / 6)
      const answer = await signers[who].sign({
        ...buildReply(pin, pin, text, split(signers[who].pubkey), ''),
        created_at: when,
      })
      relay.add(answer)
      if (thanks) await zap(answer, thanks, when + 60)
    }
    for (const z of s.zaps ?? []) await zap(pin, z, at + Math.round(s.minutes * 45))
  }

  const pending = new Map<string, Event | null>()
  const info: PayInfo = {
    callback: 'https://demo.invalid/pay',
    minMsat: 1000,
    maxMsat: 1e11,
    nostrPubkey: getPublicKey(PROVIDER),
    commentAllowed: 0,
  }
  useLnurl({
    info: async (address) => (address.endsWith('@demo.invalid') ? info : null),
    invoice: async (_info, msat, request) => {
      const pr = fakeInvoice(msat)
      pending.set(pr, request)
      return pr
    },
  })
  let purse = 50000
  useDemoWallet({
    name: 'demo',
    balance: async () => purse,
    pay: async (invoice) => {
      await new Promise((r) => setTimeout(r, 450))
      const price = (invoiceMsat(invoice) ?? 0) / 1000
      if (price > purse) throw new WalletError('INSUFFICIENT_BALANCE')
      purse -= price
      const request = pending.get(invoice)
      if (request && invoiceMsat(invoice)) await relay.publish(receipt(request, invoice))
    },
  })

  // One of the sample people answers what the visitor pins.
  const answered = new Set<string>()
  relay.subscribe([{ kinds: [1], since: now() }], {
    onevent: (e) => {
      const pin = parsePin(e)
      const me = signer()
      if (!pin || !me || e.pubkey !== me.pubkey || answered.has(e.id)) return
      answered.add(e.id)
      const [who, text] = content.replies[pin.category]
      const [whoPrivately, secretly] = pin.category === 'seek' ? content.privately.seek : content.privately.other
      setTimeout(() => {
        void signers[who].sign(buildReply(e, e, text, split(signers[who].pubkey), '')).then((r) => relay.publish(r))
      }, 3200)
      setTimeout(() => {
        const from = signers[whoPrivately]
        const base = { pubkey: from.pubkey, created_at: now(), kind: 14, tags: [['p', me.pubkey]], content: secretly }
        void wrap(from, { ...base, id: getEventHash(base) }, me.pubkey).then((g) => relay.publish(g))
      }, 6000)
    },
  })
}
