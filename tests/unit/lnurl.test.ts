import assert from 'node:assert/strict'
import { test } from 'node:test'
import { fakeInvoice } from '../../src/core/demo'
import { decodeLnurl, encodeLnurl, invoiceMsat, parsePayInfo, payInfo, payUrl, useLnurl } from '../../src/core/lnurl'
import { isLightningAddress } from '../../src/core/profiles'
import { world } from './helpers'

test('Invoices: amounts as in BOLT 11', () => {
  const tail =
    '1pvjluezpp5qqqsyqcyq5rqwzqfqqqsyqcyq5rqwzqfqqqsyqcyq5rqwzqfqypqdpl2pkx2ctnv5sxxmmwwd5kgetjypeh2ursdae8g6twvus8g6rfwvs8qun0dfjkxaq'
  assert.equal(invoiceMsat(`lnbc2500u${tail}`), 250000000)
  assert.equal(invoiceMsat(`lnbc20m${tail}`), 2000000000)
  assert.equal(invoiceMsat(`lnbc10n${tail}`), 1000)
  assert.equal(invoiceMsat(`lnbc9678785340p${tail}`), 967878534)
  assert.equal(invoiceMsat(`LNBC10N${tail.toUpperCase()}`), 1000)
  assert.equal(invoiceMsat(`lnbc${tail}`), null, 'no amount')
  assert.equal(invoiceMsat(`lntb10n${tail}`), null, 'Testnetz')
  assert.equal(invoiceMsat('javascript:alert(1)'), null)
  assert.equal(invoiceMsat(fakeInvoice(21000)), 21000)
})

test('Lightning addresses and LNURL answers are checked strictly', () => {
  assert.equal(payUrl('Anna@Wallet.de'), 'https://wallet.de/.well-known/lnurlp/anna')
  for (const bad of ['anna', 'a@b/c', 'a@b?x', '<x>@y.de', 'a b@c.de', '']) assert.equal(payUrl(bad), null, bad)
  assert.equal(payUrl('x@localhost:8080'), null, 'a stranger’s profile never reaches this machine')
  assert.ok(isLightningAddress('a+b@x-y.de'))
  const src = 'https://w.de/.well-known/lnurlp/a'
  const good = { tag: 'payRequest', callback: 'https://w.de/cb', minSendable: 1000, maxSendable: 1e9 }
  assert.ok(parsePayInfo(good, src))
  assert.equal(parsePayInfo({ ...good, callback: 'http://w.de/cb' }, src), null)
  assert.equal(parsePayInfo({ ...good, callback: 'javascript:x' }, src), null)
  assert.equal(parsePayInfo({ ...good, tag: 'withdrawRequest' }, src), null)
  assert.equal(parsePayInfo({ ...good, callback: 'http://127.0.0.1:1/x' }, src), null, 'no access to the home network')
  assert.equal(parsePayInfo({ ...good, allowsNostr: true, nostrPubkey: 'x' }, src)!.nostrPubkey, null)
})

test('LNURL: the example of NIP-57 reads and writes the same', () => {
  const example = 'lnurl1dp68gurn8ghj7um5v93kketj9ehx2amn9uh8wetvdskkkmn0wahz7mrww4excup0dajx2mrv92x9xp'
  assert.equal(decodeLnurl(example)?.href, 'https://stacker.news/.well-known/lnurlp/odell')
  assert.equal(encodeLnurl('https://stacker.news/.well-known/lnurlp/odell'), example)
  assert.equal(decodeLnurl(example.toUpperCase())?.host, 'stacker.news')
  for (const bad of ['', 'lnurl1', 'odell@stacker.news', 'lnurl1bbbbbbbbbbbbbbbb']) assert.equal(decodeLnurl(bad), null)
})

test('A wallet that was just set up is asked again', async () => {
  const w = await world()
  let ready = false
  useLnurl({ info: async () => (ready ? w.info : null), invoice: async () => '' })
  assert.equal(await payInfo('neu@demo.invalid'), null)
  ready = true
  assert.equal((await payInfo('neu@demo.invalid'))?.nostrPubkey, w.info.nostrPubkey)
})
