// End-to-end tests with several people, a local relay and simulated Lightning
// wallets. No connections to the outside.
//
// ONLY=regex      run matching tests (most build on the ones before)
// CHAOS=300       delay relay and wallets at random and slow the browser down
// SHOTS=folder    save screenshots
// SERVE=1         only start the surroundings, for tests in other browsers
import assert from 'node:assert/strict'
import { createHash, webcrypto } from 'node:crypto'

if (!globalThis.crypto) globalThis.crypto = webcrypto

import { createReadStream, existsSync, mkdirSync, readFileSync, statSync } from 'node:fs'
import { createServer } from 'node:http'
import { extname, join, normalize } from 'node:path'
import { fileURLToPath } from 'node:url'
import { bech32 } from '@scure/base'
import { finalizeEvent, generateSecretKey, getPublicKey, nip04, nip19, nip44, nip57 } from 'nostr-tools'
import { chromium } from 'playwright-core'
import { startRelay } from '../scripts/dev-relay.mjs'
import { patient } from './lib/patience.mjs'

const root = fileURLToPath(new URL('..', import.meta.url))
const shots = process.env.SHOTS
if (shots) mkdirSync(shots, { recursive: true })
const BASE = Number(process.env.PORTS) || 4555
const APP = BASE,
  HOST = BASE + 1,
  LN = BASE + 2,
  RELAY = BASE + 3
const CHAOS = Number(process.env.CHAOS) || 0
const relay = startRelay(RELAY, { jitter: CHAOS })
const hex = (b) => Buffer.from(b).toString('hex')

// Web servers: the app, and a foreign page that embeds it
const TYPES = {
  '.html': 'text/html',
  '.js': 'text/javascript',
  '.css': 'text/css',
  '.svg': 'image/svg+xml',
  '.json': 'application/json',
  '.png': 'image/png',
  '.woff2': 'font/woff2',
  '.webmanifest': 'application/manifest+json',
}
const house = generateSecretKey(),
  mod = generateSecretKey()
const appConfig = `window.PINWALL_CONFIG=${JSON.stringify({ supportNpub: nip19.npubEncode(getPublicKey(house)), supportChoices: [5, 10, 20], operator: 'Erika Muster', contact: 'hallo@example.org', relays: [relay.url], priceUrl: `http://127.0.0.1:${LN}/price`, sourceUrl: 'https://example.org/code', walletHosts: [`127.0.0.1:${LN}`] })}`
const app = createServer((q, s) => {
  const path = normalize(decodeURIComponent(new URL(q.url, 'http://x').pathname)).replace(/^(\.\.[/\\])+/, '')
  if (path === '/config.js') {
    s.setHeader('content-type', 'text/javascript')
    return s.end(appConfig)
  }
  const file = join(root, 'dist', path === '/' ? 'index.html' : path)
  if (!existsSync(file) || statSync(file).isDirectory()) {
    s.statusCode = 404
    return s.end()
  }
  s.setHeader('content-type', TYPES[extname(file)] ?? 'application/octet-stream')
  // Only in tests may wallets answer from this machine.
  if (path === '/')
    return s.end(readFileSync(file, 'utf8').replace("connect-src 'self'", "connect-src 'self' http://127.0.0.1:*"))
  createReadStream(file).pipe(s)
}).listen(APP, process.env.LAN ? '0.0.0.0' : '127.0.0.1')
const embedAttrs = `board="testverein" layout="list" theme="light" names="1" mods="${nip19.npubEncode(getPublicKey(mod))}" lang="de"`
const site = createServer((_q, s) => {
  s.setHeader('content-type', 'text/html; charset=utf-8')
  s.end(
    `<!doctype html><title>Verein</title><h1>Verein</h1><script src="http://localhost:${APP}/embed.js" async></script><pinwall-board ${embedAttrs} height="auto"></pinwall-board>`,
  )
}).listen(HOST, '127.0.0.1')

// Lightning: an LNURL server and an NWC wallet
const provider = generateSecretKey()
const invoices = new Map()
const paid = []
const charset = 'qpzry9x8gf2tvdw0s3jn54khce6mua7l'
const settle = (pr) => {
  const inv = invoices.get(pr)
  if (!inv || inv.paid) return false
  inv.paid = true
  paid.push(inv)
  if (inv.request)
    relay.store(
      finalizeEvent(
        nip57.makeZapReceipt({ zapRequest: JSON.stringify(inv.request), bolt11: pr, paidAt: new Date() }),
        provider,
      ),
    )
  return true
}
let greedy = false
const ln = createServer(async (q, s) => {
  if (CHAOS) await new Promise((r) => setTimeout(r, Math.random() * CHAOS))
  s.setHeader('access-control-allow-origin', '*')
  s.setHeader('content-type', 'application/json')
  const u = new URL(q.url, `http://127.0.0.1:${LN}`)
  const user = u.pathname.split('/').pop()
  // For the tests in other browsers: pay an invoice, read what the relay holds.
  if (u.pathname === '/test/settle') return s.end(JSON.stringify(settle(u.searchParams.get('pr'))))
  if (u.pathname === '/test/events') return s.end(JSON.stringify([...relay.events.values()]))
  if (u.pathname === '/price') return s.end(JSON.stringify({ EUR: 80000, USD: 100000 }))
  if (u.pathname.startsWith('/.well-known/lnurlp/'))
    return s.end(
      JSON.stringify({
        tag: 'payRequest',
        callback: `http://127.0.0.1:${LN}/pay/${user}`,
        minSendable: 1000,
        maxSendable: 1e11,
        metadata: '[]',
        allowsNostr: true,
        nostrPubkey: getPublicKey(provider),
      }),
    )
  if (u.pathname.startsWith('/pay/')) {
    const msat = Number(u.searchParams.get('amount'))
    const raw = u.searchParams.get('nostr')
    if (raw) assert.equal(nip57.validateZapRequest(raw), null)
    const tail = [
      ...createHash('sha512').update(String(Math.random())).digest(),
      ...createHash('sha512').update(String(Math.random())).digest(),
    ]
      .map((b) => charset[b % 32])
      .join('')
    const pr = `lnbc${(greedy ? 100 : 1) * msat * 10}p1${tail}`
    invoices.set(pr, { user, msat, request: raw ? JSON.parse(raw) : null })
    return s.end(JSON.stringify({ pr, routes: [] }))
  }
  s.statusCode = 404
  s.end('{}')
}).listen(LN, '127.0.0.1')

const walletKey = generateSecretKey(),
  linkKey = generateSecretKey()
const nwcUri = `nostr+walletconnect://${getPublicKey(walletKey)}?relay=${encodeURIComponent(relay.url)}&secret=${hex(linkKey)}`
relay.store(
  finalizeEvent(
    {
      kind: 13194,
      created_at: 1,
      tags: [['encryption', 'nip44_v2 nip04']],
      content: 'pay_invoice get_balance get_info',
    },
    walletKey,
  ),
)
const { WebSocket } = await import('ws')
const nwc = new WebSocket(relay.url)
let purse = 50000
let refuse = ''
nwc.on('open', () => nwc.send(JSON.stringify(['REQ', 'w', { kinds: [23194], '#p': [getPublicKey(walletKey)] }])))
nwc.on('message', (raw) => {
  const m = JSON.parse(String(raw))
  if (m[0] !== 'EVENT') return
  const e = m[2]
  const shared = nip44.getConversationKey(walletKey, e.pubkey)
  const call = JSON.parse(
    e.content.includes('?iv=') ? nip04.decrypt(walletKey, e.pubkey, e.content) : nip44.decrypt(e.content, shared),
  )
  const answer = () => {
    if (call.method === 'get_balance') return { result: { balance: purse * 1000 } }
    if (call.method !== 'pay_invoice') return { result: { alias: 'Test' } }
    if (refuse) return { error: { code: refuse, message: 'x' } }
    if (!settle(call.params.invoice)) return { error: { code: 'OTHER', message: 'x' } }
    purse -= invoices.get(call.params.invoice).msat / 1000
    return { result: { preimage: '00' } }
  }
  const reply = { result_type: call.method, ...answer() }
  relay.store(
    finalizeEvent(
      {
        kind: 23195,
        created_at: Math.floor(Date.now() / 1000),
        tags: [
          ['p', e.pubkey],
          ['e', e.id],
        ],
        content: nip44.encrypt(JSON.stringify(reply), shared),
      },
      walletKey,
    ),
  )
})
const card = (sk, name) =>
  relay.store(
    finalizeEvent(
      {
        kind: 0,
        created_at: 1,
        tags: [],
        content: JSON.stringify({ name, lud16: `${name.toLowerCase()}@127.0.0.1:${LN}` }),
      },
      sk,
    ),
  )
card(house, 'Betrieb')

if (process.env.SERVE) {
  console.log(`ready on ${APP}`)
  await new Promise(() => {})
}

// Helpers
const browser = await chromium.launch({
  executablePath: process.env.CHROME ?? '/usr/bin/chromium',
  args: ['--no-sandbox'],
})
const problems = []
/** `newcomer` keeps the welcome that everybody gets on their first visit. */
async function person(name, { url = `http://localhost:${APP}/?lang=de`, newcomer = false, ...options } = {}) {
  const context = await browser.newContext({ viewport: { width: 1200, height: 860 }, locale: 'de-DE', ...options })
  await context.route(
    (u) => !['localhost', '127.0.0.1'].includes(u.hostname),
    (r) => {
      problems.push(`${name}: unexpected request to the outside: ${r.request().url()}`)
      return r.abort()
    },
  )
  if (!newcomer) {
    await context.addInitScript(() => {
      try {
        localStorage.setItem('pinwall:introSeen', 'true')
      } catch {
        /* about:blank has no storage */
      }
    })
  }
  if (!CHAOS) context.setDefaultTimeout(patient(10000))
  const page = await context.newPage()
  if (CHAOS)
    await (await context.newCDPSession(page)).send('Emulation.setCPUThrottlingRate', { rate: 1 + Math.random() * 5 })
  page.on('pageerror', (e) => problems.push(`${name}: ${e.message}`))
  page.on('console', (m) => ['error', 'warning'].includes(m.type()) && problems.push(`${name}: ${m.text()}`))
  await page.goto(url)
  return page
}
let step = 0
const shot = async (page, name) =>
  shots && page.screenshot({ path: join(shots, `${String(++step).padStart(2, '0')}-${name}.png`) })
const events = (kind) => [...relay.events.values()].filter((e) => e.kind === kind)
const until = async (what, check, ms = 8000) => {
  const end = Date.now() + patient(ms)
  while (Date.now() < end) {
    if (await check()) return
    await new Promise((r) => setTimeout(r, 60))
  }
  throw new Error(`timed out: ${what}`)
}
/** Waits until an element has kept its height for half a second. */
const settled = async (locator) => {
  let height = 0
  let since = Date.now()
  await until('height settles', async () => {
    const now = await locator.evaluate((x) => x.offsetHeight)
    if (now !== height) since = Date.now()
    height = now
    return Date.now() - since > 500
  })
}
const profile = async (page, name, address) => {
  await page.goto(`http://localhost:${APP}/?lang=de#/settings`)
  if (await page.getByRole('button', { name: 'Neuen Schlüssel erzeugen' }).isVisible())
    await page.getByRole('button', { name: 'Neuen Schlüssel erzeugen' }).click()
  await page.fill('#name', name)
  await page.fill('#lud16', address)
  await page
    .locator('form', { has: page.locator('#lud16') })
    .getByRole('button', { name: 'Speichern' })
    .click()
  await page.getByText('Zaps kommen an').waitFor()
}
const tests = []
const test = (name, fn) => tests.push([name, fn])

// Tests
let nadine, tarek
test('Front page: finding a place, with both Erbachs on offer', async () => {
  nadine = await person('Nadine')
  await nadine.fill('#search', 'erbach')
  await nadine.locator('#results a', { hasText: 'Hessen' }).waitFor()
  assert.ok(await nadine.locator('#results a', { hasText: 'Baden-Württemberg' }).isVisible())
  await shot(nadine, 'suche')
  await nadine.locator('#results a', { hasText: 'Hessen' }).first().click()
  await nadine.getByRole('heading', { name: 'Erbach (Hessen)' }).waitFor()
  await nadine.getByText('Noch hängt hier nichts').waitFor()
})
test('First note without signing up: the key appears by itself', async () => {
  // The form is one empty line until somebody taps it.
  assert.equal(await nadine.getByRole('button', { name: 'Anpinnen' }).isVisible(), false)
  await nadine.locator('.blank textarea').click()
  await nadine.getByRole('button', { name: 'Anpinnen' }).click()
  await nadine.getByText('Schreib erst etwas auf den Zettel.').waitFor()
  await nadine.locator('.blank').getByRole('button', { name: 'Biete' }).click()
  await nadine.fill('.blank textarea', 'Bohrmaschine zu verleihen <img src=x onerror=alert(1)>')
  await nadine.getByPlaceholder('Name (freiwillig)').fill('Nadine')
  await nadine.locator('.blank').getByRole('button', { name: 'Mehr' }).click()
  await nadine.getByLabel('Danke-Vorschlag').fill('2000')
  await nadine.getByRole('button', { name: 'Anpinnen' }).click()
  const note = nadine.locator('.wall article')
  await note.waitFor()
  assert.equal(await note.locator('img').count(), 0, 'text never turns into HTML')
  await note.getByText('Nadine').waitFor()
  await nadine.getByText('liegt nur in diesem Browser').waitFor()
  const [e] = events(1)
  assert.equal(e.tags.filter((t) => t[0] === 'zap').length, 0, 'nobody donates unasked')
  assert.ok(e.tags.some((t) => t[0] === 't' && t[1] === 'pinwall_erbach_he'))
  assert.ok(e.tags.some((t) => t[0] === 'g' && t[1].length === 5))
  await shot(nadine, 'erster-zettel')
})
test('After a reload key, note and board are still there', async () => {
  await nadine.reload()
  await nadine.locator('.wall article', { hasText: 'Bohrmaschine' }).waitFor()
  assert.ok(await nadine.locator('.wall article .you').isVisible())
})
test('Entering and checking a Lightning address', () => profile(nadine, 'Nadine', `nadine@127.0.0.1:${LN}`))
test('A second person answers and Nadine sees it at once', async () => {
  await nadine.goto(`http://localhost:${APP}/?lang=de#/b/erbach-he`)
  tarek = await person('Tarek')
  await profile(tarek, 'Tarek', `tarek@127.0.0.1:${LN}`)
  await tarek.goto(`http://localhost:${APP}/?lang=de#/b/erbach-he`)
  await tarek.locator('.wall article').getByRole('link', { name: 'Antworten' }).click()
  await tarek.fill('#reply', 'Brauche ich Samstag, passt 10 Uhr?')
  await tarek.getByRole('button', { name: 'Senden' }).click()
  await tarek.locator('.answer', { hasText: 'Samstag' }).waitFor()
  await nadine.getByRole('link', { name: '1 Antwort' }).waitFor()
  await nadine.locator('.badge', { hasText: '1' }).waitFor()
})
test('Connecting a wallet, zapping, being asked once, donating', async () => {
  await tarek.goto(`http://localhost:${APP}/?lang=de#/settings`)
  await tarek.fill('#nwc', 'nostr+walletconnect://quatsch')
  await tarek.getByRole('button', { name: 'Verbinden' }).click()
  await tarek.getByText('kein gültiger Verbindungscode').waitFor()
  await tarek.fill('#nwc', nwcUri)
  await tarek.getByRole('button', { name: 'Verbinden' }).click()
  await tarek.getByText('Wallet verbunden').waitFor()
  // The number at the top is the money in the wallet, and it goes down when Tarek pays.
  await tarek.locator('.balance', { hasText: '50.000' }).waitFor()
  await tarek.goto(`http://localhost:${APP}/?lang=de#/b/erbach-he`)
  await tarek.locator('.wall article', { hasText: 'Bohrmaschine' }).locator('.zap').click()
  assert.equal(await tarek.inputValue('#zap-amount'), '2000')
  await tarek.getByText('1,60 €').waitFor()
  assert.equal(await tarek.locator('.split li').count(), 0)
  await tarek.fill('#zap-comment', 'Regale hängen!')
  await shot(tarek, 'zap')
  await tarek.getByRole('button', { name: /2.000 Sats aus deinem Wallet/ }).click()
  await tarek.getByText('2.000 Sats sind unterwegs!').waitFor()
  assert.deepEqual(
    paid.map((p) => [p.user, p.msat]),
    [['nadine', 2000000]],
    'without consent Nadine gets everything',
  )
  await shot(tarek, 'jackpot')
  assert.deepEqual(await tarek.locator('.wish button').allInnerTexts(), ['5 %', '10 %', '20 %', 'Nein, danke'])
  await tarek.locator('.wish').getByRole('button', { name: '5 %', exact: true }).click()
  await tarek.getByText('Ändern kannst du das jederzeit').waitFor()
  await tarek.locator('.dialog .btn.big').click()
  await nadine.locator('.pill.lit', { hasText: '2.000' }).waitFor()
  await tarek.locator('.balance', { hasText: '48.000' }).waitFor()
  assert.equal(await nadine.locator('.balance').isVisible(), false, 'no wallet connected, no number')
  await tarek.locator('.wall article', { hasText: 'Bohrmaschine' }).locator('.zap').click()
  await tarek.getByText('1.900 Sats').waitFor()
  await tarek.getByText('Freiwillige Spende an Pinwall').waitFor()
  await tarek.getByRole('button', { name: /2.000 Sats aus deinem Wallet/ }).click()
  await tarek.getByText('2.000 Sats sind unterwegs!').waitFor()
  assert.deepEqual(
    paid.slice(1).map((p) => [p.user, p.msat]),
    [
      ['nadine', 1900000],
      ['betrieb', 100000],
    ],
  )
  assert.equal(await tarek.locator('.wish').count(), 0, 'the question comes only once')
  await tarek.locator('.dialog .btn.big').click()
  await nadine.locator('.pill.lit', { hasText: '3.900' }).waitFor()
  await tarek.locator('.balance', { hasText: '46.000' }).waitFor()
})
test('Inbox: answer and zap reach Nadine', async () => {
  await nadine.locator('.bar').getByRole('button', { name: /Post/ }).click()
  await nadine.getByText('Tarek hat dir geantwortet').waitFor()
  await nadine.getByText('Tarek hat dir 2.000 Sats gezappt').waitFor()
  await nadine.getByText('Regale hängen!').waitFor()
})
test('Private messages: encrypted, both ways', async () => {
  await tarek.locator('.wall article .text').first().click()
  await tarek.getByRole('link', { name: 'Privat schreiben' }).first().click()
  await tarek.fill('#dm', 'Wo genau wohnst du?')
  await tarek.getByRole('button', { name: 'Senden' }).click()
  await tarek.locator('.chat .mine').waitFor()
  await nadine.locator('.mail a', { hasText: 'Wo genau' }).click()
  await nadine.fill('#dm', 'Gartenweg 7')
  await nadine.getByRole('button', { name: 'Senden' }).click()
  await tarek.locator('.chat .theirs', { hasText: 'Gartenweg 7' }).waitFor()
  await shot(tarek, 'privat')
  await until('encrypted copies for the senders', () => events(1059).length === 4)
  assert.ok(
    ![...relay.events.values()].some((e) => JSON.stringify(e).includes('Gartenweg')),
    'nothing readable on the relay',
  )
})
test('News counts even if the sender’s clock is slow', async () => {
  await nadine.goto(`http://localhost:${APP}/?lang=de#/inbox`)
  await nadine.getByText('Tarek hat dir geantwortet').waitFor()
  await nadine.goto(`http://localhost:${APP}/?lang=de#/b/erbach-he`)
  await nadine.locator('.wall article').first().waitFor()
  assert.equal(await nadine.locator('.badge').isVisible(), false)
  const root = events(1).find((e) => e.content.startsWith('Bohrmaschine'))
  relay.store(
    finalizeEvent(
      {
        kind: 1,
        created_at: Math.floor(Date.now() / 1000) - 600,
        tags: [
          ['e', root.id, '', 'root', root.pubkey],
          ['p', root.pubkey],
        ],
        content: 'Meine Uhr geht nach',
      },
      generateSecretKey(),
    ),
  )
  await nadine.locator('.badge', { hasText: '1' }).waitFor()
})
test('Sharing a ride: zapping an answer by QR code, without a wallet', async () => {
  const jonas = await person('Jonas'),
    meike = await person('Meike')
  await profile(meike, 'Meike', `meike@127.0.0.1:${LN}`)
  await jonas.fill('#search', 'Weserstadion')
  await jonas.locator('#results a', { hasText: 'Weserstadion' }).click()
  await jonas.locator('.blank textarea').click()
  await jonas.locator('.blank').getByRole('button', { name: 'Mitfahrt' }).click()
  await jonas.getByRole('button', { name: 'Anpinnen' }).click()
  await jonas.getByText('Trag Start und Ziel ein.').waitFor()
  await jonas.getByLabel('Von').fill('Verden')
  await jonas.getByLabel('Nach').fill('Weserstadion')
  const day = new Date(Date.now() + 3 * 86400000).toISOString().slice(0, 10)
  await jonas.getByLabel('Wann').fill(`${day}T13:30`)
  await jonas.fill('.blank textarea', 'Suche einen Platz zum Werder-Spiel')
  await jonas.getByRole('button', { name: 'Anpinnen' }).click()
  await jonas.locator('.wall .ride strong', { hasText: 'Verden' }).waitFor()
  assert.ok(!(await jonas.locator('.wall article .text').innerText()).includes('→'), 'the route is shown once')
  await meike.goto(`http://localhost:${APP}/?lang=de#/b/weserstadion`)
  await meike.locator('.wall article .text').click()
  await meike.fill('#reply', 'Ich nehme dich mit.')
  await meike.getByRole('button', { name: 'Senden' }).click()
  await jonas.getByRole('link', { name: '1 Antwort' }).click()
  await jonas.locator('.answer').getByRole('button', { name: 'Danke zappen' }).click()
  await jonas.selectOption('#zap-unit', 'fiat')
  await jonas.fill('#zap-amount', '8')
  await jonas.getByText('= 10.000 Sats').waitFor()
  await jonas.getByRole('button', { name: /QR-Code/ }).click()
  await jonas.locator('.qr').waitFor()
  await shot(jonas, 'qr')
  const code = async () =>
    decodeURIComponent((await jonas.locator('.qr-link').getAttribute('href')).replace('lightning:', ''))
  settle(await code())
  await jonas.getByText('10.000 Sats sind unterwegs!').waitFor()
  await jonas.locator('.wish').getByRole('button', { name: '5 %', exact: true }).click()
  await jonas.locator('.dialog .btn.big').click()
  await jonas.locator('.answer').getByRole('button', { name: 'Danke zappen' }).click()
  await jonas.fill('#zap-amount', '10000')
  await jonas.getByRole('button', { name: /QR-Code/ }).click()
  await jonas.locator('.qr').waitFor()
  settle(await code())
  await jonas.getByText('Diese 500 Sats gehen noch an: Freiwillige Spende an Pinwall').waitFor()
  await jonas.getByRole('button', { name: 'Überspringen' }).click()
  await jonas.getByText('9.500 Sats sind unterwegs!').waitFor()
  await jonas.locator('.dialog .btn.big').click()
  await jonas.locator('.answer .zaps', { hasText: '19.500' }).waitFor()
  await shot(jonas, 'mitfahrt')
  await jonas.context().close()
  await meike.context().close()
})
test('Inbox leads to the right note for zapped answers too', async () => {
  const nils = await person('Nils')
  await profile(nils, 'Nils', `nils@127.0.0.1:${LN}`)
  await nils.goto(`http://localhost:${APP}/?lang=de#/b/erbach-he`)
  await nils.locator('.wall article .text').first().click()
  await nils.fill('#reply', 'Ich hätte auch eine.')
  await nils.getByRole('button', { name: 'Senden' }).click()
  await tarek.goto(`http://localhost:${APP}/?lang=de#/b/erbach-he`)
  await tarek.locator('.wall article .text').first().click()
  await tarek.locator('.answer', { hasText: 'Ich hätte auch' }).getByRole('button', { name: 'Danke zappen' }).click()
  await tarek.getByRole('button', { name: /aus deinem Wallet/ }).click()
  await tarek.locator('.dialog .btn.big', { hasText: 'Schließen' }).click()
  await nils.locator('.bar').getByRole('button', { name: /Post/ }).click()
  await nils.getByText('Tarek hat dir 475 Sats gezappt').click()
  await nils.locator('.note.big', { hasText: 'Bohrmaschine' }).waitFor()
  await nils.context().close()
})
test('Malformed events and addresses crash nothing', async () => {
  const sk = generateSecretKey()
  const t = Math.floor(Date.now() / 1000)
  const bad = (created_at, tags, content = 'böse') =>
    relay.store(
      finalizeEvent(
        { kind: 1, created_at, tags: [['t', 'pinwall'], ['t', 'pinwall_erbach_he'], ...tags], content },
        sk,
      ),
    )
  bad(0, [])
  bad(-99999999999999, [])
  bad(t + 9999999, [])
  bad(t, [['expiration', '1e300']], 'Ablauf unendlich')
  bad(t, [['ride', '<b>A</b>', 'B', '99999999999999999']], 'Fahrt ins Nichts')
  bad(
    t,
    [
      ['price', '1e99', 'SAT'],
      ['zap', 'x'],
      ['g', '<script>'],
      ['category', '__proto__'],
    ],
    'Unsinn-Tags',
  )
  bad(t, [], `${'\u202e'.repeat(5) + 'x'.repeat(900)} javascript:alert(1) https://user:pw@example.org/%zz`)
  relay.store(
    finalizeEvent({ kind: 0, created_at: 2, tags: [], content: JSON.stringify({ name: { a: 1 }, lud16: ['x'] }) }, sk),
  )
  const p = await person('Angriff')
  await p.goto(`http://localhost:${APP}/?lang=de#/b/erbach-he`)
  await p.locator('.wall article', { hasText: 'Unsinn-Tags' }).waitFor()
  await p.locator('.wall article', { hasText: 'Bohrmaschine' }).waitFor()
  assert.equal(await p.locator('.wall article', { hasText: 'böse' }).count(), 0)
  assert.equal(await p.locator('.ride b, a[href^="javascript"]').count(), 0)
  assert.ok((await p.evaluate(() => document.documentElement.scrollWidth - innerWidth)) <= 0)
  for (const hash of [
    '#/%E0%A4%A',
    '#/p/note1kaputt',
    '#/b/',
    '#/b/<img>',
    '#/inbox/npub1x',
    '#/nearby/zzzzzzzzzzzzzzz',
    '#/__proto__/x',
  ]) {
    await p.goto(`http://localhost:${APP}/?lang=de${hash}`)
    await p.locator('main').waitFor()
  }
  await p.context().close()
})
test('An inflated invoice is not paid', async () => {
  greedy = true
  const before = paid.length
  await tarek.goto(`http://localhost:${APP}/?lang=de#/b/erbach-he`)
  await tarek.locator('.wall article', { hasText: 'Bohrmaschine' }).locator('.zap').click()
  await tarek.getByRole('button', { name: /aus deinem Wallet/ }).click()
  await tarek.getByText('Pinwall hat die Zahlung gestoppt').waitFor()
  greedy = false
  assert.equal(paid.length, before)
  await tarek.getByRole('button', { name: 'Schließen' }).click()
})
test('A wallet that refuses: the reason in plain words, and the same invoice as a QR code', async () => {
  const before = paid.length
  refuse = 'INSUFFICIENT_BALANCE'
  await tarek.goto(`http://localhost:${APP}/?lang=de#/b/erbach-he`)
  await tarek.locator('.wall article', { hasText: 'Bohrmaschine' }).locator('.zap').click()
  await tarek.getByRole('button', { name: '100', exact: true }).click()
  await tarek.getByRole('button', { name: /100 Sats aus deinem Wallet/ }).click()
  await tarek.getByText('nicht genug Guthaben').waitFor()
  await tarek.locator('.qr').waitFor()
  assert.equal(paid.length, before, 'nothing was paid')
  const pr = (await tarek.locator('a.qr-link').getAttribute('href')).replace('lightning:', '')
  settle(pr)
  await tarek.locator('dialog', { hasText: /unterwegs|gehen noch an/ }).waitFor()
  refuse = ''
  await tarek.keyboard.press('Escape')
})
test('Turning donations off: Nadine gets everything, own notes carry no split', async () => {
  await tarek.goto(`http://localhost:${APP}/?lang=de#/settings`)
  const share = tarek.getByRole('group', { name: 'Freiwillig spenden' }).getByRole('button')
  assert.deepEqual(await share.allInnerTexts(), ['Keine Spende', '5 %', '10 %', '20 %'])
  assert.equal(await share.nth(1).getAttribute('aria-pressed'), 'true')
  await share.nth(0).click()
  assert.equal(await share.nth(0).getAttribute('aria-pressed'), 'true')
  await tarek.goto(`http://localhost:${APP}/?lang=de#/b/erbach-he`)
  await tarek.locator('.wall article', { hasText: 'Bohrmaschine' }).locator('.zap').click()
  assert.equal(await tarek.locator('.split li').count(), 0)
  await tarek.getByRole('button', { name: '100', exact: true }).click()
  await tarek.getByRole('button', { name: /100 Sats aus deinem Wallet/ }).click()
  await tarek.getByText('100 Sats sind unterwegs!').waitFor()
  assert.deepEqual([paid.at(-1).user, paid.at(-1).msat], ['nadine', 100000])
  await tarek.locator('.dialog .btn.big').click()
  await tarek.fill('.blank textarea', 'Zettel ohne Anteil')
  await tarek.getByRole('button', { name: 'Anpinnen' }).click()
  await until('note on the relay', () => events(1).some((e) => e.content.startsWith('Zettel ohne Anteil')))
  assert.equal(
    events(1)
      .find((e) => e.content.startsWith('Zettel ohne Anteil'))
      .tags.filter((t) => t[0] === 'zap').length,
    0,
  )
})
test('Taking a note down removes it for everybody', async () => {
  await nadine.goto(`http://localhost:${APP}/?lang=de#/b/erbach-he`)
  await nadine.locator('.wall article', { hasText: 'Zettel ohne Anteil' }).waitFor()
  await tarek.locator('.wall article', { hasText: 'Zettel ohne Anteil' }).locator('.text').click()
  await tarek.getByRole('button', { name: 'Abhängen' }).click()
  await tarek.locator('.dialog').getByRole('button', { name: 'Abhängen' }).click()
  await nadine.locator('.wall article', { hasText: 'Zettel ohne Anteil' }).waitFor({ state: 'detached' })
  assert.ok(events(5).length === 1)
})
test('A profile from another Nostr app survives saving', async () => {
  const old = generateSecretKey()
  relay.store(
    finalizeEvent(
      {
        kind: 0,
        created_at: 5,
        tags: [],
        content: JSON.stringify({
          name: 'Alt',
          about: 'Mein Text',
          picture: 'https://x.invalid/a.png',
          nip05: 'a@b.c',
        }),
      },
      old,
    ),
  )
  const p = await person('Import')
  await p.goto(`http://localhost:${APP}/?lang=de#/settings`)
  await p.fill('#nsec', nip19.nsecEncode(old))
  await p.getByRole('button', { name: 'Verwenden' }).click()
  await until('name loaded', async () => (await p.inputValue('#name')) === 'Alt')
  await p.fill('#lud16', `alt@127.0.0.1:${LN}`)
  await p
    .locator('form', { has: p.locator('#lud16') })
    .getByRole('button', { name: 'Speichern' })
    .click()
  await p.getByText('Zaps kommen an').waitFor()
  const now = JSON.parse(events(0).find((e) => e.pubkey === getPublicKey(old)).content)
  assert.deepEqual(
    [now.about, now.picture, now.nip05, now.lud16],
    ['Mein Text', 'https://x.invalid/a.png', 'a@b.c', `alt@127.0.0.1:${LN}`],
  )
  await p.context().close()
})
test('Signing in with a browser extension (NIP-07)', async () => {
  const sk = generateSecretKey()
  const p = await person('Erweiterung')
  await p.context().exposeFunction('__sign', (t) => finalizeEvent(t, sk))
  await p.context().addInitScript((pubkey) => {
    window.nostr = { getPublicKey: async () => pubkey, signEvent: (t) => window.__sign(t) }
  }, getPublicKey(sk))
  await p.goto(`http://localhost:${APP}/?lang=de&x=1#/settings`)
  await p.getByRole('button', { name: 'Mit Browser-Erweiterung anmelden' }).click()
  await p.getByText(nip19.npubEncode(getPublicKey(sk))).waitFor()
  await p.goto(`http://localhost:${APP}/?lang=de&x=1#/b/verden`)
  await p.fill('.blank textarea', 'Mit Erweiterung')
  await p.getByRole('button', { name: 'Anpinnen' }).click()
  await p.locator('.wall article', { hasText: 'Mit Erweiterung' }).waitFor()
  assert.ok(events(1).some((e) => e.pubkey === getPublicKey(sk)))
  await p.context().close()
})
test('Embedded on another page: required name, notices, moderation, height', async () => {
  const p = await person('Einbettung', { url: `http://127.0.0.1:${HOST}/` })
  const f = p.frameLocator('pinwall-board iframe')
  await f.getByRole('heading', { name: 'Testverein' }).waitFor()
  await f.locator('.blank textarea').fill('Stehe am Landeplatz')
  // The form unfolds and the frame grows with it. A click in between can miss the button.
  await settled(p.locator('pinwall-board iframe'))
  await f.getByRole('button', { name: 'Anpinnen' }).click()
  await f.getByText('Auf dieser Pinnwand gehört ein Name dazu.').waitFor()
  await f.getByPlaceholder('Name', { exact: true }).fill('Toni')
  await f.getByRole('button', { name: 'Anpinnen' }).click()
  await f.locator('.wall article', { hasText: 'Stehe am Landeplatz' }).waitFor()
  await shot(p, 'einbettung')
  const e = events(1).find((x) => x.content.startsWith('Stehe am'))
  await until(
    'frame adapts its height',
    async () => (await p.locator('pinwall-board iframe').evaluate((x) => x.offsetHeight)) !== 640,
  )
  const scrolls = await f.locator('html').evaluate((x) => x.scrollHeight - x.clientHeight)
  assert.ok(scrolls <= 1, `no second scroll bar (${scrolls})`)
  await f.locator('.foot').getByRole('link', { name: 'Hinweise' }).click()
  await f.getByText('Pinwall ist nicht als gemeinnützig anerkannt').waitFor()
  assert.equal(
    await f.getByRole('link', { name: 'hallo@example.org' }).getAttribute('href'),
    'mailto:hallo@example.org',
  )
  await f.getByRole('button', { name: 'Einstellungen' }).click()
  await f.getByText('Aus Sicherheitsgründen verbindest du Wallets nur').waitFor()
  assert.equal(await f.locator('#nsec').count(), 0)
  await f.getByRole('link', { name: 'Zurück zur Pinnwand' }).click()
  await f.locator('.wall article', { hasText: 'Stehe am Landeplatz' }).waitFor()
  relay.store(
    finalizeEvent(
      {
        kind: 1984,
        created_at: Math.floor(Date.now() / 1000),
        tags: [
          ['e', e.id, 'spam'],
          ['p', e.pubkey],
        ],
        content: '',
      },
      mod,
    ),
  )
  // The author learns the reason, everybody else no longer sees the note.
  await f.getByText('Von der Moderation ausgeblendet').waitFor()
  const visitor = await person('Visitor', { url: `http://127.0.0.1:${HOST}/` })
  await visitor.frameLocator('pinwall-board iframe').getByText('Noch hängt hier nichts').waitFor()
  await visitor.waitForTimeout(700)
  assert.equal(await visitor.frameLocator('pinwall-board iframe').locator('.wall article').count(), 0)
  await visitor.context().close()
  await p.context().close()
})
test('Plain theme: transparent, in the page’s colour, answers aligned', async () => {
  const p = await person('Schlicht')
  await p.route(`http://localhost:${APP}/schlicht`, (r) =>
    r.fulfill({
      contentType: 'text/html',
      body: '<!doctype html><body style="background:#e8f0ea"><script src="embed.js" async></script><pinwall-board board="erbach-he" theme="plain" accent="#0f4c64" lang="de" height="auto"></pinwall-board>',
    }),
  )
  await p.goto(`http://localhost:${APP}/schlicht`)
  const f = p.frameLocator('pinwall-board iframe')
  await f.locator('.wall article', { hasText: 'Bohrmaschine' }).waitFor()
  assert.equal(await f.locator('body').evaluate((b) => getComputedStyle(b).backgroundColor), 'rgba(0, 0, 0, 0)')
  assert.equal(
    await f.getByRole('button', { name: 'Anpinnen' }).evaluate((b) => getComputedStyle(b).backgroundColor),
    'rgb(15, 76, 100)',
  )
  await shot(p, 'schlicht')
  await f.locator('.wall article', { hasText: 'Bohrmaschine' }).locator('.text').click()
  const box = await f
    .locator('.answer')
    .first()
    .evaluate((a) => [...a.children].map((c) => Math.round(c.getBoundingClientRect().left)))
  assert.equal(new Set(box).size, 1, 'name, text and buttons line up')
  await p.context().close()
})
test('The embed page hands out working code', async () => {
  await nadine.goto(`http://localhost:${APP}/?lang=de#/embed/erbach-he`)
  await nadine.selectOption('#e-layout', 'list')
  assert.equal(await nadine.locator('#e-accent').isVisible(), false)
  await nadine.selectOption('#e-theme', 'plain')
  await nadine.fill('#e-accent', 'rot')
  await nadine.locator('#e-accent').blur()
  await nadine.getByText('Farben bitte als').waitFor()
  await nadine.fill('#e-accent', '#0F4C64')
  await nadine.fill('#e-mods', 'npub-falsch')
  await nadine.locator('#e-mods').blur()
  await nadine.getByText('kein gültiger npub').waitFor()
  await nadine.fill('#e-mods', nip19.npubEncode(getPublicKey(mod)))
  await nadine.locator('#e-mods').blur()
  const code = await nadine.locator('pre', { hasText: 'embed.js' }).innerText()
  assert.match(code, new RegExp(`<script src="http://localhost:${APP}/embed.js" async></script>`))
  assert.match(code, /board="erbach-he" layout="list" theme="plain" accent="#0f4c64" mods="npub1/)
  await nadine.frameLocator('.stage iframe').locator('.wall article', { hasText: 'Bohrmaschine' }).waitFor()
  const p = await person('Baukasten')
  await p.route(`http://localhost:${APP}/probe`, (r) =>
    r.fulfill({ contentType: 'text/html', body: `<!doctype html>${code}` }),
  )
  await p.goto(`http://localhost:${APP}/probe`)
  await p.frameLocator('pinwall-board iframe').locator('.wall article', { hasText: 'Bohrmaschine' }).waitFor()
  await p.context().close()
})
test('Poster, nearby notes, English, small phone', async () => {
  await nadine.goto(`http://localhost:${APP}/?lang=de#/poster/erbach-he`)
  await nadine.locator('.poster .qr').waitFor()
  await shot(nadine, 'aushang')
  const near = await person('Umkreis', {
    geolocation: { latitude: 49.67, longitude: 8.99 },
    permissions: ['geolocation'],
  })
  await near.getByRole('button', { name: 'In meiner Nähe' }).click()
  await near.locator('.wall article', { hasText: 'Bohrmaschine' }).waitFor()
  assert.equal(
    await near.locator('.wall article', { hasText: 'Erweiterung' }).count(),
    0,
    'Verden is not around the corner',
  )
  await near.selectOption('#radius', '5')
  await near.locator('.wall article', { hasText: 'Bohrmaschine' }).waitFor()
  await near.context().close()
  const phone = await person('Phone', {
    url: `http://localhost:${APP}/?lang=en#/b/erbach-he`,
    viewport: { width: 320, height: 568 },
    locale: 'en-GB',
  })
  await phone.locator('.blank textarea').waitFor()
  await phone.locator('.wall article').first().waitFor()
  await shot(phone, 'handy-zu')
  await phone.locator('.blank textarea').click()
  await phone.getByRole('button', { name: 'Pin it' }).waitFor()
  await phone.locator('.wall article').first().waitFor()
  await shot(phone, 'handy')
  for (const hash of [
    '',
    '#/b/erbach-he',
    '#/settings',
    '#/embed/erbach-he',
    '#/inbox',
    '#/poster/erbach-he',
    '#/legal',
  ]) {
    await phone.goto(`http://localhost:${APP}/?lang=en${hash || '#/'}`)
    await phone.waitForTimeout(250)
    const wide = await phone.evaluate(() => document.documentElement.scrollWidth - 320)
    assert.ok(wide <= 0, `${hash}: page is ${wide}px too wide`)
    const cut = await phone.evaluate(() =>
      [...document.querySelectorAll('button,a,input,select,textarea')]
        .filter((e) => {
          const r = e.getBoundingClientRect()
          return r.width && !e.closest('.scroll,.strips,.sr') && (r.right > 321 || r.left < -1)
        })
        .map((e) => e.ariaLabel || e.textContent.trim().slice(0, 20) || e.id),
    )
    assert.deepEqual(cut, [], `${hash}: cut off`)
  }
  // Worst case: the narrowest phone, the demo badge and a five-digit balance.
  await phone.goto(`http://localhost:${APP}/?demo=1&lang=de#/b/weserstadion`)
  await phone.locator('.balance', { hasText: '50.000' }).waitFor()
  const right = await phone
    .locator('.bar nav button')
    .last()
    .evaluate((n) => Math.round(n.getBoundingClientRect().right))
  assert.ok(right <= 320, `header buttons end at ${right} of 320 pixels`)
  await phone.context().close()
})
test('English readers: demo, places, currency and switching languages', async () => {
  const p = await person('English', { url: `http://localhost:${APP}/`, locale: 'en-US' })
  await p.getByRole('heading', { name: 'How Pinwall works' }).waitFor()
  await p.fill('#search', 'harrogate')
  await p.locator('#results a', { hasText: 'England' }).waitFor()
  await p.fill('#search', 'springfield')
  await p.locator('#results a', { hasText: 'Illinois' }).waitFor()
  await p.fill('#search', 'erbach')
  await p.locator('#results a', { hasText: 'Hessen' }).waitFor()

  // Open suggestions cover the button below them until somebody taps elsewhere.
  await p.getByRole('heading', { name: 'How Pinwall works' }).click()
  assert.equal(await p.locator('#results').isVisible(), false)
  await p.getByRole('link', { name: 'See the demo' }).click()
  await p.getByRole('heading', { name: 'Harrogate' }).waitFor()
  const note = p.locator('.wall article', { hasText: 'Power drill to lend' })
  await note.waitFor()
  const wall = await p.locator('main').innerText()
  assert.doesNotMatch(wall, /[äöüß]|\b(und|Zettel|Danke)\b/, 'German words on the English board')
  await p.fill('.blank textarea', 'Looking for a ladder')
  await p.getByRole('button', { name: 'Pin it' }).click()
  await p.locator('.wall article', { hasText: 'ladder' }).getByText('1 answer').waitFor()

  await p.goto(`http://localhost:${APP}/#/b/erbach-he`)
  await p.locator('.wall article', { hasText: 'Bohrmaschine' }).locator('.zap').click()
  await p.getByText('$2.00').waitFor()
  await p.keyboard.press('Escape')

  await p.getByRole('button', { name: 'Deutsch' }).click()
  await p.getByPlaceholder('Schreib deinen Zettel …').waitFor()
  assert.equal(await p.evaluate(() => document.documentElement.lang), 'de')
  await p.reload()
  await p.getByPlaceholder('Schreib deinen Zettel …').waitFor()
  await p.getByRole('button', { name: 'English' }).click()
  await p.getByPlaceholder('Write your note …').waitFor()
  await p.context().close()
})
test('First visit: a guided demo explains the board and leads back to it', async () => {
  const before = relay.events.size
  const p = await person('Newcomer', { url: `http://localhost:${APP}/?lang=de#/b/erbach-he`, newcomer: true })
  await p.getByRole('heading', { name: 'Neu bei Pinwall?' }).waitFor()
  await shot(p, 'welcome')
  await p.getByRole('button', { name: 'Vorführung starten' }).click()
  const tour = p.locator('.tour')
  await tour.getByText('Schritt 1 von 5').waitFor()
  await tour.getByRole('button', { name: 'Weiter' }).click()
  await p.fill('.blank textarea', 'Suche eine Leiter')
  await p.getByRole('button', { name: 'Anpinnen' }).click()
  await tour.getByText('Schritt 3 von 5').waitFor()
  await p.locator('.wall article', { hasText: 'Leiter' }).getByText('1 Antwort').click()
  await tour.getByText('Schritt 4 von 5').waitFor()
  await shot(p, 'tour')
  await p.locator('.answer').getByRole('button', { name: 'Danke zappen' }).click()
  await p.locator('.dialog.zap button[type=submit]').click()
  await p.locator('.dialog .btn.big', { hasText: 'Schließen' }).click()
  await tour.getByText('Schritt 5 von 5').waitFor()
  await tour.getByRole('button', { name: 'Zur echten Pinnwand' }).click()
  await p.locator('.wall article', { hasText: 'Bohrmaschine' }).waitFor()
  assert.equal(new URL(p.url()).hash, '#/b/erbach-he')
  assert.equal(await p.locator('.demo-tag, dialog, .tour').count(), 0, 'the welcome comes only once')
  assert.equal(relay.events.size, before, 'nothing from the demo reaches the relay')
  await p.reload()
  await p.locator('.wall article').first().waitFor()
  assert.equal(await p.locator('dialog').count(), 0)
  await p.context().close()
})
test('Guided demo on a phone, on a copy with a single board', async () => {
  const p = await person('Phone tour', { url: 'about:blank', newcomer: true, viewport: { width: 360, height: 740 } })
  await p.route('**/config.js', (r) =>
    r.fulfill({ contentType: 'text/javascript', body: appConfig.replace('{', '{"boards":["bruchsal"],') }),
  )
  await p.goto(`http://localhost:${APP}/?lang=de`)
  await p.getByRole('button', { name: 'Vorführung starten' }).click()
  await p.locator('.wall article', { hasText: 'Bohrmaschine' }).waitFor()
  await p.locator('.tour').getByRole('button', { name: 'Weiter' }).click()
  await p.fill('.blank textarea', 'Suche eine Leiter')
  await p.getByRole('button', { name: 'Anpinnen' }).click()
  await p.locator('.wall article', { hasText: 'Leiter' }).getByText('1 Antwort').click()
  const zap = p.locator('.answer').getByRole('button', { name: 'Danke zappen' })
  await until('the panel leaves the button free', async () => {
    const [button, panel] = [await zap.boundingBox(), await p.locator('.tour').boundingBox()]
    return button && panel && button.y > 60 && button.y + button.height < panel.y
  })
  await p.locator('.tour').getByRole('button', { name: 'Überspringen' }).click()
  await p.getByRole('heading', { name: 'Bruchsal' }).waitFor()
  assert.equal(await p.locator('.demo-tag').count(), 0)
  await p.context().close()
})
test('Reports hide a note by themselves, the author learns why, a moderator brings it back', async () => {
  const author = await person('Author')
  await author.goto(`http://localhost:${APP}/?lang=de#/b/meldeprobe`)
  await author.fill('.blank textarea', 'Umstrittener Zettel')
  await author.getByRole('button', { name: 'Anpinnen' }).click()
  await author.locator('.wall article', { hasText: 'Umstritten' }).waitFor()
  const neighbours = []
  for (const name of ['Eins', 'Zwei', 'Drei']) {
    const p = await person(name)
    await p.goto(`http://localhost:${APP}/?lang=de#/b/meldeprobe`)
    await p.fill('.blank textarea', `Zettel von ${name}`)
    await p.getByRole('button', { name: 'Anpinnen' }).click()
    await p.locator('.wall article', { hasText: `Zettel von ${name}` }).waitFor()
    neighbours.push(p)
  }
  const reader = await person('Reader')
  await reader.goto(`http://localhost:${APP}/?lang=de#/b/meldeprobe`)
  const note = (p) => p.locator('.wall article', { hasText: 'Umstrittener' })
  await note(reader).waitFor()
  for (const [i, p] of neighbours.entries()) {
    await note(p).locator('.text').click()
    await p.locator('.actions:not(.minor)').getByRole('button', { name: 'Melden' }).click()
    await p.getByRole('button', { name: 'Spam' }).click()
    if (i < 2) assert.equal(await note(reader).count(), 1, 'two reports are not enough')
    await until('report on the relay', () => events(1984).filter((e) => e.tags.some((x) => x[2] === 'spam')).length > i)
  }
  await note(reader).waitFor({ state: 'detached' })
  await author.getByText('Automatisch ausgeblendet, weil 3 Leute').waitFor()
  await author.getByText('hallo@example.org').first().waitFor()

  const m = await person('Moderator', { url: 'about:blank' })
  await m.route('**/config.js', (r) =>
    r.fulfill({
      contentType: 'text/javascript',
      body: appConfig.replace('{', `{"moderators":["${getPublicKey(mod)}"],`),
    }),
  )
  await reader.route('**/config.js', (r) =>
    r.fulfill({
      contentType: 'text/javascript',
      body: appConfig.replace('{', `{"moderators":["${getPublicKey(mod)}"],`),
    }),
  )
  await m.goto(`http://localhost:${APP}/?lang=de#/settings`)
  await m.fill('#nsec', nip19.nsecEncode(mod))
  await m.getByRole('button', { name: 'Verwenden' }).click()
  await m.goto(`http://localhost:${APP}/?lang=de#/b/meldeprobe`)
  await note(m).locator('.reported').waitFor()
  await note(m).locator('.text').click()
  await m.getByRole('button', { name: 'Zeigen lassen' }).click()
  await reader.reload()
  await note(reader).waitFor()
  for (const p of [author, reader, m, ...neighbours]) await p.context().close()
})
test('Legal notice and privacy name the operator and every service', async () => {
  await nadine.goto(`http://localhost:${APP}/?lang=de#/b/erbach-he`)
  await nadine.locator('.foot').getByRole('link', { name: 'Datenschutz' }).click()
  await nadine.getByRole('heading', { name: 'Wer verantwortlich ist' }).waitFor()
  const text = await nadine.locator('main').innerText()
  for (const part of ['Erika Muster', 'hallo@example.org', '127.0.0.1', 'Art. 6']) assert.ok(text.includes(part), part)
  await nadine.locator('.foot').getByRole('link', { name: 'Impressum' }).click()
  await nadine.getByText('Digital Services Act').waitFor()
})
test('Two looks: pinball, moving notes, colours, lights and a random town', async () => {
  const p = await person('Playful', { url: `http://localhost:${APP}/?lang=de#/` })
  const ink = () => p.evaluate(() => getComputedStyle(document.body).backgroundColor)
  assert.equal(await ink(), 'rgb(253, 248, 234)')

  // Nothing moves until somebody taps the logo. Then a round is played to its end.
  const table = p.locator('.pinball')
  const picture = () => table.locator('canvas').evaluate((c) => c.toDataURL().length)
  const still = await picture()
  await p.waitForTimeout(600)
  assert.equal(await picture(), still)
  await table.locator('canvas').click()
  await until('a round runs', async () => (await table.innerText()).trim() === '')
  await p.keyboard.press('ArrowLeft')
  await p.keyboard.press('ArrowRight')
  await until('the ball is back on its pin', async () => (await table.innerText()).trim() !== '', 15000)

  // Colour or black and white, light or dark: at once, and remembered.
  const turns = (colour) => until(`the page turns ${colour}`, async () => (await ink()) === colour)
  await p.getByRole('button', { name: 'Hell oder dunkel' }).click()
  await turns('rgb(16, 18, 22)')
  const colours = p.getByRole('switch', { name: 'Farben' })
  assert.equal(await colours.getAttribute('aria-checked'), 'true')
  await colours.click()
  assert.equal(await colours.getAttribute('aria-checked'), 'false')
  await turns('rgb(10, 10, 10)')
  await p.reload()
  await p.locator('.hero').waitFor()
  assert.equal(await ink(), 'rgb(10, 10, 10)', 'the choice is remembered')
  await p.goto(`http://localhost:${APP}/?lang=de#/settings`)
  await p.selectOption('#look', 'bright')
  await turns('rgb(16, 18, 22)')
  await p.goto(`http://localhost:${APP}/?lang=de#/`)

  await p.locator('.hero').getByRole('button', { name: 'Überrasch mich' }).click()
  await p.locator('.blank').waitFor()
  assert.match(new URL(p.url()).hash, /^#\/b\/[a-z0-9-]+$/)

  await p.goto(`http://localhost:${APP}/?lang=de#/b/erbach-he`)
  const note = p.locator('.wall article', { hasText: 'Bohrmaschine' })
  await note.waitFor()
  const before = await note.boundingBox()
  await p.mouse.move(before.x + before.width / 2, before.y + 14)
  await p.mouse.down()
  await p.mouse.move(before.x + before.width / 2 + 90, before.y + 74, { steps: 5 })
  await p.mouse.up()
  await p.waitForTimeout(200)
  const after = await note.boundingBox()
  assert.ok(after.x - before.x > 80 && after.y - before.y > 50, 'the note moved')
  assert.match(p.url(), /#\/b\/erbach-he$/, 'letting go does not open it')
  await p.getByRole('button', { name: 'Aufräumen' }).click()
  await until('the note is back', async () => Math.abs((await note.boundingBox()).x - before.x) < 4)
  await note.locator('.text').click()
  await p.locator('.note.big').waitFor()
  await p.context().close()

  // On a phone a ball in the corner leads back to the form.
  const phone = await person('Thumb', {
    url: `http://localhost:${APP}/?demo=1&lang=de#/b/erbach-he`,
    viewport: { width: 390, height: 780 },
  })
  await phone.locator('.wall article').first().waitFor()
  const back = phone.getByRole('button', { name: 'Zettel schreiben' })
  assert.equal(await back.isVisible(), false, 'the form is in sight')
  await phone.mouse.wheel(0, 1200)
  await back.click()
  await until('the form is open', () => phone.getByRole('button', { name: 'Anpinnen' }).isVisible())
})
test('Info button: what the symbols mean, and the way into the demo and back', async () => {
  const p = await person('Curious', { url: `http://localhost:${APP}/?lang=de#/b/erbach-he` })
  await p.locator('.blank').waitFor()
  for (const name of ['Alles', 'Biete', 'Suche', 'Mitfahrt', 'Sonstiges'])
    assert.ok(await p.locator('.chips.scroll .chip', { hasText: name }).locator('svg').isVisible(), `symbol of ${name}`)
  await p.getByRole('button', { name: 'Was bedeutet was?' }).click()
  const page = p.getByRole('dialog', { name: 'Was bedeutet was?' })
  assert.equal(await page.locator('.legend li').count(), 7)
  await page.getByRole('link', { name: 'Vorführung starten' }).click()
  await p.locator('.tour').waitFor()
  await p.getByRole('button', { name: 'Überspringen' }).click()
  await until('back on the real board', () => /^[^?]*#\/b\/erbach-he$/.test(p.url()))

  // The narrowest phone: every category in sight, no word wider than its button.
  await p.setViewportSize({ width: 320, height: 640 })
  const tight = await p
    .locator('.chips.scroll .chip')
    .evaluateAll((all) =>
      all
        .filter((c) => c.scrollWidth > c.clientWidth || c.getBoundingClientRect().right > innerWidth)
        .map((c) => c.textContent),
    )
  assert.deepEqual(tight, [])
  await p.context().close()
})
test('First steps: somebody who knows nothing backs up the key and can receive thanks', async () => {
  const p = await person('Newbie', { url: `http://localhost:${APP}/?lang=de#/b/erste-schritte` })
  const next = (name) => p.locator('.guide').getByRole('link', { name, exact: true }).click()
  await p.fill('.blank textarea', 'Mein allererster Zettel')
  await p.getByRole('button', { name: 'Anpinnen' }).click()
  await p.getByRole('link', { name: 'Jetzt sichern' }).click()

  await p.getByRole('heading', { name: 'Was ist mein Schlüssel?' }).waitFor()
  assert.equal(await p.getByText('nsec1').count(), 0, 'the key is not on the first page')
  await next('Weiter')
  await p.evaluate(() => {
    window.print = () => {
      window.printed = document.querySelector('.keycard').textContent
      dispatchEvent(new Event('afterprint'))
    }
  })
  await p.getByRole('link', { name: 'Ich habe ihn schon gesichert' }).waitFor()
  await p.getByRole('button', { name: 'Schlüssel ausdrucken' }).click()
  assert.match(await p.evaluate(() => window.printed), /nsec1[a-z0-9]{58}/)
  assert.equal(await p.locator('.keycard').isVisible(), false, 'the paper is not on the screen')
  await p.getByRole('button', { name: 'Schlüssel anzeigen' }).click()
  const nsec = await p.locator('.code-line code').innerText()
  assert.match(nsec, /^nsec1[a-z0-9]{58}$/)
  await p.getByRole('button', { name: 'Schlüssel verbergen' }).click()
  assert.equal(await p.getByText(nsec).count(), 0)
  await next('Weiter zur Probe')
  const wrong = nsec.endsWith('qqqq') ? 'pppp' : 'qqqq'
  await p.fill('#key-end', wrong)
  await p.getByRole('button', { name: 'Prüfen' }).click()
  await p.getByText('Das passt nicht').waitFor()
  await p.fill('#key-end', nsec.slice(-4))
  await p.getByRole('button', { name: 'Prüfen' }).click()
  await p.getByRole('heading', { name: 'Dein Schlüssel ist gesichert' }).waitFor()

  await next('Danke empfangen')
  await next('Weiter')
  const apps = p.locator('.apps a')
  assert.equal(await apps.count(), 3)
  for (const a of await apps.all()) {
    assert.match(await a.getAttribute('href'), /^https:\/\//)
    assert.match(await a.getAttribute('rel'), /noopener/)
  }
  await next('App ist eingerichtet')
  await next('Weiter')
  await p.fill('#lud16', 'keine adresse')
  await p.getByRole('button', { name: 'Prüfen und speichern' }).click()
  await p.getByText('keine gültige Lightning-Adresse').waitFor()
  await p.fill('#lud16', `neu@127.0.0.1:${LN}`)
  await p.getByRole('button', { name: 'Prüfen und speichern' }).click()
  await p.getByRole('heading', { name: 'Fertig, Danke kann kommen' }).waitFor()
  await p.goto(`http://localhost:${APP}/?lang=de#/start`)
  await until('all three are done', async () => (await p.locator('.todo .done').count()) === 3)

  // The page address never carries the key, and a frame never shows it.
  await p.goto(`http://localhost:${APP}/?lang=de&embed=1&board=erste-schritte#/start/key/2`)
  await p.getByRole('link', { name: 'In Pinwall öffnen' }).waitFor()
  assert.ok(!(await p.content()).includes(nsec))
  await p.context().close()
})
test('Thanking somebody without a wallet: a kind word instead of a dead end', async () => {
  const a = await person('Ohne Wallet', { url: `http://localhost:${APP}/?lang=de#/b/ohne-wallet` })
  await a.fill('.blank textarea', 'Habe Rhabarber übrig')
  await a.getByRole('button', { name: 'Anpinnen' }).click()
  await a.locator('.wall article').waitFor()
  const b = await person('Dankbar', { url: `http://localhost:${APP}/?lang=de#/b/ohne-wallet` })
  await b.locator('.wall article .text').click()
  await b.locator('.actions').first().getByRole('button', { name: 'Danke zappen' }).click()
  await b.getByText('hat noch kein Wallet eingerichtet').waitFor()
  await b.locator('dialog').getByRole('link', { name: 'Privat schreiben' }).click()
  await until('the message page is open', () => /#\/inbox\/npub1/.test(b.url()))
  await a.context().close()
  await b.context().close()
})
test('Demo money goes down with every thank-you and runs out', async () => {
  const p = await person('Spieler', { url: `http://localhost:${APP}/?demo=1&lang=de#/b/erbach-he` })
  const money = p.locator('.balance')
  await money.filter({ hasText: '50.000' }).waitFor()
  await p.locator('.wall article .text').first().click()
  const pay = async (sats) => {
    await p.locator('.actions .btn').first().click()
    await p.fill('#zap-amount', String(sats))
    await p.locator('dialog button[type=submit]').click()
  }
  await pay(2000)
  await p.getByText('2.000 Sats sind unterwegs!').waitFor()
  await money.filter({ hasText: '48.000' }).waitFor()
  await p.locator('.dialog .btn.big').click()
  await pay(90000)
  // Large amounts need a second yes.
  await p.getByRole('button', { name: 'Ja, zahlen' }).click()
  await p.getByText('Dein Spielgeld reicht dafür nicht').waitFor()
  assert.match(await money.innerText(), /48\.000/)
  await p.context().close()
})
test('Donation page: a QR code for the address in config.js, and a share of every zap', async () => {
  const withAddress = (r) =>
    r.fulfill({
      contentType: 'text/javascript',
      body: appConfig.replace('{', '{"supportAddress":"donate@wallet.example",'),
    })
  const p = await person('Donor', { url: 'about:blank' })
  await p.route('**/config.js', withAddress)
  await p.goto(`http://localhost:${APP}/?lang=de`)
  await p.locator('.foot').getByRole('link', { name: 'Spenden' }).click()
  await p.getByRole('heading', { name: 'Einmal spenden' }).waitFor()
  const href = await p.locator('.donate .qr-link').getAttribute('href')
  const { prefix, words } = bech32.decode(href.replace('lightning:', ''), 2000)
  assert.equal(prefix, 'lnurl')
  assert.equal(Buffer.from(bech32.fromWords(words)).toString(), 'https://wallet.example/.well-known/lnurlp/donate')
  assert.equal(await p.locator('.donate .qr').count(), 1)
  assert.equal(
    await p.locator('.chip[aria-pressed=true]').textContent(),
    'Keine Spende',
    'nothing is chosen in advance',
  )
  await p.locator('.chip', { hasText: '10 %' }).click()
  await p.reload()
  assert.match(await p.locator('.chip[aria-pressed=true]').textContent(), /^10/)
  await shot(p, 'spenden')
  await p.goto(`http://localhost:${APP}/?lang=de&embed=1&board=verden`)
  await p.locator('.foot').getByRole('link', { name: 'Hinweise' }).waitFor()
  assert.equal(await p.locator('.foot').getByRole('link', { name: 'Spenden' }).count(), 0, 'not on other websites')
  await p.context().close()
  const without = await person('No address')
  assert.equal(await without.locator('.foot').getByRole('link', { name: 'Spenden' }).count(), 0)
  await without.context().close()
})
test('A picture loads on request and stays when an answer arrives', async () => {
  const p = await person('Photographer')
  const picture = `https://${nip19.npubEncode(getPublicKey(generateSecretKey()))}.pictures.example/bike.png`
  let loaded = 0
  await p.context().route(picture, (r) => {
    loaded++
    return r.fulfill({
      contentType: 'image/svg+xml',
      body: '<svg xmlns="http://www.w3.org/2000/svg" width="40" height="30"/>',
    })
  })
  await p.goto(`http://localhost:${APP}/?lang=de#/b/fulda`)
  await p.fill('.blank textarea', `Fahrrad abzugeben ${picture}`)
  await p.getByRole('button', { name: 'Anpinnen' }).click()
  const card = p.locator('.wall article', { hasText: 'Fahrrad abzugeben' })
  await card.waitFor()
  assert.equal(await card.locator('.text button, .text img').count(), 0, 'only a link on the board')
  await card.getByText('Antwort').click()
  const button = p.getByRole('button', { name: 'Bild laden von pictures.example' })
  await button.waitFor()
  assert.equal(loaded, 0, 'nothing is loaded without a tap')
  await button.click()
  await p.locator('.note.big .photo').waitFor()
  await p.fill('#reply', 'Ist es noch da?')
  await p.getByRole('button', { name: 'Senden' }).click()
  await p.locator('.answer', { hasText: 'Ist es noch da?' }).waitFor()
  assert.equal(await p.locator('.note.big .photo').count(), 1, 'the picture is still there')
  await p.context().close()
})
test('Uploading a photo: smaller, without its location, and gone with the note', async () => {
  const p = await person('Uploader', { url: 'about:blank' })
  await p.route('**/config.js', (r) =>
    r.fulfill({
      contentType: 'text/javascript',
      body: appConfig.replace(
        '{',
        '{"photoServer":"https://blossom.photos.example/","photoTerms":"https://photos.example/tos",',
      ),
    }),
  )
  const calls = []
  let broken = true
  await p.context().route('https://blossom.photos.example/**', (r) => {
    const q = r.request()
    const body = q.postDataBuffer()
    const permit = JSON.parse(Buffer.from(q.headers().authorization.replace('Nostr ', ''), 'base64url'))
    calls.push({ method: q.method(), path: new URL(q.url()).pathname, body, permit })
    const headers = { 'access-control-allow-origin': '*' }
    if (q.method() !== 'PUT') return r.fulfill({ status: 200, headers })
    if (broken) return r.fulfill({ status: 500, headers, body: 'out of order' })
    const sha256 = createHash('sha256').update(body).digest('hex')
    return r.fulfill({ status: 201, headers, json: { url: `https://img.photos.example/${sha256}.jpg`, sha256 } })
  })
  await p
    .context()
    .route('https://img.photos.example/**', (r) =>
      r.fulfill({ contentType: 'image/jpeg', body: calls.findLast((c) => c.method === 'PUT').body }),
    )
  await p.goto(`http://localhost:${APP}/?lang=de#/b/marburg`)
  const camera = await p.evaluate(async () => {
    const canvas = Object.assign(document.createElement('canvas'), { width: 2400, height: 1200 })
    canvas.getContext('2d').fillRect(0, 0, 900, 900)
    const blob = await new Promise((done) => canvas.toBlob(done, 'image/jpeg'))
    return [...new Uint8Array(await blob.arrayBuffer())]
  })
  // An EXIF segment right after the start of the file, where cameras put the location.
  const secret = Buffer.from('Exif\0\0GPS 49.1190 N 8.5980 E')
  const exif = Buffer.concat([Buffer.from([0xff, 0xe1, 0, secret.length + 2]), secret])
  const buffer = Buffer.concat([Buffer.from(camera.slice(0, 2)), exif, Buffer.from(camera.slice(2))])
  const file = p.locator('.blank input[type=file]')
  await p.fill('.blank textarea', 'Schrank abzugeben')

  await file.setInputFiles({ name: 'notes.jpg', mimeType: 'image/jpeg', buffer: Buffer.from('no picture') })
  await p.getByText('Dieses Bild kann dein Browser nicht lesen').waitFor()
  await file.setInputFiles({ name: 'cupboard.jpg', mimeType: 'image/jpeg', buffer })
  await p.locator('.photo-preview canvas').waitFor()
  await p.getByText('Das Foto wird öffentlich und liegt bei photos.example').waitFor()
  assert.equal(calls.length, 0, 'choosing a photo sends nothing')

  await p.getByRole('button', { name: 'Anpinnen' }).click()
  await p.getByText('Das Foto ließ sich nicht hochladen').waitFor()
  assert.equal(await p.inputValue('.blank textarea'), 'Schrank abzugeben', 'nothing gets lost')
  assert.ok(!events(1).some((e) => e.content.includes('Schrank abzugeben')))
  broken = false
  await p.getByRole('button', { name: 'Anpinnen' }).click()
  const card = p.locator('.wall article', { hasText: 'Schrank abzugeben' })
  await card.locator('.photo-tag').waitFor()
  assert.equal(await p.locator('.photo-preview').isVisible(), false)

  const { body, permit } = calls.at(-1)
  assert.ok(buffer.includes('GPS 49.1190') && !body.includes('GPS') && !body.includes('Exif'), 'the location is gone')
  const note = events(1).find((e) => e.content.includes('Schrank abzugeben'))
  const sha256 = createHash('sha256').update(body).digest('hex')
  assert.deepEqual(
    note.tags.find((x) => x[0] === 'imeta'),
    ['imeta', `url https://img.photos.example/${sha256}.jpg`, 'm image/jpeg', `x ${sha256}`, 'dim 1600x800'],
  )
  assert.deepEqual([permit.kind, permit.pubkey], [24242, note.pubkey])
  assert.ok(
    permit.tags.some((x) => x[0] === 'x' && x[1] === sha256),
    'the permission covers this photo only',
  )

  // No server deletes a photo when its note expires, so the next visit does.
  await p.evaluate(() => {
    const [entry] = JSON.parse(localStorage.getItem('pinwall:photos'))
    if (entry.until * 1000 < Date.now() + 86400000) throw new Error('expires too early')
    localStorage.setItem('pinwall:photos', JSON.stringify([{ ...entry, until: 1 }]))
  })
  await p.reload()
  await until('expired photo deleted', () => calls.at(-1).method === 'DELETE' && calls.at(-1).path === `/${sha256}`)
  await until('list is empty', async () => (await p.evaluate(() => localStorage.getItem('pinwall:photos'))) === '[]')
  calls.pop()

  await card.getByText('Antwort').click()
  await p.locator('.note.big .photo-tag, .note.big .text button').first().waitFor()
  await p.getByRole('button', { name: 'Abhängen' }).click()
  await p.locator('dialog').getByRole('button', { name: 'Abhängen' }).click()
  await until('photo deleted', () => calls.at(-1).method === 'DELETE')
  assert.equal(calls.at(-1).path, `/${sha256}`)
  await p.goto(`http://localhost:${APP}/?lang=de&demo=1#/b/erbach-he`)
  await p.locator('.wall article').first().waitFor()
  assert.equal(await p.locator('.photo-button').count(), 0, 'no uploads from the demo')
  // The refused upload is reported twice, by the browser and by the app.
  problems.splice(0, problems.length, ...problems.filter((x) => !/500|photo upload failed/.test(x)))
  await p.context().close()
})
test('Demo only: nobody can publish anything', async () => {
  const p = await person('Vorführung', { url: 'about:blank' })
  await p.route('**/config.js', (r) =>
    r.fulfill({ contentType: 'text/javascript', body: appConfig.replace('{', '{"demoOnly":true,') }),
  )
  const before = relay.events.size
  await p.goto(`http://localhost:${APP}/?lang=de#/b/erbach-he`)
  await p.locator('.demo-tag').waitFor()
  await p.fill('.blank textarea', 'Nur zum Zeigen')
  await p.getByRole('button', { name: 'Anpinnen' }).click()
  await p.locator('.wall article', { hasText: 'Nur zum Zeigen' }).waitFor()
  await p.waitForTimeout(400)
  assert.equal(relay.events.size, before)
  assert.equal(await p.getByText('Zur echten Pinnwand').count(), 0)
  await p.context().close()
})
test('Two tabs, one key: the second does not overwrite the first', async () => {
  const a = await person('Tab A')
  await a.goto(`http://localhost:${APP}/?lang=de#/b/zwei-tabs`)
  const b = await a.context().newPage()
  await b.goto(`http://localhost:${APP}/?lang=de#/b/zwei-tabs`)
  await b.locator('.blank textarea').waitFor()
  await a.fill('.blank textarea', 'Aus Tab A')
  await a.getByRole('button', { name: 'Anpinnen' }).click()
  await a.locator('.wall article', { hasText: 'Aus Tab A' }).waitFor()
  await b.fill('.blank textarea', 'Aus Tab B')
  await b.getByRole('button', { name: 'Anpinnen' }).click()
  await b.locator('.wall article', { hasText: 'Aus Tab B' }).waitFor()
  const keys = events(1)
    .filter((e) => /^Aus Tab/.test(e.content))
    .map((e) => e.pubkey)
  assert.equal(keys.length, 2)
  assert.equal(keys[0], keys[1])
  // Backup first, then the hint about the Lightning address.
  await a.goto(`http://localhost:${APP}/?lang=de#/settings`)
  await a.getByRole('link', { name: 'Jetzt sichern' }).click()
  await a.goto(`http://localhost:${APP}/?lang=de#/start/key/3`)
  await a.getByRole('button', { name: 'Ohne Probe weiter' }).click()
  await a.goto(`http://localhost:${APP}/?lang=de#/settings`)
  await a.getByText('✓ Gesichert').waitFor()
  await a.goto(`http://localhost:${APP}/?lang=de#/b/zwei-tabs`)
  await a.getByText('Andere können dir hier Danke sagen').waitFor()
  await a.context().close()
})
test('Four tabs at the same moment still make one key', async () => {
  const first = await person('Gleichzeitig')
  // Browsers pass stored values on to other tabs with a delay. Here it is always
  // 250 ms, so that the test does not depend on luck.
  await first.context().addInitScript(() => {
    const { getItem, setItem } = Storage.prototype
    const me = String(Math.random())
    Storage.prototype.setItem = function (k, v) {
      setItem.call(this, k, v)
      setItem.call(this, `~${k}`, JSON.stringify([me, Date.now()]))
    }
    Storage.prototype.getItem = function (k) {
      const [by, at] = JSON.parse(getItem.call(this, `~${k}`) ?? '["",0]')
      return by && by !== me && Date.now() - at < 250 ? null : getItem.call(this, k)
    }
  })
  const tabs = [first]
  while (tabs.length < 4) tabs.push(await first.context().newPage())
  await first.goto('about:blank')
  for (const [i, tab] of tabs.entries()) {
    await tab.goto(`http://localhost:${APP}/?lang=de#/b/gleichzeitig`)
    await tab.fill('.blank textarea', `Gleichzeitig ${i}`)
  }
  const at = Date.now() + 1500
  await Promise.all(
    tabs.map((tab) =>
      tab.evaluate((t) => void setTimeout(() => document.querySelector('.blank .btn').click(), t - Date.now()), at),
    ),
  )
  await until('all four notes', () => events(1).filter((e) => e.content.startsWith('Gleichzeitig')).length === 4)
  const keys = new Set(
    events(1)
      .filter((e) => e.content.startsWith('Gleichzeitig'))
      .map((e) => e.pubkey),
  )
  assert.equal(keys.size, 1, `${keys.size} different keys`)
  await first.context().close()
})
test('An existing key without a name can add one where names are required', async () => {
  const sk = generateSecretKey()
  relay.store(finalizeEvent({ kind: 0, created_at: 5, tags: [], content: JSON.stringify({ about: 'bleibt' }) }, sk))
  const p = await person('Ohne Namen')
  await p.goto(`http://localhost:${APP}/?lang=de#/settings`)
  await p.fill('#nsec', nip19.nsecEncode(sk))
  await p.getByRole('button', { name: 'Verwenden' }).click()
  await p.getByText(nip19.npubEncode(getPublicKey(sk))).waitFor()
  await p.goto(`http://localhost:${APP}/?lang=de&names=1#/b/namenspflicht`)
  await p.fill('.blank textarea', 'Mit Name')
  await p.getByPlaceholder(/./).nth(1).fill('Wilma')
  await p.getByRole('button', { name: 'Anpinnen' }).click()
  await p.locator('.wall article', { hasText: 'Wilma' }).waitFor()
  const saved = JSON.parse(events(0).find((e) => e.pubkey === getPublicKey(sk)).content)
  assert.deepEqual([saved.name, saved.about], ['Wilma', 'bleibt'])
  await p.context().close()
})
test('No relay in reach: the text stays', async () => {
  const p = await person('Offline')
  await p.goto(`http://localhost:${APP}/?lang=de#/b/verden`)
  await p.locator('.wall article').waitFor()
  relay.close()
  await p.waitForTimeout(300)
  problems.length = 0
  await p.fill('.blank textarea', 'Geht nicht raus')
  await p.getByRole('button', { name: 'Anpinnen' }).click()
  await p.getByText('Kein Server hat den Zettel angenommen').waitFor({ timeout: patient(15000) })
  assert.equal(await p.inputValue('.blank textarea'), 'Geht nicht raus')
  await p.context().close()
  problems.length = 0
})

// Run
let failed = 0
const only = process.env.ONLY && new RegExp(process.env.ONLY)
let count = 0
for (const [name, fn] of tests) {
  if (only && !only.test(name)) continue
  count++
  const start = Date.now()
  try {
    await fn()
    assert.equal(problems.join('\n'), '')
    console.log(`ok   ${name} (${Date.now() - start} ms)`)
  } catch (e) {
    failed++
    console.log(
      `FAIL ${name} (${Date.now() - start} ms)\n     ${(e.stack ?? e.message).split('\n').slice(0, 24).join('\n     ')}`,
    )
    problems.length = 0
    if (shots)
      for (const [i, c] of browser.contexts().entries())
        for (const pg of c.pages())
          await pg
            .screenshot({ path: join(shots, `FAILED-${tests.findIndex((t) => t[0] === name)}-${i}.png`) })
            .catch(() => {})
  }
}
console.log(`${count - failed} of ${count} tests passed`)
await browser.close()
nwc.terminate()
for (const s of [app, site, ln]) {
  s.closeAllConnections?.()
  s.close()
}
process.exit(failed ? 1 : 0)
