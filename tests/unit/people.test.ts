import assert from 'node:assert/strict'
import { test } from 'node:test'
import { finalizeEvent, getEventHash, nip19 } from 'nostr-tools'
import { clampPercent, isRelayUrl, readConfig, safeHttpUrl } from '../../src/core/config'
import { MemoryNet } from '../../src/core/demo'
import { sendMessage, unwrap, wrap } from '../../src/core/dm'
import { LocalSigner } from '../../src/core/identity'
import { aliasFor, npubToHex, parseSecretKey } from '../../src/core/keys'
import { useNet } from '../../src/core/net'
import { now } from '../../src/core/pins'
import { freshAddress, parseProfile, saveProfile } from '../../src/core/profiles'
import { parseNwc } from '../../src/core/wallet'
import { key, Postbook, pk } from './helpers'

test('Keys and input', () => {
  const s = key()
  assert.equal(npubToHex(nip19.npubEncode(pk(s))), pk(s))
  assert.equal(npubToHex(`nostr:${nip19.npubEncode(pk(s))}`), pk(s))
  assert.equal(npubToHex(nip19.nsecEncode(s)), null, 'an nsec is never a public key')
  assert.deepEqual(parseSecretKey(nip19.nsecEncode(s)), s)
  assert.equal(parseSecretKey('nsec1kaputt'), null)
  assert.equal(aliasFor(pk(s)), aliasFor(pk(s)))
  assert.equal(clampPercent(99, 10), 10)
  assert.equal(clampPercent('x', 10), 0)
  assert.ok(isRelayUrl('wss://nos.lol') && !isRelayUrl('ws://nos.lol') && !isRelayUrl('https://nos.lol'))
  assert.equal(safeHttpUrl('javascript:alert(1)'), '')
  assert.equal(readConfig({ supportNpub: 'unsinn' }).supportPubkey, null)
  assert.equal(readConfig({ supportAddress: ' Name@Wallet.example ' }).supportAddress, 'name@wallet.example')
  assert.equal(readConfig({ supportAddress: 'javascript:alert(1)' }).supportAddress, '')
  assert.ok(readConfig({}).relays.length >= 3)
  const nwc = `nostr+walletconnect://${pk(s)}?relay=wss%3A%2F%2Frelay.getalby.com&secret=${'1'.repeat(64)}`
  assert.deepEqual(parseNwc(nwc), { wallet: pk(s), relays: ['wss://relay.getalby.com'], secret: '1'.repeat(64) })
  assert.equal(parseNwc('https://evil.example'), null)
  const p = parseProfile(
    finalizeEvent({ kind: 0, created_at: 1, tags: [], content: '{"name":"  A\\n B ","lud16":"kein"}' }, s),
  )!
  assert.deepEqual([p.name, p.lud16], ['A B', ''])
  assert.equal(parseProfile(finalizeEvent({ kind: 0, created_at: 1, tags: [], content: 'null' }, s)), null)
})

test('Private messages: readable for both, nobody can pose as somebody else', async () => {
  const anna = new LocalSigner(key()),
    ben = new LocalSigner(key()),
    eve = new LocalSigner(key())
  const rumor = (from: string, to: string) => {
    const base = { pubkey: from, created_at: now(), kind: 14, tags: [['p', to]], content: 'Gartenweg 7' }
    return { ...base, id: getEventHash(base) }
  }
  const gift = await wrap(anna, rumor(anna.pubkey, ben.pubkey), ben.pubkey)
  assert.ok(!JSON.stringify(gift).includes(anna.pubkey), 'the sender stays hidden')
  assert.ok(gift.created_at <= now())
  const got = (await unwrap(ben, gift))!
  assert.equal(got.text, 'Gartenweg 7')
  assert.equal(got.peer, anna.pubkey)
  assert.equal(await unwrap(eve, gift), null)
  const copy = (await unwrap(anna, await wrap(anna, rumor(anna.pubkey, ben.pubkey), anna.pubkey)))!
  assert.equal(copy.peer, ben.pubkey)
  assert.equal(await unwrap(ben, await wrap(eve, rumor(anna.pubkey, ben.pubkey), ben.pubkey)), null, 'forged sender')
})

test('Private messages go only to the relays the reader has named (NIP-17)', async () => {
  const net = new Postbook()
  useNet(net)
  const me = new LocalSigner(key())
  const [open, closed] = [key(), key()]
  net.add(
    finalizeEvent(
      { kind: 10050, created_at: 5, tags: [['relay', 'wss://briefkasten.example.com']], content: '' },
      open,
    ),
  )
  await sendMessage(me, pk(open), 'Hallo')
  const theirs = net.sent.find((x) => x.event.kind === 1059 && x.event.tags[0]![1] === pk(open))!
  assert.deepEqual([theirs.relays, theirs.only], [['wss://briefkasten.example.com'], true])
  await sendMessage(me, pk(closed), 'Hallo')
  const guess = net.sent.find((x) => x.event.kind === 1059 && x.event.tags[0]![1] === pk(closed))!
  assert.deepEqual([guess.relays, guess.only], [[], false], 'without a list the relays of the board are the best guess')
  assert.ok(!net.sent.some((x) => x.event.pubkey === me.pubkey), 'nothing on the outside names the sender')
})

test('A profile from another app that we cannot find is not replaced unasked', async () => {
  const net = new Postbook()
  useNet(net)
  const s = new LocalSigner(key())
  await assert.rejects(saveProfile(s, { name: 'Nadine' }), /profile-missing/)
  assert.equal(net.sent.length, 0)
  await saveProfile(s, { name: 'Nadine' }, 'anew')
  assert.equal(JSON.parse(net.sent[0]!.event.content).name, 'Nadine')
})

test('Profiles: many lookups at once travel as one request', async () => {
  const relay = new MemoryNet()
  let requests = 0
  const query = relay.query.bind(relay)
  relay.query = (...args) => {
    requests++
    return query(...args)
  }
  useNet(relay)
  const people = Array.from({ length: 160 }, () => key())
  for (const s of people)
    relay.add(finalizeEvent({ kind: 0, created_at: 1, tags: [], content: '{"lud16":"a@demo.invalid"}' }, s))
  const found = await Promise.all(people.map((s) => freshAddress(pk(s), '', true)))
  assert.ok(found.every((x) => x === 'a@demo.invalid'))
  assert.equal(requests, 2, 'at most 150 people per request')
})
