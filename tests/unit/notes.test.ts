import assert from 'node:assert/strict'
import { test } from 'node:test'
import { finalizeEvent } from 'nostr-tools'
import { config } from '../../src/core/config'
import { Feed, isWelcome } from '../../src/core/feed'
import { buildPin, buildReply, mine, now, parsePin, workOf, zapTargets } from '../../src/core/pins'
import { holdsContact, maskContacts } from '../../src/core/text'
import { key, pk, wait, world } from './helpers'

test('Notes: what is written is what is read', () => {
  const s = key()
  const at = now() + 7200
  const e = finalizeEvent(
    buildPin({
      text: 'Zwei Plätze frei',
      category: 'ride',
      board: 'weserstadion',
      geohash: 'u1qcv',
      ride: { from: 'Verden', to: 'Weserstadion', at },
      price: 8000,
      ttl: 3600,
      split: [
        { pubkey: pk(s), relay: '', weight: 95 },
        { pubkey: 'a'.repeat(64), relay: '', weight: 5 },
      ],
    }),
    s,
  )
  const p = parsePin(e)!
  assert.equal(p.text, 'Zwei Plätze frei')
  assert.deepEqual(p.ride, { from: 'Verden', to: 'Weserstadion', at })
  assert.equal(p.board, 'weserstadion')
  assert.equal(p.price, 8000)
  assert.equal(p.geohash, 'u1qcv')
  assert.match(e.content, /Verden → Weserstadion/)
  assert.match(e.content, /#pinwall_weserstadion$/)
  assert.deepEqual(
    zapTargets(e).map((t) => t.weight),
    [95, 5],
  )
})

test('Notes: foreign, expired, future ones and answers stay out', () => {
  const s = key()
  const make = (tags: string[][], created_at = now(), content = 'hallo') =>
    finalizeEvent({ kind: 1, created_at, tags, content }, s)
  assert.equal(parsePin(make([['t', 'bitcoin']])), null)
  assert.equal(
    parsePin(
      make([
        ['t', 'pinwall_x'],
        ['expiration', String(now() - 1)],
      ]),
    ),
    null,
  )
  assert.equal(
    parsePin(
      make([
        ['t', 'pinwall_x'],
        ['e', 'f'.repeat(64), '', 'root'],
      ]),
    ),
    null,
  )
  assert.equal(parsePin(make([['t', 'pinwall_x']], now() + 90000)), null)
  assert.equal(parsePin(make([['t', 'pinwall_x']], now(), '#pinwall_x')), null, 'empty note')
  assert.equal(parsePin(make([['t', 'pinwall_x']], 0)), null, 'forged time')
  const other = parsePin(make([['t', 'pinwall_erbach_he']], now(), 'Aus Damus geschrieben #pinwall_erbach_he'))!
  assert.equal(other.text, 'Aus Damus geschrieben')
  assert.equal(other.board, 'erbach-he')
  assert.equal(other.category, 'misc')
  assert.equal(
    parsePin(
      make([
        ['t', 'pinwall_x'],
        ['price', '-5', 'SAT'],
      ]),
    )!.price,
    null,
  )
  assert.equal(
    parsePin(
      make([
        ['t', 'pinwall_x'],
        ['price', '5', 'EUR'],
      ]),
    )!.price,
    null,
  )
})

test('Board: answers, removal by the author only, moderation', async () => {
  const w = await world()
  const mod = key()
  const feed = new Feed([{ kinds: [1] }], { accept: (p) => p.board === 'erbach-he', moderators: [pk(mod)] })
  await w.relay.publish(w.note)
  const second = finalizeEvent(buildPin({ text: 'Spam', category: 'misc', board: 'erbach-he', split: [] }), key())
  await w.relay.publish(second)
  await w.relay.publish(
    finalizeEvent(buildPin({ text: 'woanders', category: 'misc', board: 'verden', split: [] }), key()),
  )
  await wait(400)
  assert.equal(feed.visible().length, 2)
  const answer = finalizeEvent(buildReply(w.note, w.note, 'Passt!', [], ''), key())
  await w.relay.publish(answer)
  await wait(50)
  assert.deepEqual(
    feed.thread(w.note.id).map((e) => e.content),
    ['Passt!'],
  )
  const strike = (by: Uint8Array, kind: number, id: string) =>
    finalizeEvent({ kind, created_at: now(), tags: [['e', id]], content: '' }, by)
  await w.relay.publish(strike(key(), 5, w.note.id))
  await w.relay.publish(strike(key(), 1984, w.note.id))
  await wait(50)
  assert.equal(feed.visible().length, 2, 'strangers cannot remove anything')
  await w.relay.publish(strike(mod, 1984, second.id))
  await w.relay.publish(strike(w.author, 5, w.note.id))
  await wait(50)
  assert.equal(feed.visible().length, 0)
  feed.close()
})

test('Answers tell everybody who is part of the conversation (NIP-10)', () => {
  const [a, b, c, d] = [key(), key(), key(), key()]
  const root = finalizeEvent({ kind: 1, created_at: now(), tags: [['p', pk(c)]], content: 'x' }, a)
  const first = finalizeEvent(buildReply(root, root, 'y', [], ''), b)
  const second = buildReply(root, first, 'z', [], '')
  assert.deepEqual(new Set(second.tags.filter((t) => t[0] === 'p').map((t) => t[1])), new Set([pk(a), pk(b), pk(c)]))
  assert.deepEqual(
    second.tags.filter((t) => t[0] === 'e').map((t) => [t[1], t[3], t[4]]),
    [
      [root.id, 'root', pk(a)],
      [first.id, 'reply', pk(b)],
    ],
  )
  assert.ok(!second.tags.some((t) => t[1] === pk(d)))
})

test('Contact data is found in notes, ordinary numbers are not', () => {
  const contacts = [
    '0711 123456',
    '+49 171 2345678',
    '0171/2345678',
    '07700 900123',
    '(212) 555-0123',
    '+44 20 7946 0958',
    'anna@web.de',
    'DE89 3704 0044 0532 0130 00',
  ]
  for (const x of contacts) assert.ok(holdsContact(`Ruf an: ${x}, danke`), x)
  const harmless = [
    '30 €',
    '10 Uhr 30',
    '2.000 Sats',
    'am 24.12.2026',
    '12 km/h',
    '16 Zoll',
    '64711 Erbach',
    'https://example.org/@anna/0711123456',
    '2026-12-24',
    '1.234.567 Leute',
    'Hausnummer 12-14',
    '3 x 100 g',
  ]
  for (const x of harmless) assert.ok(!holdsContact(x), x)
  assert.equal(maskContacts('Ruf 0711 123456 an'), 'Ruf ••• an')
})

test('Board and inbox apply the same rules to answers', async () => {
  const author = key()
  const base = { kind: 1, created_at: now(), tags: [], content: 'Hallo' }
  const plain = finalizeEvent(base, author)
  config.minPow = 8
  assert.equal(isWelcome(plain), workOf(plain) >= 8)
  assert.equal(isWelcome(finalizeEvent(await mine(base, pk(author), 8), author)), true)
  config.minPow = 0
  assert.equal(isWelcome(plain), true)
  assert.equal(isWelcome(finalizeEvent({ ...base, tags: [['content-warning', '']] }, author)), false)
  assert.equal(isWelcome(finalizeEvent({ ...base, tags: [['expiration', '1700000000']] }, author)), false)
  config.maxAgeDays = 30
  assert.equal(isWelcome(finalizeEvent({ ...base, created_at: now() - 31 * 86400 }, author)), false)
  config.maxAgeDays = 0
})
