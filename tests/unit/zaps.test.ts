import assert from 'node:assert/strict'
import { test } from 'node:test'
import { type Event, finalizeEvent, nip57 } from 'nostr-tools'
import { config } from '../../src/core/config'
import { fakeInvoice, MemoryNet } from '../../src/core/demo'
import { Feed } from '../../src/core/feed'
import { forgetIdentity, useSecret } from '../../src/core/identity'
import { encodeLnurl, invoiceMsat, useLnurl } from '../../src/core/lnurl'
import { useNet } from '../../src/core/net'
import { buildPin, now, zapTargets } from '../../src/core/pins'
import { profile } from '../../src/core/profiles'
import { updateSettings } from '../../src/core/store'
import {
  buildZapRequest,
  donatesReceived,
  isGenuine,
  ownSplit,
  parseReceipt,
  payableTargets,
  planShares,
  prepareZap,
  type ZapError,
} from '../../src/core/zaps'
import { key, pk, wait, world } from './helpers'

test('Splits: the sum always fits, the rest goes to the person thanked', () => {
  const [a, b, c] = ['a', 'b', 'c'].map((x) => x.repeat(64)) as [string, string, string]
  const t = [
    { pubkey: a, relay: '', weight: 90 },
    { pubkey: b, relay: '', weight: 5 },
    { pubkey: c, relay: '', weight: 5 },
  ]
  for (const total of [1, 2, 19, 20, 21, 99, 100, 999, 2100, 38000, 1000001]) {
    const shares = planShares(total, t, a)
    assert.equal(
      shares.reduce((s, x) => s + x.sats, 0),
      total,
    )
    assert.equal(shares[0]!.pubkey, a)
    assert.ok(shares.every((s) => s.sats >= 1 && Number.isInteger(s.sats)))
  }
  assert.deepEqual(
    planShares(1000, t, a).map((s) => s.sats),
    [900, 50, 50],
  )
  assert.deepEqual(
    planShares(10, t, a).map((s) => s.sats),
    [10],
    'shares that are too small are dropped',
  )
  assert.deepEqual(
    planShares(100, t.slice(0, 1), a).map((s) => s.sats),
    [100],
  )
})

test('Splits: weights from other apps as in NIP-57', () => {
  const s = key()
  const [b, c] = ['b'.repeat(64), 'c'.repeat(64)]
  const e = (tags: string[][]) => finalizeEvent({ kind: 1, created_at: now(), content: 'x', tags }, s)
  assert.deepEqual(
    zapTargets(e([])).map((t) => t.pubkey),
    [pk(s)],
  )
  assert.deepEqual(
    zapTargets(
      e([
        ['zap', b, ''],
        ['zap', c, ''],
      ]),
    ).map((t) => t.weight),
    [1, 1],
  )
  assert.deepEqual(
    zapTargets(
      e([
        ['zap', b, '', '3'],
        ['zap', c, ''],
      ]),
    ).map((t) => t.pubkey),
    [b],
  )
  assert.deepEqual(
    zapTargets(e([['zap', 'kaputt', '', '1']])).map((t) => t.pubkey),
    [pk(s)],
  )
  assert.deepEqual(
    zapTargets(e([['zap', b, '', '-3']])).map((t) => t.pubkey),
    [pk(s)],
  )
})

test('Donations: only after a yes, and a no holds everywhere', () => {
  useNet(new MemoryNet())
  const me = 'a'.repeat(64),
    house = 'b'.repeat(64),
    friend = 'c'.repeat(64)
  const keys = (t: { pubkey: string }[]) => t.map((x) => x.pubkey)
  const plain = [{ pubkey: me, relay: '', weight: 1 }]
  const tagged = [
    { pubkey: me, relay: '', weight: 95 },
    { pubkey: house, relay: '', weight: 5 },
  ]
  config.supportPubkey = null
  updateSettings({ supportPercent: 5 })
  assert.deepEqual(keys(ownSplit(me)), [me], 'no address, no donation')
  config.supportPubkey = house
  updateSettings({ supportPercent: null })
  assert.deepEqual(keys(ownSplit(me)), [me], 'no answer, no donation')
  assert.deepEqual(keys(payableTargets(plain, me)), [me])
  assert.equal(payableTargets(tagged, me).length, 2, 'the author’s own donation is her choice')
  updateSettings({ supportPercent: 0 })
  assert.deepEqual(keys(ownSplit(me)), [me])
  assert.deepEqual(keys(payableTargets(tagged, me)), [me], 'a no also covers zapping')
  updateSettings({ supportPercent: 5 })
  assert.deepEqual(
    ownSplit(me).map((x) => [x.pubkey, x.weight]),
    [
      [me, 95],
      [house, 5],
    ],
  )
  assert.deepEqual(keys(ownSplit(house)), [house])
  assert.deepEqual(
    planShares(2000, payableTargets(plain, me), me).map((x) => x.sats),
    [1900, 100],
  )
  assert.deepEqual(
    planShares(2000, payableTargets(tagged, me), me).map((x) => x.sats),
    [1900, 100],
    'never twice',
  )
  const shared = [
    { pubkey: me, relay: '', weight: 1 },
    { pubkey: friend, relay: '', weight: 1 },
  ]
  assert.deepEqual(
    planShares(2000, payableTargets(shared, me), me).map((x) => x.sats),
    [950, 950, 100],
  )
  assert.deepEqual(keys(payableTargets(plain, house)), [me], 'no donation on the project’s own notes')
  updateSettings({ supportPercent: null })
  config.supportPubkey = null
})

test('Zap: two invoices, right amounts, right recipients', async () => {
  const w = await world()
  const requests: Event[] = []
  useLnurl({
    info: async () => w.info,
    invoice: async (_i, msat, r) => {
      requests.push(r!)
      return fakeInvoice(msat)
    },
  })
  const bills = await prepareZap(w.payer, 2000, zapTargets(w.note), w.note.pubkey, w.note, 'Danke')
  assert.deepEqual(
    bills.map((b) => b.share.sats),
    [1900, 100],
  )
  assert.deepEqual(
    bills.map((b) => invoiceMsat(b.invoice)),
    [1900000, 100000],
  )
  for (const r of requests) {
    assert.equal(nip57.validateZapRequest(JSON.stringify(r)), null)
    assert.equal(r.tags.filter((t) => t[0] === 'p').length, 1)
    assert.equal(r.tags.find((t) => t[0] === 'e')![1], w.note.id)
  }
})

test('Donations go to the address in config.js, whatever a profile says', async () => {
  const w = await world()
  config.supportPubkey = pk(w.house)
  config.supportAddress = 'donate@demo.invalid'
  const asked: string[] = []
  useLnurl({
    info: async (address) => {
      asked.push(address)
      return w.info
    },
    invoice: async (_info, msat) => `lnbc${msat / 100}n1qqqqqqqq`,
  })
  const targets = zapTargets(w.note)
  const bills = await prepareZap(w.payer, 1000, targets, pk(w.author), w.note, '')
  assert.deepEqual(
    bills.map((b) => b.share.sats),
    [950, 50],
  )
  assert.deepEqual(asked.sort(), ['author@demo.invalid', 'donate@demo.invalid'])

  // Other apps would look for an address in a profile that does not exist.
  updateSettings({ supportPercent: 5 })
  config.supportPubkey = 'd'.repeat(64)
  assert.equal(ownSplit(pk(w.author)).length, 1)
  config.supportAddress = ''
  assert.equal(ownSplit(pk(w.author)).length, 2)
  updateSettings({ supportPercent: null })
  config.supportPubkey = null
})

test('The operator can be paid without a profile and never donates to themselves', async () => {
  const w = await world()
  const operator = key()
  config.supportPubkey = pk(operator)
  config.supportAddress = 'operator@demo.invalid'
  const asked: string[] = []
  useLnurl({
    info: async (address) => {
      asked.push(address)
      return w.info
    },
    invoice: async (_info, msat) => `lnbc${msat / 100}n1qqqqqqqq`,
  })
  const own = finalizeEvent(buildPin({ text: 'Hallo', category: 'misc', board: 'verden', split: [] }), operator)
  await prepareZap(w.payer, 100, zapTargets(own), own.pubkey, own, '')
  assert.deepEqual(asked, ['operator@demo.invalid'])

  const request = await w.payer.sign(
    buildZapRequest(
      { pubkey: own.pubkey, relay: '', sats: 21 },
      own,
      '',
      ['wss://x'],
      encodeLnurl('https://demo.invalid/operator'),
    ),
  )
  const receipt = finalizeEvent(
    nip57.makeZapReceipt({ zapRequest: JSON.stringify(request), bolt11: fakeInvoice(21000), paidAt: new Date() }),
    w.provider,
  )
  assert.equal(await isGenuine(parseReceipt(receipt)!), true, 'the receipt counts as well')
  assert.equal(donatesReceived(), false, 'other apps would not find an address')

  updateSettings({ supportPercent: 10 })
  const note = [{ pubkey: pk(w.author), relay: '', weight: 1 }]
  assert.equal(payableTargets(note, pk(w.author)).length, 2)
  useSecret(operator, 'imported')
  assert.equal(payableTargets(note, pk(w.author)).length, 1)
  forgetIdentity()
  updateSettings({ supportPercent: null })
  config.supportPubkey = null
  config.supportAddress = ''
})

test('Zap: a server that asks for more is stopped', async () => {
  const w = await world()
  useLnurl({ info: async () => w.info, invoice: async (_i, msat) => fakeInvoice(msat * 10) })
  await assert.rejects(
    prepareZap(w.payer, 100, zapTargets(w.note), w.note.pubkey, w.note, ''),
    (e: ZapError) => e.problem === 'bad-invoice',
  )
})

test('Zap: if the donation wallet fails, the person thanked gets everything', async () => {
  const w = await world()
  useLnurl({
    info: async (a) => (a.startsWith('house') ? null : w.info),
    invoice: async (_i, msat) => fakeInvoice(msat),
  })
  const bills = await prepareZap(w.payer, 2000, zapTargets(w.note), w.note.pubkey, w.note, '')
  assert.deepEqual(
    bills.map((b) => [b.share.pubkey, b.share.sats]),
    [[pk(w.author), 2000]],
  )
})

test('Zap: limits and a missing address', async () => {
  const w = await world()
  useLnurl({ info: async () => ({ ...w.info, minMsat: 50000 }), invoice: async (_i, m) => fakeInvoice(m) })
  await assert.rejects(
    prepareZap(w.payer, 10, zapTargets(w.note), w.note.pubkey, w.note, ''),
    (e: ZapError) => e.problem === 'too-small' && e.limitSats === 50,
  )
  const poor = finalizeEvent({ kind: 1, created_at: now(), tags: [], content: 'x' }, key())
  await assert.rejects(
    prepareZap(w.payer, 100, zapTargets(poor), poor.pubkey, poor, ''),
    (e: ZapError) => e.problem === 'no-address',
  )
})

test('A changed Lightning address: the new one is paid and its receipts count', async () => {
  const w = await world()
  const seen: string[] = []
  useLnurl({
    info: async (a) => {
      seen.push(a)
      return w.info
    },
    invoice: async (_i, m) => fakeInvoice(m),
  })
  assert.equal(profile(pk(w.author)), undefined)
  await wait(300)
  assert.equal(profile(pk(w.author))?.lud16, 'author@demo.invalid')
  w.relay.add(
    finalizeEvent(
      { kind: 0, created_at: 9, tags: [], content: JSON.stringify({ name: 'x', lud16: 'neu@demo.invalid' }) },
      w.author,
    ),
  )
  await prepareZap(w.payer, 100, zapTargets(w.note), w.note.pubkey, w.note, '')
  assert.ok(seen.includes('neu@demo.invalid') && !seen.includes('author@demo.invalid'), seen.join())
})

test('Receipts: real ones count, forged ones do not', async () => {
  const w = await world()
  useLnurl({ info: async () => w.info, invoice: async (_i, m) => fakeInvoice(m) })
  const request = await w.payer.sign(
    buildZapRequest({ pubkey: pk(w.author), relay: '', sats: 21 }, w.note, 'Danke!', ['wss://x']),
  )
  const receipt = (by: Uint8Array, msat = 21000) =>
    finalizeEvent(
      nip57.makeZapReceipt({ zapRequest: JSON.stringify(request), bolt11: fakeInvoice(msat), paidAt: new Date() }),
      by,
    )
  const real = parseReceipt(receipt(w.provider))!
  assert.equal(real.sats, 21)
  assert.equal(real.comment, 'Danke!')
  assert.equal(await isGenuine(real), true)
  assert.equal(await isGenuine(parseReceipt(receipt(key()))!), false, 'foreign signature')
  assert.equal(parseReceipt(receipt(w.provider, 2100000)), null, 'amount does not match the request')

  const feed = new Feed([{ kinds: [1] }], { accept: () => true, moderators: [] })
  await w.relay.publish(w.note)
  await w.relay.publish(receipt(w.provider))
  await w.relay.publish(receipt(key()))
  await wait(800)
  assert.equal(feed.sats(w.note.id), 21)
  feed.close()
})

test('One payment counts once, however many receipts the wallet sends', async () => {
  const w = await world()
  useLnurl({ info: async () => w.info, invoice: async (_i, m) => fakeInvoice(m) })
  const request = await w.payer.sign(
    buildZapRequest({ pubkey: pk(w.author), relay: '', sats: 21 }, w.note, '', ['wss://x']),
  )
  const receipt = (bolt11: string, at: number) =>
    finalizeEvent(
      nip57.makeZapReceipt({ zapRequest: JSON.stringify(request), bolt11, paidAt: new Date(at) }),
      w.provider,
    )
  const feed = new Feed([{ kinds: [1] }], { accept: () => true, moderators: [] })
  await w.relay.publish(w.note)
  const [first, second] = [fakeInvoice(21000), fakeInvoice(21000)]
  await w.relay.publish(receipt(first, Date.now()))
  await w.relay.publish(receipt(first.toUpperCase(), Date.now() - 5000))
  await wait(800)
  assert.equal(feed.sats(w.note.id), 21, 'the same invoice twice is one payment')
  await w.relay.publish(receipt(second, Date.now()))
  await wait(600)
  assert.equal(feed.sats(w.note.id), 42, 'another invoice is another payment')
  feed.close()
})

test('Paying your own account at the same provider does not count as thanks', async () => {
  const w = await world()
  useLnurl({ info: async () => w.info, invoice: async (_i, m) => fakeInvoice(m) })
  const zapWith = async (lnurl: string) => {
    const share = { pubkey: pk(w.author), relay: '', sats: 21 }
    const request = await w.payer.sign(buildZapRequest(share, w.note, '', ['wss://x'], lnurl))
    return parseReceipt(
      finalizeEvent(
        nip57.makeZapReceipt({
          zapRequest: JSON.stringify(request),
          bolt11: fakeInvoice(21000),
          paidAt: new Date(),
        }),
        w.provider,
      ),
    )!
  }
  const at = (name: string) => encodeLnurl(`https://demo.invalid/.well-known/lnurlp/${name}`)
  assert.equal(await isGenuine(await zapWith(at('author'))), true)
  assert.equal(await isGenuine(await zapWith(at('swindler'))), false)
  assert.equal(await isGenuine(await zapWith('')), true, 'the tag is optional')
  assert.equal(await isGenuine(await zapWith('nonsense')), true, 'other apps write other things there')
  const broken = encodeLnurl('https://demo.invalid/.well-known/lnurlp/%zz')
  assert.equal(await isGenuine(await zapWith(broken)), false, 'a crafted address must not throw')
})
