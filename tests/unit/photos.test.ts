import assert from 'node:assert/strict'
import test from 'node:test'
import { finalizeEvent } from 'nostr-tools'
import { config, readConfig } from '../../src/core/config'
import { forgetIdentity, useSecret } from '../../src/core/identity'
import { photoUrl, rememberPhoto, removeExpiredPhotos, removePhotosOf } from '../../src/core/photos'
import { buildPin, expiryOf, now, photosOf, photoTag } from '../../src/core/pins'
import { holdsContact } from '../../src/core/text'
import { key, pk, wait } from './helpers'

const sha256 = '49'.repeat(32)

test('Photos: only the address of the very file that was sent is accepted', () => {
  const url = `https://img.example.org/${sha256}`
  assert.equal(photoUrl({ url: `${url}.jpg`, sha256 }, sha256), `${url}.jpg`)
  assert.equal(photoUrl({ url, sha256 }, sha256), `${url}.jpg`, 'other apps need the ending')
  assert.equal(photoUrl({ url: `${url}.jpg?track=1#x`, sha256 }, sha256), `${url}.jpg`)
  for (const bad of [
    { url: `${url}.jpg`, sha256: 'ab'.repeat(32) },
    { url: 'https://img.example.org/other.jpg', sha256 },
    { url: `http://img.example.org/${sha256}.jpg`, sha256 },
    { url: `https://192.168.0.1/${sha256}.jpg`, sha256 },
    { url: `https://localhost/${sha256}.jpg`, sha256 },
    { url: `javascript:alert(1)//${sha256}.jpg`, sha256 },
    { url: 7, sha256 },
    {},
  ])
    assert.equal(photoUrl(bad, sha256), null, JSON.stringify(bad))
})

test('Photos: address and size travel with the note (NIP-92)', () => {
  const photo = { url: `https://img.example.org/${sha256}.jpg`, sha256, width: 1600, height: 900 }
  const author = key()
  const split = [{ pubkey: pk(author), relay: '', weight: 1 }]
  const e = finalizeEvent(buildPin({ text: 'Fahrrad', category: 'offer', board: 'verden', split, photo }), author)
  assert.equal(e.content, `Fahrrad\n\n${photo.url}\n\n#pinwall_verden`)
  assert.deepEqual(
    e.tags.find((t) => t[0] === 'imeta'),
    photoTag(photo),
  )
  assert.deepEqual(photosOf(e), [sha256])
  assert.equal(holdsContact(e.content), false, 'digits in the address are no phone number')
  assert.equal(readConfig({ photoServer: 'https://blossom.example/' }).photoServer, 'https://blossom.example')
  assert.equal(readConfig({ photoServer: 'javascript:alert(1)' }).photoServer, '')
})

test('Photos: one that hangs on two notes stays until both are gone', async () => {
  config.photoServer = 'https://blossom.example'
  const calls: string[] = []
  const real = globalThis.fetch
  globalThis.fetch = async (url, init) => {
    calls.push(`${init?.method} ${url}`)
    return new Response()
  }
  const author = useSecret(key(), 'generated')
  const photo = { url: `https://img.example.org/${sha256}.jpg`, sha256, width: 10, height: 10 }
  const pin = async (ttl: number) => {
    const split = [{ pubkey: author.pubkey, relay: '', weight: 1 }]
    const e = await author.sign(buildPin({ text: 'Rad', category: 'offer', board: 'verden', split, photo, ttl }))
    rememberPhoto(photo, author.pubkey, expiryOf(e))
    return e
  }
  const [first, second] = [await pin(86400), await pin(7 * 86400)]
  removePhotosOf(author, first)
  await wait(20)
  assert.deepEqual(calls, [])
  removePhotosOf(author, second)
  await wait(20)
  assert.deepEqual(calls, [`DELETE https://blossom.example/${sha256}`])

  rememberPhoto(photo, author.pubkey, now() - 5)
  rememberPhoto(photo, author.pubkey, now() + 500)
  await removeExpiredPhotos()
  assert.equal(calls.length, 1, 'the second note is still up')
  rememberPhoto({ ...photo, sha256: 'ab'.repeat(32) }, author.pubkey, now() - 5)
  await removeExpiredPhotos()
  assert.equal(calls[1], `DELETE https://blossom.example/${'ab'.repeat(32)}`)
  globalThis.fetch = real
  config.photoServer = ''
  forgetIdentity()
})
