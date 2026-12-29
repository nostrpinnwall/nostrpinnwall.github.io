// Enters your npub for donations into public/config.js and checks that zaps
// arrive: npm run setup -- npub1…
// Reads public profile data only and publishes nothing. NEVER enter your nsec here.
import { webcrypto } from 'node:crypto'
import { readFileSync, writeFileSync } from 'node:fs'
import { nip19, verifyEvent } from 'nostr-tools'
import WebSocket from 'ws'

globalThis.crypto ??= webcrypto

const stop = (text) => {
  console.error(`✗ ${text}`)
  process.exit(1)
}
const npub = (process.argv[2] ?? '').trim()
if (npub.startsWith('nsec')) stop('That is your SECRET key. Only the npub belongs here.')

let pubkey
try {
  const decoded = nip19.decode(npub)
  if (decoded.type === 'npub') pubkey = decoded.data
} catch {
  /* handled below */
}
if (!pubkey) stop('Usage: npm run setup -- npub1…')

const path = new URL('../public/config.js', import.meta.url)
const FIELD = /supportNpub: (['"])[^'"]*\1/
const text = readFileSync(path, 'utf8')
if (!FIELD.test(text)) stop('Cannot find supportNpub in public/config.js.')
writeFileSync(path, text.replace(FIELD, `supportNpub: '${npub}'`))
console.log('✓ npub entered in public/config.js')

/** The profiles one relay holds for this key. */
const askRelay = (url) =>
  new Promise((resolve) => {
    const events = []
    const socket = new WebSocket(url)
    const finish = () => {
      socket.terminate()
      resolve(events)
    }
    setTimeout(finish, 7000)
    socket.on('error', finish)
    socket.on('open', () => socket.send(JSON.stringify(['REQ', 'p', { kinds: [0], authors: [pubkey] }])))
    socket.on('message', (raw) => {
      const [type, , event] = JSON.parse(String(raw))
      if (type === 'EVENT' && event.pubkey === pubkey && verifyEvent(event)) events.push(event)
      if (type === 'EOSE') finish()
    })
  })

const relays = [...text.matchAll(/['"](wss:\/\/[^'"]+)['"]/g)].map((m) => m[1])
const [profile] = (await Promise.all(relays.map(askRelay))).flat().sort((a, b) => b.created_at - a.created_at)
if (!profile) stop('No relay knows a profile for this npub yet. Set a name and a Lightning address in Pinwall first.')
const address = JSON.parse(profile.content).lud16
if (!address) stop('The Nostr profile has no Lightning address, so donations cannot arrive.')

const [name, host] = address.split('@')
try {
  const info = await (await fetch(`https://${host}/.well-known/lnurlp/${name}`)).json()
  if (info.tag !== 'payRequest') throw new Error('not an LNURL-pay answer')
  console.log(`✓ ${address} accepts payments from ${Math.ceil(info.minSendable / 1000)} sat`)
  console.log(
    info.allowsNostr && info.nostrPubkey
      ? '✓ Zaps are receipted. Done.'
      : '! This wallet issues no zap receipts. Donations arrive but are not shown on the note.',
  )
} catch {
  stop(`The wallet behind ${address} does not answer.`)
}
process.exit(0)
