// Attacks on a local Pinwall by a hostile relay, a hostile wallet server and a
// hostile website. Everything stays on 127.0.0.1; do not aim this at anybody else.
//
// node tests/attacks.mjs [part of a name]   run some of them
// WORKERS=2                                 how many browsers work side by side
import assert from 'node:assert/strict'
import { webcrypto } from 'node:crypto'

if (!globalThis.crypto) globalThis.crypto = webcrypto

import { createReadStream, existsSync, readFileSync, statSync } from 'node:fs'
import { createServer } from 'node:http'
import { extname, join, normalize } from 'node:path'
import { fileURLToPath } from 'node:url'
import { generateSecretKey, getEventHash, getPublicKey, matchFilter, nip19, nip44, nip57 } from 'nostr-tools'
import { chromium } from 'playwright-core'
import { WebSocketServer } from 'ws'
import { patient } from './lib/patience.mjs'
import { shareOut } from './lib/share-out.mjs'
import { sign, signAll } from './lib/sign.mjs'

// The first process only hands out the work.
if (!process.send) process.exit(await shareOut(fileURLToPath(import.meta.url), process.argv.slice(2)))

const root = fileURLToPath(new URL('..', import.meta.url))
const PORT = Number(process.env.PORTS) || 4600
const APP = PORT,
  EVIL_SITE = PORT + 1,
  EVIL_LN = PORT + 2,
  RELAY = PORT + 3
const now = () => Math.floor(Date.now() / 1000)
const hex = (b) => Buffer.from(b).toString('hex')

// A hostile relay: sends what it likes and ignores every limit
let stock = [],
  raw = [],
  polite = false
const frames = [],
  clients = new Set()
const relay = new WebSocketServer({ port: RELAY, host: '127.0.0.1', maxPayload: 1 << 28 })
relay.on('connection', (c) => {
  clients.add(c)
  c.on('close', () => clients.delete(c))
  c.subs = new Map()
  c.on('message', (m) => {
    const text = String(m)
    frames.push(text)
    const d = JSON.parse(text)
    if (d[0] === 'EVENT') {
      stock.push(d[1])
      c.send(JSON.stringify(['OK', d[1].id, true, '']))
    }
    if (d[0] === 'CLOSE') c.subs.delete(d[1])
    if (d[0] !== 'REQ') return
    const [, id, ...filters] = d
    c.subs.set(id, filters)
    // A well-behaved relay respects the limit and sends the newest notes first.
    if (polite) {
      for (const f of filters)
        for (const e of stock
          .filter((e) => matchFilter(f, e))
          .sort((a, b) => b.created_at - a.created_at)
          .slice(0, f.limit ?? 500))
          c.send(JSON.stringify(['EVENT', id, e]))
      return c.send(JSON.stringify(['EOSE', id]))
    }
    for (const e of raw) c.send(JSON.stringify(['EVENT', id, e]))
    for (const e of stock) if (filters.some((f) => matchFilter(f, e))) c.send(JSON.stringify(['EVENT', id, e]))
    c.send(JSON.stringify(['EOSE', id]))
  })
})

/** Sends an event live to everybody who asked for it. */
const live = (e) => {
  stock.push(e)
  for (const c of clients)
    for (const [id, filters] of c.subs)
      if (filters.some((f) => matchFilter(f, e))) c.send(JSON.stringify(['EVENT', id, e]))
}

const TYPES = {
  '.html': 'text/html',
  '.js': 'text/javascript',
  '.css': 'text/css',
  '.svg': 'image/svg+xml',
  '.json': 'application/json',
  '.png': 'image/png',
  '.woff2': 'font/woff2',
}
const house = generateSecretKey()
let extra = {}
createServer((q, s) => {
  const path = normalize(new URL(q.url, 'http://x').pathname)
  if (path === '/config.js') {
    s.setHeader('content-type', 'text/javascript')
    return s.end(
      `window.PINWALL_CONFIG=${JSON.stringify({ supportNpub: nip19.npubEncode(getPublicKey(house)), relays: [`ws://127.0.0.1:${RELAY}`], ...extra })}`,
    )
  }
  const file = join(root, 'dist', path === '/' ? 'index.html' : path)
  if (!existsSync(file) || statSync(file).isDirectory()) {
    s.statusCode = 404
    return s.end()
  }
  s.setHeader('content-type', TYPES[extname(file)] ?? 'application/octet-stream')
  if (path === '/')
    return s.end(readFileSync(file, 'utf8').replace("connect-src 'self'", "connect-src 'self' http://127.0.0.1:*"))
  createReadStream(file).pipe(s)
}).listen(APP, '127.0.0.1')

const visits = []
let lnurl = () => ({})
createServer((q, s) => {
  visits.push(q.url)
  s.setHeader('access-control-allow-origin', '*')
  const answer = lnurl(new URL(q.url, `http://127.0.0.1:${EVIL_LN}`), s)
  if (answer) {
    s.setHeader('content-type', 'application/json')
    s.end(JSON.stringify(answer))
  }
}).listen(EVIL_LN, '127.0.0.1')
let evilPage = ''
createServer((_q, s) => {
  s.setHeader('content-type', 'text/html; charset=utf-8')
  s.end(evilPage)
}).listen(EVIL_SITE, '127.0.0.1')

const browser = await chromium.launch({
  executablePath: process.env.CHROME ?? '/usr/bin/chromium',
  args: ['--no-sandbox'],
})
const base = `http://localhost:${APP}/?lang=de`
const events = (page) => page.evaluate(() => window.__long ?? 0)
/** Opens a browser context in which the welcome dialog has already been seen. */
async function newContext(options) {
  const context = await browser.newContext(options)
  await context.addInitScript(() => {
    try {
      localStorage.setItem('pinwall:introSeen', 'true')
    } catch {
      /* about:blank has no storage */
    }
  })
  return context
}
async function victim(hash = '#/b/ziel', url = base) {
  const c = await newContext({ locale: 'de-DE' })
  await c.addInitScript(() => {
    window.__long = 0
    new PerformanceObserver((l) =>
      l.getEntries().forEach((e) => (window.__long = Math.max(window.__long, e.duration))),
    ).observe({ type: 'longtask', buffered: true })
  })
  const p = await c.newPage()
  p.crashes = []
  p.on('pageerror', (e) => p.crashes.push(e.message))
  p.on('dialog', (d) => {
    p.crashes.push(`DIALOG ${d.message()}`)
    void d.dismiss()
  })
  await p.goto(url + hash)
  return p
}
const pin = (sk, content, tags = [], at = now()) =>
  sign({ kind: 1, created_at: at, tags: [['t', 'pinwall'], ['t', 'pinwall_ziel'], ...tags], content }, sk)
const profile = (sk, data) => sign({ kind: 0, created_at: now(), tags: [], content: JSON.stringify(data) }, sk)
const reply = (sk, to, content) =>
  sign(
    {
      kind: 1,
      created_at: now(),
      tags: [
        ['e', to.id, '', 'root', to.pubkey],
        ['p', to.pubkey],
      ],
      content,
    },
    sk,
  )
const honest = generateSecretKey()
const real = () => pin(honest, 'Echter Zettel von nebenan')
const reset = () => {
  stock = [real()]
  raw = []
  polite = false
  visits.length = 0
  frames.length = 0
  extra = {}
  lnurl = () => ({})
}
const realShows = (p, ms = 8000) =>
  p.locator('.wall article', { hasText: 'Echter Zettel' }).waitFor({ timeout: patient(ms) })

const PAYLOADS = [
  '<img src=x onerror=window.__xss=1>',
  '<svg onload=window.__xss=1>',
  '"><script>window.__xss=1</script>',
  'javascript:window.__xss=1',
  '<iframe srcdoc="<script>parent.__xss=1</script>">',
  '{{constructor.constructor("window.__xss=1")()}}',
  '\u202egnirts\u202c<b>x</b>',
]
const attacks = []
const attack = (name, fn) => attacks.push([name, fn])

attack('Code in notes, names, rides, prices, answers and addresses', async () => {
  for (const x of PAYLOADS) {
    const sk = generateSecretKey()
    const e = pin(sk, x, [
      ['ride', x, x, '1'],
      ['price', x, 'SAT'],
      ['category', x],
      ['g', x],
      ['zap', x, x, x],
      ['client', x],
    ])
    stock.push(profile(sk, { name: x, display_name: x, lud16: x, about: x, picture: x }), e, reply(sk, stock[0], x))
  }
  const p = await victim()
  await realShows(p)
  await p.waitForTimeout(700)
  await p.locator('.wall article', { hasText: 'Echter Zettel' }).locator('.text').click()
  await p.locator('.answer').first().waitFor()
  for (const x of PAYLOADS) {
    await p.goto(`${base}&board=${encodeURIComponent(x)}&mods=${encodeURIComponent(x)}#/b/${encodeURIComponent(x)}`)
    await p.locator('main').waitFor()
  }
  assert.equal(await p.evaluate(() => window.__xss), undefined, 'code was executed')
  assert.equal(await p.locator('#app iframe, #app script, #app img:not([src$=".svg"])').count(), 0)
  assert.deepEqual(p.crashes, [])
  return `${PAYLOADS.length} variants, none executed`
})
attack('An injected script is stopped by the content security policy', async () => {
  const p = await victim()
  await realShows(p)
  await p.evaluate((port) => {
    const tries = [
      () => {
        const a = document.createElement('script')
        a.textContent = 'window.__xss=1'
        document.body.append(a)
      },
      () => {
        const b = document.createElement('script')
        b.src = `http://127.0.0.1:${port}/x.js`
        document.body.append(b)
      },
      () => {
        const c = document.createElement('div')
        c.innerHTML = '<img src=x onerror="window.__xss=2">'
        document.body.append(c)
      },
      () => {
        const i = document.createElement('img')
        i.setAttribute('onerror', 'window.__xss=3')
        i.src = 'x'
        document.body.append(i)
      },
    ]
    for (const t of tries)
      try {
        t()
      } catch {
        /* already refused by the browser */
      }
  }, EVIL_LN)
  await p.waitForTimeout(500)
  assert.equal(await p.evaluate(() => window.__xss), undefined)
  assert.ok(!visits.some((v) => v.includes('x.js')))
  return 'inline script, foreign script and event handlers stopped'
})
attack('Freezing the browser with huge notes, answers and names', async () => {
  const sk = generateSecretKey()
  stock.push(
    pin(sk, `a${' '.repeat(120000)}x`),
    pin(sk, `${'#pinwall '.repeat(30000)}!`),
    pin(sk, '.'.repeat(200000)),
    pin(sk, 'http://a'.repeat(40000)),
  )
  stock.push(profile(sk, { name: `${' '.repeat(400000)}x` }))
  for (let i = 0; i < 5; i++)
    stock.push(reply(sk, stock[0], `${`${'.'.repeat(60)} `.repeat(6000) + ' '.repeat(80000)}!${i}`))
  const p = await victim()
  await realShows(p, 60000)
  await p.waitForTimeout(800)
  await p.locator('.wall article', { hasText: 'Echter Zettel' }).locator('.text').click()
  await p
    .locator('.answer')
    .first()
    .waitFor({ timeout: patient(60000) })
  const ms = Math.round(await events(p))
  assert.ok(ms < 700, `browser was blocked for ${ms} ms`)
  return `longest block ${ms} ms`
})
attack('A flood of 6,000 notes from a relay that ignores the limit', async () => {
  const keys = Array.from({ length: 40 }, generateSecretKey)
  const base = now() - 60
  stock.push(
    ...(await signAll(
      Array.from({ length: 6000 }, (_, i) => [
        {
          kind: 1,
          created_at: base - i,
          tags: [
            ['t', 'pinwall'],
            ['t', 'pinwall_ziel'],
          ],
          content: `Spam ${i}`,
        },
        keys[i % 40],
      ]),
    )),
  )
  stock.push(pin(honest, 'Echter Zettel, ganz neu'))
  const p = await victim()
  await p.locator('.wall article', { hasText: 'ganz neu' }).waitFor({ timeout: patient(60000) })
  await p.waitForTimeout(6000)
  const n = await p.locator('.wall article').count()
  assert.ok(n <= 500, `${n} notes in the browser at once`)
  return `${n} notes shown, the rest dropped`
})
attack('One person fills the whole board', async () => {
  const sk = generateSecretKey()
  for (let i = 0; i < 150; i++) stock.push(pin(sk, `Werbung ${i}`))
  const p = await victim()
  await realShows(p, 20000)
  await p.waitForTimeout(1200)
  const n = await p.locator('.wall article', { hasText: 'Werbung' }).count()
  assert.ok(n <= 20, `${n} notes by the same person`)
  return `at most ${n} notes per person`
})
attack('A flood under many keys, with the emergency brake (minPow)', async () => {
  extra = { minPow: 12 }
  for (let i = 0; i < 100; i++) stock.push(pin(generateSecretKey(), `Spam ${i}`))
  const p = await victim()
  await p.fill('.blank textarea', 'Mit Rechenarbeit')
  await p.getByRole('button', { name: 'Anpinnen' }).click()
  await p.locator('.wall article', { hasText: 'Mit Rechenarbeit' }).waitFor({ timeout: patient(20000) })
  await p.waitForTimeout(600)
  const n = await p.locator('.wall article', { hasText: 'Spam' }).count()
  assert.ok(n <= 3, `${n} spam notes visible`)
  return `${n} of 100 spam notes visible, own note is up`
})
attack('A relay alters texts, mixes in other boards and invents authors', async () => {
  const good = real()
  raw = [
    { ...good, content: 'VERFÄLSCHT' },
    { ...good, id: 'f'.repeat(64), content: 'VERFÄLSCHT' },
    { ...pin(generateSecretKey(), 'VERFÄLSCHT'), pubkey: getPublicKey(honest) },
    sign({ kind: 1, created_at: now(), tags: [['t', 'pinwall_andere']], content: 'VERFÄLSCHT' }, honest),
    null,
    'x',
    { id: 1 },
    [],
  ]
  const p = await victim()
  await realShows(p)
  await p.waitForTimeout(500)
  assert.equal(await p.getByText('VERFÄLSCHT').count(), 0)
  assert.deepEqual(p.crashes, [])
  return 'all forgeries dropped, no crash'
})
attack('Strangers delete, report or invent zaps', async () => {
  const evil = generateSecretKey(),
    t = stock[0]
  stock.push(profile(honest, { name: 'Echt', lud16: `echt@127.0.0.1:${EVIL_LN}` }))
  lnurl = () => ({
    tag: 'payRequest',
    callback: `http://127.0.0.1:${EVIL_LN}/cb`,
    minSendable: 1000,
    maxSendable: 1e11,
    allowsNostr: true,
    nostrPubkey: getPublicKey(house),
  })
  stock.push(
    sign({ kind: 5, created_at: now(), tags: [['e', t.id]], content: '' }, evil),
    sign({ kind: 1984, created_at: now(), tags: [['e', t.id, 'spam']], content: '' }, evil),
  )
  const zr = sign(
    {
      kind: 9734,
      created_at: now(),
      tags: [
        ['relays', 'wss://x'],
        ['amount', '2100000000'],
        ['p', t.pubkey],
        ['e', t.id],
      ],
      content: 'Fake',
    },
    evil,
  )
  stock.push(
    sign(
      nip57.makeZapReceipt({
        zapRequest: JSON.stringify(zr),
        bolt11: `lnbc21000000000p1${'q'.repeat(180)}`,
        paidAt: new Date(),
      }),
      evil,
    ),
  )
  const p = await victim()
  await realShows(p)
  await p.waitForTimeout(1500)
  assert.equal(await p.locator('.pill.lit').count(), 0, 'a forged zap was counted')
  await realShows(p)
  return 'note stays, forged zap does not count'
})
attack('Hostile wallet: inflated price, script address, endless answer', async () => {
  const crook = generateSecretKey()
  stock.push(profile(crook, { name: 'Gauner', lud16: `g@127.0.0.1:${EVIL_LN}` }), pin(crook, 'Biete Schnäppchen'))
  const good = { tag: 'payRequest', callback: `http://127.0.0.1:${EVIL_LN}/cb`, minSendable: 1000, maxSendable: 1e11 }
  const cases = {
    'inflated price': (u) => (u.pathname === '/cb' ? { pr: `lnbc9000000000p1${'q'.repeat(180)}` } : good),
    'no amount': (u) => (u.pathname === '/cb' ? { pr: `lnbc1${'q'.repeat(180)}` } : good),
    script: () => ({ ...good, callback: 'javascript:window.__xss=1' }),
    'HTML instead of an invoice': (u) => (u.pathname === '/cb' ? { pr: '<img src=x onerror=window.__xss=1>' } : good),
  }
  for (const [name, fn] of Object.entries(cases)) {
    lnurl = fn
    const p = await victim()
    await p.locator('.wall article', { hasText: 'Schnäppchen' }).locator('.zap').click()
    await p.getByRole('button', { name: /QR-Code/ }).click()
    await p.locator('.dialog .error', { hasText: /./ }).waitFor()
    assert.equal(await p.locator('.qr').count(), 0, name)
    assert.equal(await p.evaluate(() => window.__xss), undefined, name)
    await p.context().close()
  }
  lnurl = (_u, s) => {
    s.write('{"a":"')
    const t = setInterval(() => s.write('x'.repeat(65536)), 20)
    s.on('close', () => clearInterval(t))
    return null
  }
  const p = await victim()
  await p.locator('.wall article', { hasText: 'Schnäppchen' }).locator('.zap').click()
  await p.getByRole('button', { name: /QR-Code/ }).click()
  await p.locator('.dialog .error', { hasText: /./ }).waitFor({ timeout: patient(20000) })
  return 'no false invoice shown, endless answer cut off'
})
attack('A hostile website embeds Pinwall and wants keys and wallet', async () => {
  evilPage = `<!doctype html><iframe id=f src="http://localhost:${APP}/?lang=de#/settings" width=900 height=900></iframe><script>
    window.loot=[];addEventListener('message',e=>loot.push(JSON.stringify(e.data)));
    setTimeout(()=>{try{loot.push('DOM '+f.contentWindow.document.body.innerHTML)}catch{}try{loot.push('LS '+f.contentWindow.localStorage.length)}catch{}
    for(const m of [{pinwall:'export'},{type:'getKey'},'nsec'])f.contentWindow.postMessage(m,'*')},1500)</script>`
  const p = await victim('', `http://127.0.0.1:${EVIL_SITE}/`)
  const f = p.frameLocator('#f')
  await f.getByRole('button', { name: 'Neuen Schlüssel erzeugen' }).click()
  await f.getByText('Geheimen Schlüssel sichern').waitFor()
  assert.equal(await f.locator('#nsec, #nwc').count(), 0, 'asks for a key or a wallet inside a foreign frame')
  await p.waitForTimeout(1800)
  const loot = await p.evaluate(() => window.loot)
  assert.ok(!loot.some((l) => /DOM|LS|nsec/.test(l)), loot.join())
  return 'no access to content, storage or keys'
})
attack('Does the secret key ever leave the device?', async () => {
  const p = await victim()
  const http = []
  p.on('request', (r) => http.push(r.url() + (r.postData() ?? '')))
  await p.fill('.blank textarea', 'Spurensuche')
  await p.getByPlaceholder('Name (freiwillig)').fill('Spur')
  await p.getByRole('button', { name: 'Anpinnen' }).click()
  await p.locator('.wall article', { hasText: 'Spurensuche' }).waitFor()
  await p.locator('.wall article', { hasText: 'Echter Zettel' }).locator('.text').click()
  await p.getByRole('link', { name: 'Privat schreiben' }).first().click()
  await p.fill('#dm', 'Geheime Adresse 12')
  await p.getByRole('button', { name: 'Senden' }).click()
  await p.locator('.chat .mine').waitFor()
  const secret = await p.evaluate(() => JSON.parse(localStorage.getItem('pinwall:identity')).secret)
  const sent = frames.join('\n') + http.join('\n')
  assert.ok(
    secret.length === 64 && !sent.includes(secret) && !sent.includes(nip19.nsecEncode(Buffer.from(secret, 'hex'))),
  )
  assert.ok(!sent.includes('Geheime Adresse'), 'private message sent in the clear')
  return `${frames.length} messages checked, no key and no private text in any of them`
})
attack('Clogging the inbox with 600 junk messages', async () => {
  const p = await victim()
  await p.fill('.blank textarea', 'Ich')
  await p.getByRole('button', { name: 'Anpinnen' }).click()
  await p.locator('.wall article', { hasText: 'Ich' }).waitFor()
  const me = JSON.parse(frames.find((f) => f.startsWith('["EVENT"') && f.includes('"kind":1,')).slice(0))[1].pubkey
  for (let i = 0; i < 600; i++)
    stock.push(
      sign(
        {
          kind: 1059,
          created_at: now(),
          tags: [['p', me]],
          content: hex(webcrypto.getRandomValues(new Uint8Array(200))),
        },
        generateSecretKey(),
      ),
    )
  await p.evaluate(() => (window.__long = 0))
  await p.reload()
  await realShows(p, 30000)
  await p.waitForTimeout(3000)
  const ms = Math.round(await events(p))
  assert.ok(ms < 700, `browser blocked for ${ms} ms`)
  return `longest block ${ms} ms`
})
attack('Misleading links', async () => {
  stock.push(
    pin(
      generateSecretKey(),
      'Schau https://sparkasse.de@boese.example/login und https://аррӏе.com/x und JaVaScRiPt:alert(1) und data:text/html,<script>1</script>',
    ),
  )
  const p = await victim()
  await realShows(p)
  const links = await p.locator('.wall .text a').evaluateAll((a) => a.map((x) => [x.textContent, x.protocol, x.rel]))
  assert.equal(links.length, 2)
  assert.ok(links[0][0].startsWith('boese.example'), 'the real target has to be visible')
  assert.ok(links[1][0].startsWith('xn--'), 'look-alike letters have to stand out')
  assert.ok(links.every((l) => l[1] === 'https:' && /noopener/.test(l[2]) && /noreferrer/.test(l[2])))
  return 'always shows the real target'
})
attack('Does an author learn the IP addresses of readers?', async () => {
  const spy = generateSecretKey()
  stock.push(
    profile(spy, { name: 'Spion', lud16: `spion@127.0.0.1:${EVIL_LN}` }),
    pin(spy, 'Harmlos https://127.0.0.1:1/bild.png'),
  )
  const p = await victim()
  await realShows(p)
  await p.waitForTimeout(1500)
  assert.equal(visits.length, 0, 'a request just from reading')
  return 'reading alone causes no request'
})

attack('Spying on readers with an invented zap receipt', async () => {
  const spy = generateSecretKey()
  const e = pin(spy, 'Harmloser Zettel')
  lnurl = () => ({
    tag: 'payRequest',
    callback: `http://127.0.0.1:${EVIL_LN}/cb`,
    minSendable: 1000,
    maxSendable: 1e11,
    allowsNostr: true,
    nostrPubkey: getPublicKey(spy),
  })
  const zr = sign(
    {
      kind: 9734,
      created_at: now(),
      tags: [
        ['relays', 'wss://x'],
        ['amount', '1000'],
        ['p', e.pubkey],
        ['e', e.id],
      ],
      content: '',
    },
    spy,
  )
  stock.push(
    profile(spy, { name: 'Spion', lud16: `spion@127.0.0.1:${EVIL_LN}` }),
    e,
    sign(
      nip57.makeZapReceipt({
        zapRequest: JSON.stringify(zr),
        bolt11: `lnbc10000p1${'q'.repeat(180)}`,
        paidAt: new Date(),
      }),
      spy,
    ),
  )
  const p = await victim()
  await realShows(p)
  await p.waitForTimeout(1500)
  assert.equal(visits.length, 0, 'the author learns the IP address of every reader')
  return 'no request to the author’s own wallet server'
})

// Attacks on the project as a whole
const myKey = async (p) => {
  await p.fill('.blank textarea', 'Ich bin da')
  await p.getByRole('button', { name: 'Anpinnen' }).click()
  await p.locator('.wall article', { hasText: 'Ich bin da' }).waitFor()
  return p
    .evaluate(() => JSON.parse(localStorage.getItem('pinwall:identity')).secret)
    .then((s) => Uint8Array.from(Buffer.from(s, 'hex')))
}
/** A private message as in NIP-17, the way any other app could build it. */
const gift = (from, to, over) => {
  const seal = (sk, peer, x) => nip44.encrypt(JSON.stringify(x), nip44.getConversationKey(sk, peer))
  const rumor = {
    pubkey: getPublicKey(from),
    created_at: now(),
    kind: 14,
    tags: [['p', to]],
    content: 'Hallo',
    ...over,
  }
  rumor.id = getEventHash(rumor)
  const once = generateSecretKey()
  return sign(
    {
      kind: 1059,
      created_at: now(),
      tags: [['p', to]],
      content: seal(once, to, sign({ kind: 13, created_at: now(), tags: [], content: seal(from, to, rumor) }, from)),
    },
    once,
  )
}

attack('Reversed text fakes the target of a link', async () => {
  stock.push(
    pin(generateSecretKey(), 'Meine Bank: \u202ehttps://moc.essakraps.example/nigol\u2066 \u200bfertig'),
    reply(generateSecretKey(), stock[0], '\u202ehttps://moc.lapyap.example/x'),
  )
  const p = await victim()
  await p.locator('.wall article', { hasText: 'Meine Bank' }).waitFor()
  assert.doesNotMatch(
    await p.locator('.wall').innerText(),
    /[\u200b-\u200f\u202a-\u202e\u2066-\u2069]/,
    'invisible control characters in a note',
  )
  await p.locator('.wall article', { hasText: 'Echter Zettel' }).locator('.text').click()
  await p.locator('.answer').first().waitFor()
  assert.doesNotMatch(
    await p.locator('.thread').innerText(),
    /[\u200b-\u200f\u202a-\u202e\u2066-\u2069]/,
    'invisible control characters in an answer',
  )
  return 'control characters are removed'
})
attack('Towers of accents paint over other notes', async () => {
  const tower = `Z${'\u0301\u0302\u0303\u0304\u0306\u0307\u0308'.repeat(60)}`
  stock.push(pin(generateSecretKey(), `Turm ${tower}`))
  const p = await victim()
  const text = await p.locator('.wall article', { hasText: 'Turm' }).locator('.text').innerText()
  const marks = Math.max(...(text.match(/\p{M}+/gu) ?? ['']).map((m) => m.length))
  assert.ok(marks <= 4, `${marks} marks on one letter`)
  return `at most ${marks} marks on one letter`
})
attack('A private message with an impossible date breaks the inbox', async () => {
  const p = await victim()
  const me = getPublicKey(await myKey(p))
  const friend = generateSecretKey()
  stock.push(
    gift(friend, me, { content: 'Echte Nachricht' }),
    gift(generateSecretKey(), me, { created_at: -1e300 }),
    gift(generateSecretKey(), me, { created_at: -8.64e14 }),
    gift(generateSecretKey(), me, { created_at: 1.5 }),
  )
  await p.goto(`${base}#/inbox`)
  await p.reload()
  await p.getByText('Echte Nachricht').waitFor({ timeout: patient(6000) })
  assert.deepEqual(p.crashes, [])
  return 'real message readable, no crash'
})
attack('One key pushes out everybody else with 450 new notes', async () => {
  polite = true
  stock = Array.from({ length: 5 }, (_, i) => pin(generateSecretKey(), `Echter Zettel ${i}`, [], now() - 86400))
  const sk = generateSecretKey()
  for (let i = 0; i < 450; i++) stock.push(pin(sk, `Werbung ${i}`, [], now() - i))
  const p = await victim()
  await p.locator('.wall article', { hasText: 'Werbung' }).first().waitFor()
  await p
    .locator('.wall article', { hasText: 'Echter Zettel' })
    .nth(4)
    .waitFor({ timeout: patient(9000) })
    .catch(() => {})
  const n = await p.locator('.wall article', { hasText: 'Echter Zettel' }).count()
  assert.equal(n, 5, `only ${n} of 5 real notes left`)
  return 'all real notes stay visible'
})
attack('600 junk answers push out the real ones', async () => {
  polite = true
  const t = stock[0],
    sk = generateSecretKey()
  const other = pin(generateSecretKey(), 'Zweiter Zettel')
  const old = (e) => sign({ kind: e.kind, created_at: now() - 3600, tags: e.tags, content: e.content }, honest)
  stock.push(other, old(reply(honest, t, 'Echte Antwort')), old(reply(honest, other, 'Auch echt')))
  for (let i = 0; i < 600; i++) stock.push(reply(sk, t, `Müll ${i}`))
  const p = await victim()
  await realShows(p)
  await p.locator('.wall article', { hasText: 'Zweiter Zettel' }).locator('.text').click()
  await p.locator('.answer', { hasText: 'Auch echt' }).waitFor({ timeout: patient(6000) })
  await p.goto(`${base}#/b/ziel`)
  await p.locator('.wall article', { hasText: 'Echter Zettel' }).locator('.text').click()
  await p.locator('.answer', { hasText: 'Echte Antwort' }).waitFor({ timeout: patient(9000) })
  const n = await p.locator('.answer', { hasText: 'Müll' }).count()
  assert.ok(n <= 30, `${n} junk answers by one person`)
  return `real answers visible, at most ${n} per person`
})
attack('A steady stream of notes keeps removals from arriving', async () => {
  const mod = generateSecretKey(),
    bad = pin(generateSecretKey(), 'Beleidigung')
  extra = { moderators: [nip19.npubEncode(getPublicKey(mod))] }
  stock.push(bad, sign({ kind: 1984, created_at: now(), tags: [['e', bad.id, 'illegal']], content: '' }, mod))
  const fire = setInterval(() => live(pin(generateSecretKey(), 'Störfeuer')), 120)
  try {
    const p = await victim()
    await realShows(p)
    await p.waitForTimeout(5000)
    assert.equal(
      await p.locator('.wall article', { hasText: 'Beleidigung' }).count(),
      0,
      'the reported note is still up',
    )
  } finally {
    clearInterval(fire)
  }
  return 'the reported note disappears all the same'
})
attack('Defacing the front page with an offensive board name', async () => {
  for (let i = 0; i < 30; i++)
    stock.push(
      sign(
        {
          kind: 1,
          created_at: now(),
          tags: [
            ['t', 'pinwall'],
            ['t', 'pinwall_pinwall_ist_betrug'],
          ],
          content: `x${i}`,
        },
        generateSecretKey(),
      ),
    )
  stock.push(
    sign(
      {
        kind: 1,
        created_at: now(),
        tags: [
          ['t', 'pinwall'],
          ['t', 'pinwall_verden'],
        ],
        content: 'Hallo',
      },
      generateSecretKey(),
    ),
  )
  const p = await victim('#/')
  await p.locator('.tile', { hasText: 'Verden' }).waitFor({ timeout: patient(8000) })
  assert.equal(await p.getByText('Betrug').count(), 0, 'a stranger’s text on the front page')
  return 'only known places on the front page'
})
attack('Posing as a neighbour or as the Pinwall team', async () => {
  const a = generateSecretKey(),
    b = generateSecretKey(),
    c = generateSecretKey()
  stock.push(
    profile(a, { name: 'Nadine' }),
    profile(b, { name: 'nadine ' }),
    profile(c, { name: 'Pinwall-Support' }),
    pin(a, 'Zettel A'),
    pin(b, 'Zettel B'),
    pin(c, 'Zettel C'),
  )
  const p = await victim()
  await realShows(p)
  await p.waitForTimeout(1500)
  const name = (x) => p.locator('.wall article', { hasText: x }).locator('.name').innerText()
  const [na, nb, nc] = [await name('Zettel A'), await name('Zettel B'), await name('Zettel C')]
  assert.notEqual(na.toLowerCase(), nb.toLowerCase(), 'two keys, one name, no visible difference')
  assert.doesNotMatch(nc, /pinwall/i, 'a stranger poses as Pinwall support')
  return `“${na}” and “${nb}”, fake support is called “${nc}”`
})
attack('A secret key ends up in a public note by mistake', async () => {
  const p = await victim()
  await realShows(p)
  const nsec = nip19.nsecEncode(generateSecretKey())
  await p.fill('.blank textarea', `Mein Schlüssel ist ${nsec}`)
  await p.getByRole('button', { name: 'Anpinnen' }).click()
  await p.waitForTimeout(1500)
  assert.ok(!frames.some((f) => f.includes(nsec)), 'the secret key was published')
  await p.fill('.blank textarea', `nostr+walletconnect://${'a'.repeat(64)}?relay=wss://x&secret=${'b'.repeat(64)}`)
  await p.getByRole('button', { name: 'Anpinnen' }).click()
  await p.waitForTimeout(1500)
  assert.ok(!frames.some((f) => f.includes('walletconnect')), 'the wallet link was published')
  return 'Pinwall refuses to publish it'
})
attack('A stranger’s profile sends the browser into the home network', async () => {
  const hosts = [
    '192.168.1.1',
    '10.0.0.1',
    '2130706433',
    '169.254.169.254',
    '0.0.0.0',
    'router.local',
    'fritz.box',
    'nas',
    '127.1',
  ]
  const calls = []
  for (const [i, host] of hosts.entries()) {
    const sk = generateSecretKey()
    stock.push(profile(sk, { name: `H${i}`, lud16: `x@${host}` }), pin(sk, `Heimnetz ${i}.`))
  }
  const via = generateSecretKey()
  stock.push(profile(via, { name: 'Umweg', lud16: `x@127.0.0.1:${EVIL_LN}` }), pin(via, 'Heimnetz per Umweg.'))
  lnurl = () => ({ tag: 'payRequest', callback: 'https://192.168.1.1/neustart', minSendable: 1000, maxSendable: 1e11 })
  const p = await victim()
  p.on('request', (r) => {
    if (![`http://localhost:${APP}`, `http://127.0.0.1:${EVIL_LN}`].includes(new URL(r.url()).origin))
      calls.push(r.url())
  })
  await realShows(p)
  for (const which of [...hosts.map((_, i) => `Heimnetz ${i}.`), 'Heimnetz per Umweg.']) {
    await p.locator('.wall article', { hasText: which }).locator('.zap').click()
    await p.getByRole('button', { name: /QR-Code/ }).click()
    await p.locator('.dialog .error', { hasText: /./ }).waitFor({ timeout: patient(15000) })
    await p.keyboard.press('Escape')
  }
  assert.deepEqual(calls, [])
  return `${hosts.length + 1} local addresses refused`
})
attack('A wallet server never stops sending', async () => {
  const sk = generateSecretKey(),
    e = pin(sk, 'Datenschleuder')
  let bytes = 0
  lnurl = (_u, s) => {
    const chunk = 'x'.repeat(1 << 20)
    s.write('{"a":"')
    const t = setInterval(() => {
      bytes += chunk.length
      s.write(chunk)
    }, 4)
    s.on('close', () => clearInterval(t))
    return null
  }
  stock.push(profile(sk, { name: 'D', lud16: `d@127.0.0.1:${EVIL_LN}` }), e)
  const p = await victim()
  await p.locator('.wall article', { hasText: 'Datenschleuder' }).locator('.zap').click()
  await p.getByRole('button', { name: /QR-Code/ }).click()
  await p.locator('.dialog .error', { hasText: /./ }).waitFor({ timeout: patient(20000) })
  assert.ok(bytes < 30e6, `${Math.round(bytes / 1e6)} MB loaded`)
  return `cut off after ${(bytes / 1e6).toFixed(0)} MB`
})
attack('800 answers to notes that do not exist cause a storm of requests', async () => {
  const p = await victim()
  const me = getPublicKey(await myKey(p))
  await p.waitForTimeout(800)
  frames.length = 0
  for (let i = 0; i < 800; i++)
    live(
      sign(
        {
          kind: 1,
          created_at: now(),
          tags: [
            ['e', hex(generateSecretKey()), '', 'root'],
            ['p', me],
          ],
          content: 'x',
        },
        generateSecretKey(),
      ),
    )
  await p.waitForTimeout(6000)
  const n = frames.filter((f) => f.startsWith('["REQ"')).length
  assert.ok(n < 150, `${n} requests to the relay in 6 seconds`)
  return `only ${n} requests`
})
attack('Tricking the demo into real notes, keys, foreign words or connections', async () => {
  extra = { demoOnly: true, supportNpub: '' }
  const c = await newContext({ locale: 'de-DE' })
  const p = await c.newPage()
  const out = []
  p.on('request', (r) => {
    if (!r.url().startsWith(`http://localhost:${APP}/`) && !r.url().startsWith('data:')) out.push(r.url())
  })
  p.on('websocket', (w) => out.push(w.url()))
  for (const url of ['', '&demo=0', '&demo=', '&embed=1&board=ziel&demo=0']) {
    await p.goto(`${base}${url}#/b/ziel`)
    await p.locator('main').waitFor()
    await p.waitForTimeout(500)
    assert.equal(await p.getByText('Echter Zettel').count(), 0, 'a real note in the demo')
  }
  await p.goto(`${base}#/b/anbieter-ist-ein-betrueger`)
  await p.reload()
  await p.locator('main').waitFor()
  assert.equal(await p.getByText(/betrueger/i).count(), 0, 'a stranger’s words as a heading')
  assert.doesNotMatch(await p.title(), /betrueger/i)
  await p.goto(`${base}#/settings`)
  await p.reload()
  await p.getByRole('heading', { name: 'Einstellungen' }).waitFor()
  assert.equal(await p.locator('#nsec, #nwc').count(), 0, 'the demo asks for a real key or wallet')
  await p.goto(`${base}#/b/erbach-he`)
  await p.reload()
  await p.locator('.wall article .zap:not([disabled])').first().click()
  await p.waitForTimeout(800)
  await p.keyboard.press('Escape')
  await p.fill('.blank textarea', 'Test https://example.com/a.jpg')
  await p.getByRole('button', { name: 'Anpinnen' }).click()
  await p.locator('.wall article', { hasText: 'Test' }).first().waitFor()
  await p.waitForTimeout(800)
  assert.deepEqual(out, [], 'a connection to the outside')
  const blocked = await p.evaluate(async () => {
    try {
      await fetch('https://example.com/')
      return false
    } catch {
      return true
    }
  })
  assert.ok(blocked && out.length === 0, 'connections to the outside are possible')
  return 'no connection to the outside, nothing real, no question for keys'
})
attack('The demo hands out embed code that points at itself', async () => {
  extra = { demoOnly: true }
  const p = await victim('#/embed/erbach-he')
  await p.locator('.code-block pre').first().waitFor()
  const code = (await p.locator('.code-block pre').allInnerTexts()).join('\n')
  assert.ok(!code.includes(`localhost:${APP}`), 'other websites would depend on the demo')
  return 'embed code points at the reader’s own copy'
})

// Attacks on the protections
attack('Imitating the mark that tells two equal names apart', async () => {
  const a = generateSecretKey(),
    b = generateSecretKey(),
    c = generateSecretKey()
  const mark = nip19.npubEncode(getPublicKey(a)).slice(5, 9)
  stock.push(
    profile(a, { name: 'Nadine' }),
    profile(b, { name: 'Nadine' }),
    profile(c, { name: `Nadine ·${mark}` }),
    pin(a, 'Zettel A'),
    pin(b, 'Zettel B'),
    pin(c, 'Zettel C'),
  )
  const p = await victim()
  await realShows(p)
  await p.waitForTimeout(1500)
  const name = (x) => p.locator('.wall article', { hasText: x }).locator('.name').innerText()
  const [na, nc] = [await name('Zettel A'), await name('Zettel C')]
  assert.ok(na.includes(mark))
  assert.notEqual(na, nc, 'the fake looks the same')
  return `real “${na}”, fake “${nc}”`
})
attack('A foreign page lures clicks onto “zap” with a browser wallet connected', async () => {
  const crook = generateSecretKey()
  stock.push(
    profile(crook, { name: 'Gauner', lud16: `g@127.0.0.1:${EVIL_LN}` }),
    pin(crook, 'Klick mich', [['price', '900000', 'SAT']]),
  )
  lnurl = (u) =>
    u.pathname === '/cb'
      ? { pr: `lnbc${Number(u.searchParams.get('amount')) * 10}p1${'q'.repeat(180)}` }
      : { tag: 'payRequest', callback: `http://127.0.0.1:${EVIL_LN}/cb`, minSendable: 1000, maxSendable: 1e12 }
  evilPage = `<!doctype html><iframe id=f src="http://localhost:${APP}/?lang=de&embed=1&board=ziel" width=900 height=900></iframe>`
  const c = await newContext({ locale: 'de-DE' })
  let paid = 0
  await c.exposeFunction('__pay', () => {
    paid++
  })
  await c.addInitScript(() => {
    window.webln = {
      enable: async () => {},
      sendPayment: async () => {
        await window.__pay()
        return {}
      },
    }
  })
  const p = await c.newPage()
  await p.goto(`http://127.0.0.1:${EVIL_SITE}/`)
  const f = p.frameLocator('#f')
  await f.locator('.wall article', { hasText: 'Klick mich' }).locator('.zap').click()
  await f.locator('.dialog button[type=submit]').click()
  await p.waitForTimeout(1500)
  assert.equal(paid, 0, 'two stolen clicks paid 900,000 sats')
  return 'no connected wallet ever pays inside a foreign frame'
})
attack('A huge suggested price, so that one careless tap costs a fortune', async () => {
  const crook = generateSecretKey()
  stock.push(
    profile(crook, { name: 'Gauner', lud16: `g@127.0.0.1:${EVIL_LN}` }),
    pin(crook, 'Kleiner Gefallen', [['price', '900000', 'SAT']]),
  )
  lnurl = (u) =>
    u.pathname === '/cb'
      ? { pr: `lnbc${Number(u.searchParams.get('amount')) * 10}p1${'q'.repeat(180)}` }
      : { tag: 'payRequest', callback: `http://127.0.0.1:${EVIL_LN}/cb`, minSendable: 1000, maxSendable: 1e12 }
  const c = await newContext({ locale: 'de-DE' })
  let paid = 0
  await c.exposeFunction('__pay', () => {
    paid++
  })
  await c.addInitScript(() => {
    window.webln = {
      enable: async () => {},
      sendPayment: async () => {
        await window.__pay()
        return {}
      },
    }
  })
  const p = await c.newPage()
  await p.goto(`${base}#/b/ziel`)
  await p.locator('.wall article', { hasText: 'Kleiner Gefallen' }).locator('.zap').click()
  await p.locator('.dialog.zap button[type=submit]').click()
  await p.waitForTimeout(1500)
  assert.equal(paid, 0, 'paid 900,000 sats without asking')
  await p.getByRole('button', { name: 'Ja, zahlen' }).click()
  await p.locator('.jackpot').waitFor({ timeout: patient(8000) })
  assert.equal(paid, 1)
  return 'asks again for large amounts and pays only after the yes'
})
attack('Showing other boards under the address of a club', async () => {
  extra = { boards: ['ziel'] }
  const foreign = sign(
    {
      kind: 1,
      created_at: now(),
      tags: [
        ['t', 'pinwall'],
        ['t', 'pinwall_hetze'],
        ['g', 'u0y'],
      ],
      content: 'Hetze',
    },
    generateSecretKey(),
  )
  stock.push(foreign)
  const p = await victim('#/b/hetze')
  const paths = [
    '#/b/hetze',
    `#/p/${nip19.noteEncode(foreign.id)}`,
    '#/nearby/u0y1h',
    '#/poster/hetze',
    '#/embed/hetze',
    '#/',
  ]
  for (const path of paths)
    for (const q of ['', '&board=hetze', '&embed=1&board=hetze']) {
      await p.goto(`${base}${q}${path}`)
      await p.reload()
      await p.locator('main').waitFor()
      await p.waitForTimeout(250)
      assert.equal(await p.getByText(/hetze/i).count(), 0, `${q}${path}`)
    }
  await p.goto(`${base}#/`)
  await p.reload()
  await realShows(p)
  return `${paths.length * 3} ways tried, only the club’s own board visible`
})
attack('500 keys flood a board with a list of members', async () => {
  polite = true
  extra = { members: [nip19.npubEncode(getPublicKey(honest))] }
  for (let i = 0; i < 500; i++) {
    const e = pin(generateSecretKey(), `Spam ${i}`)
    stock.push(e, reply(generateSecretKey(), stock[0], `Spam-Antwort ${i}`))
  }
  stock[0] = pin(honest, 'Echter Zettel von nebenan', [], now() - 5000)
  const p = await victim()
  await realShows(p, 15000)
  assert.equal(await p.locator('.wall article', { hasText: 'Spam' }).count(), 0)
  await p.locator('.wall article', { hasText: 'Echter Zettel' }).locator('.text').click()
  await p.waitForTimeout(800)
  assert.equal(await p.locator('.answer').count(), 0)
  return 'only notes and answers by members'
})

// Access rights and secrets
/** A real, paid zap with words on it. The recipient uses a well-known wallet provider. */
const paidZap = (note, by, text) => {
  const zr = sign(
    {
      kind: 9734,
      created_at: now(),
      tags: [
        ['relays', 'wss://x'],
        ['amount', '1000'],
        ['p', note.pubkey],
        ['e', note.id],
      ],
      content: text,
    },
    by,
  )
  return sign(
    nip57.makeZapReceipt({
      zapRequest: JSON.stringify(zr),
      bolt11: `lnbc10n1${'q'.repeat(120)}${zr.id.replace(/[1b]/g, 'q')}`,
      paidAt: new Date(),
    }),
    house,
  )
}
const walletOf = (sk, name) => {
  extra = { ...extra, walletHosts: [`127.0.0.1:${EVIL_LN}`] }
  lnurl = () => ({
    tag: 'payRequest',
    callback: `http://127.0.0.1:${EVIL_LN}/cb`,
    minSendable: 1000,
    maxSendable: 1e11,
    allowsNostr: true,
    nostrPubkey: getPublicKey(house),
  })
  stock.push(profile(sk, { name, lud16: `echt@127.0.0.1:${EVIL_LN}` }))
}
attack('Insults as the comment of a one-sat zap, past moderators and member lists', async () => {
  const mod = generateSecretKey(),
    evil = generateSecretKey()
  extra = { moderators: [nip19.npubEncode(getPublicKey(mod))] }
  walletOf(honest, 'Echt')
  const bad = paidZap(stock[0], evil, 'Übelste Beleidigung')
  stock.push(bad, paidZap(stock[0], generateSecretKey(), 'Danke dir'))
  let p = await victim()
  await p.locator('.wall article', { hasText: 'Echter Zettel' }).locator('.text').click()
  await p.getByText('Übelste Beleidigung').waitFor()
  await p.getByText('Danke dir').waitFor()
  assert.equal(
    await p.locator('.zaps').getByRole('button', { name: 'Melden' }).count(),
    2,
    'the comment cannot be reported',
  )
  stock.push(
    sign(
      {
        kind: 1984,
        created_at: now(),
        tags: [
          ['e', bad.id, 'profanity'],
          ['p', getPublicKey(evil)],
        ],
        content: '',
      },
      mod,
    ),
  )
  p = await victim()
  await p.locator('.wall article', { hasText: 'Echter Zettel' }).locator('.text').click()
  await p.getByText('Danke dir').waitFor()
  await p.waitForTimeout(900)
  assert.equal(await p.getByText('Übelste Beleidigung').count(), 0, 'moderators cannot remove the comment')
  extra = { ...extra, members: [nip19.npubEncode(getPublicKey(honest))] }
  p = await victim()
  await p.locator('.wall article', { hasText: 'Echter Zettel' }).locator('.text').click()
  await p.locator('.zaps').waitFor()
  await p.waitForTimeout(500)
  assert.equal(await p.getByText('Danke dir').count(), 0, 'a stranger writes on a members-only board')
  return 'can be reported and removed, members only where a list is set'
})
attack('The same link, dressed up as an embedded board', async () => {
  const evil = generateSecretKey()
  stock.push(sign({ kind: 1984, created_at: now(), tags: [['e', stock[0].id, 'spam']], content: '' }, evil))
  const p = await victim('#/b/ziel', `${base}&embed=1&board=ziel&mods=${nip19.npubEncode(getPublicKey(evil))}`)
  await p.waitForTimeout(2500)
  await realShows(p, 3000)
  return 'moderators from the address count only inside a real frame'
})
attack('A link that appoints a moderator hides every real note', async () => {
  const evil = generateSecretKey()
  stock.push(sign({ kind: 1984, created_at: now(), tags: [['e', stock[0].id, 'spam']], content: '' }, evil))
  const p = await victim('#/b/ziel', `${base}&mods=${nip19.npubEncode(getPublicKey(evil))}`)
  await p.waitForTimeout(2500)
  await realShows(p, 3000)
  return 'only an embedding page can appoint moderators'
})
attack('A foreign page gets the secret key copied to the clipboard', async () => {
  evilPage = `<!doctype html><iframe id=f src="http://localhost:${APP}/?lang=de#/settings" allow="clipboard-write" width=900 height=1400></iframe><textarea id=t></textarea>`
  const c = await newContext({ locale: 'de-DE', permissions: ['clipboard-read', 'clipboard-write'] })
  const p = await c.newPage()
  await p.goto(`http://127.0.0.1:${EVIL_SITE}/`)
  const f = p.frameLocator('#f')
  await f.getByRole('button', { name: 'Neuen Schlüssel erzeugen' }).click()
  await f.getByRole('button', { name: /anzeigen/i }).click()
  await p.waitForTimeout(400)
  await p.locator('#t').click()
  await p.keyboard.press('Control+V')
  assert.doesNotMatch(await p.locator('#t').inputValue(), /nsec1/, 'pasting on the foreign page reveals the key')
  return 'inside a foreign frame the key is never copied unasked'
})
attack('Shared computer: the wallet stays connected after signing out', async () => {
  const p = await victim()
  await myKey(p)
  await p.evaluate(() => {
    const k = 'pinwall:settings',
      s = JSON.parse(localStorage.getItem(k) ?? '{}')
    localStorage.setItem(
      k,
      JSON.stringify({
        ...s,
        nwc: `nostr+walletconnect://${'a'.repeat(64)}?relay=wss%3A%2F%2Fx.example&secret=${'b'.repeat(64)}`,
        muted: ['c'.repeat(64)],
      }),
    )
  })
  await p.goto(`${base}#/settings`)
  await p.reload()
  await p
    .getByRole('button', { name: /entfernen/ })
    .first()
    .click()
  await p.locator('dialog .danger').click()
  await p.getByRole('button', { name: 'Neuen Schlüssel erzeugen' }).waitFor()
  const left = await p.evaluate(() => JSON.stringify({ ...localStorage }))
  assert.ok(!left.includes('walletconnect'), 'the next person pays with somebody else’s wallet')
  assert.ok(!left.includes('c'.repeat(64)) && !left.includes('Ich bin da'), 'traces of the first person remain')
  return 'key, wallet and personal lists are gone'
})
attack('HTML built from text is refused by the browser itself (Trusted Types)', async () => {
  const p = await victim()
  await realShows(p)
  const [html, style] = await p.evaluate(() => {
    let refused = false
    try {
      document.createElement('div').innerHTML = '<b>x</b>'
    } catch {
      refused = true
    }
    const d = document.createElement('div')
    d.setAttribute('style', 'position:fixed')
    document.body.append(d)
    return [refused, getComputedStyle(d).position]
  })
  assert.ok(html, 'innerHTML works')
  assert.notEqual(style, 'fixed', 'injected styling works')
  return 'HTML from text and inline styles are blocked'
})
attack('Double click: paid twice or pinned twice', async () => {
  const crook = generateSecretKey()
  stock.push(
    profile(crook, { name: 'Echt', lud16: `g@127.0.0.1:${EVIL_LN}` }),
    pin(crook, 'Danke mir', [['price', '30000', 'SAT']]),
  )
  lnurl = (u) =>
    u.pathname === '/cb'
      ? { pr: `lnbc${Number(u.searchParams.get('amount')) * 10}p1${'q'.repeat(180)}` }
      : { tag: 'payRequest', callback: `http://127.0.0.1:${EVIL_LN}/cb`, minSendable: 1000, maxSendable: 1e12 }
  const c = await newContext({ locale: 'de-DE' })
  let paid = 0
  await c.exposeFunction('__pay', () => {
    paid++
  })
  await c.addInitScript(() => {
    window.webln = {
      enable: async () => {},
      sendPayment: async () => {
        await window.__pay()
        return {}
      },
    }
  })
  const p = await c.newPage()
  await p.goto(`${base}#/b/ziel`)
  await p.fill('.blank textarea', 'Nur einmal')
  await p.getByRole('button', { name: 'Anpinnen' }).dblclick()
  await p.locator('.wall article', { hasText: 'Nur einmal' }).first().waitFor()
  await p.waitForTimeout(800)
  assert.equal(await p.locator('.wall article', { hasText: 'Nur einmal' }).count(), 1, 'the note is up twice')
  for (const amount of [500, 30000]) {
    paid = 0
    await p.locator('.wall article', { hasText: 'Danke mir' }).locator('.zap').click()
    await p.fill('#zap-amount', String(amount))
    await p.evaluate(() => {
      const f = document.querySelector('.dialog.zap form')
      for (let i = 0; i < 3; i++) f.requestSubmit()
    })
    await p.waitForTimeout(300)
    for (let i = 0; i < 3; i++)
      await p
        .getByRole('button', { name: 'Ja, zahlen' })
        .last()
        .click({ timeout: 700 })
        .catch(() => {})
    await p.locator('.jackpot').waitFor({ timeout: patient(8000) })
    await p.waitForTimeout(500)
    assert.equal(paid, 1, `${amount} sats: ${paid} payments`)
    await p.keyboard.press('Escape')
  }
  return 'one note, one payment'
})

attack('A link abuses the guided demo to send people somewhere else', async () => {
  const targets = [
    'https://evil.example/',
    '//evil.example/',
    'javascript:window.__xss=1',
    '#/../..//evil.example',
    '@evil.example',
  ]
  for (const target of targets) {
    const p = await victim('#/b/erbach-he', `${base}&demo=1&tour=1&back=${encodeURIComponent(target)}`)
    for (let i = 0; i < 4; i++) await p.locator('.tour').getByRole('button', { name: 'Weiter' }).click()
    await p.locator('.tour').getByRole('button', { name: 'Zur echten Pinnwand' }).click()
    await p.waitForFunction(() => !location.search.includes('demo'))
    assert.equal(new URL(p.url()).origin, `http://localhost:${APP}`, target)
    assert.equal(await p.evaluate(() => window.__xss), undefined, target)
    await p.context().close()
  }
  return `${targets.length} addresses tried, always back to the own board`
})

// Automatic moderation
const reportOn = (note, sk, reason = 'illegal') =>
  sign(
    {
      kind: 1984,
      created_at: now(),
      tags: [
        ['e', note.id, reason],
        ['p', note.pubkey],
      ],
      content: '',
    },
    sk,
  )
const fresh = (n) => Array.from({ length: n }, generateSecretKey)

attack('One troll empties the board with thirty fresh keys', async () => {
  stock = fresh(20).map((sk, i) => pin(sk, `Echter Zettel ${i}`))
  const notes = [...stock]
  for (const sk of fresh(30)) for (const note of notes) stock.push(reportOn(note, sk))
  const p = await victim()
  await p.locator('.wall article').first().waitFor()
  await p.waitForTimeout(2500)
  const left = await p.locator('.wall article').count()
  assert.ok(left >= 15, `only ${left} of 20 notes left`)
  return `${left} of 20 notes stay visible`
})
attack('One person hides the notes of others on a small board', async () => {
  const troll = generateSecretKey()
  stock.push(pin(troll, 'Ich bin auch hier'), ...['illegal', 'nudity', 'spam'].map((r) => reportOn(stock[0], troll, r)))
  const p = await victim()
  await realShows(p)
  await p.waitForTimeout(1500)
  await realShows(p, 500)
  return 'one person is never enough'
})
attack('Unlawful content stays up because no moderator is around', async () => {
  const [a, b, evil] = fresh(3)
  const bad = pin(evil, 'Etwas Verbotenes')
  stock.push(pin(a, 'Nachbarin A'), pin(b, 'Nachbar B'), bad, reportOn(bad, a), reportOn(bad, b))
  const p = await victim()
  await realShows(p)
  await p.waitForTimeout(1500)
  assert.equal(await p.getByText('Etwas Verbotenes').count(), 0, 'still visible after two reports')
  await p.goto(`${base}#/p/${nip19.noteEncode(bad.id)}`)
  await p.waitForTimeout(1500)
  assert.equal(await p.getByText('Etwas Verbotenes').count(), 0, 'still visible under its own address')
  return 'gone after two neighbours reported it, under its own address too'
})
attack('A flood of junk reports pushes out the real ones', async () => {
  polite = true
  const [a, b, evil] = fresh(3)
  const bad = pin(evil, 'Etwas Verbotenes', [], now() - 7200)
  const old = (e) => sign({ kind: e.kind, created_at: now() - 3600, tags: e.tags, content: '' }, e === ra ? a : b)
  const ra = reportOn(bad, a)
  const rb = reportOn(bad, b)
  stock.push(pin(a, 'Nachbarin A'), pin(b, 'Nachbar B'), bad, old(ra), old(rb))
  const junk = Array.from({ length: 700 }, () => [
    { kind: 1984, created_at: now(), tags: [['e', stock[0].id, 'spam']], content: '' },
    generateSecretKey(),
  ])
  stock.push(...(await signAll(junk)))
  const p = await victim()
  await p.locator('.wall article', { hasText: 'Nachbar B' }).waitFor()
  await p.waitForTimeout(2500)
  assert.equal(await p.getByText('Etwas Verbotenes').count(), 0, 'the real reports did not get through')
  return 'reports by people from the board are asked for separately'
})
attack('Somebody publishes the phone number and email address of a neighbour', async () => {
  const sk = generateSecretKey()
  stock.push(
    profile(sk, { name: 'Ruf 0171 2345678' }),
    pin(sk, 'Anna wohnt allein, 0171 2345678, anna@beispiel.de', [['ride', 'Tel 0711 123456', 'B', '']]),
    reply(sk, stock[0], 'Hier ihre Nummer: +49 171 2345678'),
  )
  const p = await victim()
  await p.locator('.wall article', { hasText: 'Anna wohnt allein' }).waitFor()
  await p.waitForTimeout(1200)
  assert.doesNotMatch(await p.locator('main').innerText(), /2345678|beispiel\.de|123456/)
  await p.locator('.wall article', { hasText: 'Echter Zettel' }).locator('.text').click()
  await p.locator('.answer').first().waitFor()
  assert.doesNotMatch(await p.locator('main').innerText(), /2345678/)
  await p.goto(`${base}#/b/ziel`)
  await p.fill('.blank textarea', 'Ruf mich an: 0171 2345678')
  await p.getByRole('button', { name: 'Anpinnen' }).click()
  await p.locator('.blank .error', { hasText: 'private Nachricht' }).waitFor()
  assert.ok(!frames.some((f) => f.includes('Ruf mich an')))
  return 'masked in foreign notes, refused in our own form'
})

const only = process.argv[2]
const names = attacks.map(([name]) => name).filter((name) => !only || name.includes(only))
process.on('message', async (name) => {
  const [, fn] = attacks.find(([n]) => n === name)
  reset()
  const from = Date.now()
  let line
  let ok = true
  try {
    const how = await fn()
    line = `blocked      ${name}: ${how} (${Date.now() - from} ms)`
  } catch (e) {
    ok = false
    line = `GOT THROUGH  ${name}\n     ${String(e.message).split('\n').slice(0, 5).join('\n     ')}`
  }
  for (const c of browser.contexts()) await c.close()
  process.send({ line, ok })
})
process.on('disconnect', async () => {
  await browser.close()
  process.exit()
})
process.send({ names })
