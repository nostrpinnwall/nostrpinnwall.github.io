import assert from 'node:assert/strict'
import { test } from 'node:test'
import { type Event, type Filter, finalizeEvent, nip44 } from 'nostr-tools'
import { MemoryNet } from '../../src/core/demo'
import { inRequests, useNet } from '../../src/core/net'
import { now } from '../../src/core/pins'
import { nwcCall, parseNwc } from '../../src/core/wallet'
import { key, pk } from './helpers'

test('Requests stay below what relays accept, and nothing gets lost', () => {
  const ids = Array.from({ length: 500 }, (_, i) => i.toString(16).padStart(64, '0'))
  const filters: Filter[] = [
    { kinds: [1], '#e': ids },
    { kinds: [9735], '#e': ids },
    { kinds: [5], '#e': ids, authors: ids.slice(0, 400) },
    { kinds: [1984, 1985], '#e': ids },
    { kinds: [1984], '#e': ids, authors: ids.slice(0, 300) },
    { kinds: [1984], '#e': ids },
  ]
  const parts = inRequests(filters)
  assert.ok(JSON.stringify(filters).length > 131072, 'in one piece it would be too long')
  for (const part of parts) assert.ok(JSON.stringify(['REQ', 'x'.repeat(64), ...part]).length < 131072)
  assert.deepEqual(parts.flat(), filters)
  assert.equal(inRequests(filters.slice(0, 1)).length, 1)
})

test('Wallet connection: encryption, result, error and silence', async () => {
  const net = new MemoryNet()
  useNet(net)
  const [wallet, link] = [key(), key()]
  const uri = `nostr+walletconnect://${pk(wallet)}?relay=wss%3A%2F%2Frelay.example.com&secret=${Buffer.from(link).toString('hex')}`
  net.add(
    finalizeEvent(
      { kind: 13194, created_at: 1, tags: [['encryption', 'nip44_v2 nip04']], content: 'pay_invoice get_balance' },
      wallet,
    ),
  )
  const shared = nip44.getConversationKey(wallet, pk(link))
  const answers: Record<string, unknown> = {
    get_balance: { result_type: 'get_balance', error: null, result: { balance: 123456 } },
    pay_invoice: { result_type: 'pay_invoice', error: { code: 'QUOTA_EXCEEDED', message: '' } },
  }
  const asked: Event[] = []
  net.subscribe([{ kinds: [23194] }], {
    onevent: (e) => {
      asked.push(e)
      const { method } = JSON.parse(nip44.decrypt(e.content, shared))
      if (!answers[method]) return
      const tags = [
        ['p', e.pubkey],
        ['e', e.id],
      ]
      const content = nip44.encrypt(JSON.stringify(answers[method]), shared)
      void net.publish(finalizeEvent({ kind: 23195, created_at: now(), tags, content }, wallet))
    },
  })
  const l = parseNwc(uri)!
  assert.equal((await nwcCall(l, 'get_balance', {})).result?.balance, 123456)
  await assert.rejects(
    nwcCall(l, 'pay_invoice', { invoice: 'x' }),
    (e: { code?: string }) => e.code === 'QUOTA_EXCEEDED',
  )
  await assert.rejects(nwcCall(l, 'get_info', {}, 300), (e: { code?: string }) => e.code === 'unknown')
  const [first] = asked
  assert.deepEqual(
    first!.tags.find((t) => t[0] === 'encryption'),
    ['encryption', 'nip44_v2'],
  )
  assert.deepEqual(
    first!.tags.find((t) => t[0] === 'p'),
    ['p', pk(wallet)],
  )
  assert.ok(Number(first!.tags.find((t) => t[0] === 'expiration')?.[1]) <= now() + 60, 'late requests are worthless')
  assert.equal(first!.pubkey, pk(link), 'the wallet never learns the key of the person')
})
