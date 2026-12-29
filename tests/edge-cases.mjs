// What goes wrong in everyday use: no signal, a relay that vanishes, blocked
// storage, old browsers. Runs on this machine only and needs openssl for a
// throwaway certificate, because service workers insist on https.
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { webcrypto } from 'node:crypto'

if (!globalThis.crypto) globalThis.crypto = webcrypto

import { existsSync, mkdtempSync, readFileSync, statSync } from 'node:fs'
import { createServer } from 'node:https'
import { tmpdir } from 'node:os'
import { extname, join, normalize } from 'node:path'
import { fileURLToPath } from 'node:url'
import { gzipSync } from 'node:zlib'
import { finalizeEvent, generateSecretKey, getPublicKey, matchFilter } from 'nostr-tools'
import { chromium } from 'playwright-core'
import { WebSocketServer } from 'ws'
import { patient } from './lib/patience.mjs'

const root = fileURLToPath(new URL('..', import.meta.url))
const APP = Number(process.env.PORTS) || 4700,
  RELAY = APP + 1
const now = () => Math.floor(Date.now() / 1000)
const stock = []
const pin = (text, sk = generateSecretKey()) =>
  finalizeEvent(
    {
      kind: 1,
      created_at: now(),
      tags: [
        ['t', 'pinwall'],
        ['t', 'pinwall_probe'],
      ],
      content: text,
    },
    sk,
  )
stock.push(pin('Zettel von nebenan'))

let relay
const openRelay = () =>
  new Promise((ready) => {
    relay = new WebSocketServer({ port: RELAY, host: '127.0.0.1' }, ready)
    relay.on('connection', (c) =>
      c.on('message', (m) => {
        const d = JSON.parse(String(m))
        if (d[0] === 'EVENT') {
          stock.push(d[1])
          c.send(JSON.stringify(['OK', d[1].id, true, '']))
        }
        if (d[0] === 'REQ') {
          for (const e of stock)
            if (d.slice(2).some((f) => matchFilter(f, e))) c.send(JSON.stringify(['EVENT', d[1], e]))
          c.send(JSON.stringify(['EOSE', d[1]]))
        }
      }),
    )
  })
const closeRelay = () =>
  new Promise((done) => {
    relay.clients.forEach((c) => c.terminate())
    relay.close(done)
  })
await openRelay()

const dir = mkdtempSync(join(tmpdir(), 'pinwall-'))
execFileSync(
  'openssl',
  [
    'req',
    '-x509',
    '-newkey',
    'rsa:2048',
    '-nodes',
    '-days',
    '2',
    '-subj',
    '/CN=localhost',
    '-keyout',
    join(dir, 'k'),
    '-out',
    join(dir, 'c'),
  ],
  { stdio: 'ignore' },
)
const TYPES = {
  '.html': 'text/html',
  '.js': 'text/javascript',
  '.css': 'text/css',
  '.svg': 'image/svg+xml',
  '.json': 'application/json',
  '.png': 'image/png',
  '.woff2': 'font/woff2',
}
let broken = false
createServer({ key: readFileSync(join(dir, 'k')), cert: readFileSync(join(dir, 'c')) }, (q, s) => {
  const path = normalize(new URL(q.url, 'http://x').pathname)
  if (path === '/config.js') {
    s.setHeader('content-type', 'text/javascript')
    return s.end(`window.PINWALL_CONFIG={relays:["ws://127.0.0.1:${RELAY}"]}`)
  }
  if (path === '/app.js' && broken) {
    s.setHeader('content-type', 'text/javascript')
    return s.end('an old browser cannot read this {{{')
  }
  const file = join(root, 'dist', path === '/' ? 'index.html' : path)
  if (!existsSync(file) || statSync(file).isDirectory()) {
    s.statusCode = 404
    return s.end()
  }
  s.setHeader('content-type', TYPES[extname(file)] ?? 'application/octet-stream')
  // As with any host, text travels compressed.
  if (/\.(?:html|js|css|json|svg)$/.test(file)) {
    s.setHeader('content-encoding', 'gzip')
    return s.end(gzipSync(readFileSync(file)))
  }
  s.end(readFileSync(file))
}).listen(APP, '127.0.0.1')

const browser = await chromium.launch({
  executablePath: process.env.CHROME ?? '/usr/bin/chromium',
  args: ['--no-sandbox', '--ignore-certificate-errors', '--allow-insecure-localhost'],
})
const url = `https://localhost:${APP}/?lang=de#/b/probe`
const tests = []
const test = (name, fn) => tests.push([name, fn])
async function person(init) {
  const c = await browser.newContext({ locale: 'de-DE', ignoreHTTPSErrors: true })
  await c.addInitScript(() => {
    try {
      localStorage.setItem('pinwall:introSeen', 'true')
    } catch {
      /* about:blank has no storage */
    }
  })
  if (init) await c.addInitScript(init)
  const p = await c.newPage()
  p.crashes = []
  p.on('pageerror', (e) => p.crashes.push(e.message))
  return p
}
const note = (p, text) => p.locator('.wall article', { hasText: text })
const write = async (p, text) => {
  await p.fill('.blank textarea', text)
  await p.getByRole('button', { name: 'Anpinnen' }).click()
}

test('Starts without a connection', async () => {
  const p = await person()
  await p.goto(url)
  await note(p, 'Zettel von nebenan').waitFor()
  await p.evaluate(async () => {
    await navigator.serviceWorker.ready
  })
  await p.reload()
  await p.waitForFunction(() => !!navigator.serviceWorker.controller)
  await p.reload()
  await note(p, 'Zettel von nebenan').waitFor()
  await p.context().setOffline(true)
  await p.reload()
  await p.locator('.blank textarea').waitFor({ timeout: patient(8000) })
  assert.deepEqual(p.crashes, [])
})
test('No signal while pinning: the text stays, a second try works, nothing twice', async () => {
  const p = await person()
  await p.goto(url)
  await note(p, 'Zettel von nebenan').waitFor()
  await closeRelay()
  await write(p, 'Im Funkloch geschrieben')
  await p.locator('.blank .error', { hasText: 'Kein Server' }).waitFor({ timeout: patient(20000) })
  assert.equal(await p.inputValue('.blank textarea'), 'Im Funkloch geschrieben')
  await openRelay()
  for (let i = 0; i < 6 && !(await note(p, 'Im Funkloch').count()); i++) {
    await p.getByRole('button', { name: 'Anpinnen' }).click()
    await note(p, 'Im Funkloch')
      .waitFor({ timeout: patient(5000) })
      .catch(() => {})
  }
  assert.equal(await note(p, 'Im Funkloch').count(), 1)
  assert.equal(stock.filter((e) => e.content.includes('Im Funkloch')).length, 1)
})
test('The relay restarts: new notes arrive again by themselves', async () => {
  const p = await person()
  await p.goto(url)
  await note(p, 'Zettel von nebenan').waitFor()
  await closeRelay()
  await p.waitForTimeout(1500)
  await openRelay()
  stock.push(pin('Nach dem Neustart'))
  const from = Date.now()
  await note(p, 'Nach dem Neustart').waitFor({ timeout: patient(45000) })
  return `back after ${Math.round((Date.now() - from) / 1000)} s`
})
test('Storage is full: Pinwall warns before the key is lost', async () => {
  const p = await person(() => {
    Storage.prototype.setItem = () => {
      throw new DOMException('voll', 'QuotaExceededError')
    }
  })
  await p.goto(url)
  await write(p, 'Ohne Speicher')
  await note(p, 'Ohne Speicher').waitFor()
  await p.getByText('Dein Browser speichert hier nichts').waitFor({ timeout: patient(4000) })
  assert.deepEqual(p.crashes, [])
})
test('Storage is blocked: writing still works', async () => {
  const p = await person(() =>
    Object.defineProperty(window, 'localStorage', {
      get() {
        throw new DOMException('gesperrt', 'SecurityError')
      },
    }),
  )
  await p.goto(url)
  // Nothing can be remembered here, so the welcome comes with every visit.
  await p.getByRole('button', { name: 'Direkt zur Pinnwand' }).click()
  await write(p, 'Speicher gesperrt')
  await note(p, 'Speicher gesperrt').waitFor()
  await p.getByText('Dein Browser speichert hier nichts').waitFor({ timeout: patient(4000) })
  assert.deepEqual(p.crashes, [])
})
test('An older browser without recent features can write and read', async () => {
  const p = await person(() => {
    delete AbortSignal.timeout
    delete AbortSignal.any
    delete window.IntersectionObserver
    delete window.trustedTypes
    delete Array.prototype.toSorted
    delete Array.prototype.findLast
    Object.defineProperty(Navigator.prototype, 'locks', { get: () => undefined })
    Object.defineProperty(Navigator.prototype, 'serviceWorker', { get: () => undefined })
  })
  await p.goto(url)
  await write(p, 'Vom alten Handy')
  await note(p, 'Vom alten Handy').locator('.text').click()
  await p.getByRole('heading', { level: 1 }).first().waitFor({ state: 'attached' })
  assert.deepEqual(p.crashes, [])
})
test('A browser that is too old gets an explanation instead of an empty page', async () => {
  broken = true
  try {
    const p = await person()
    await p.goto(url)
    await p.waitForTimeout(5600)
    const box = p.getByText('your browser is too old')
    assert.equal(await box.evaluate((e) => getComputedStyle(e).opacity), '1')
  } finally {
    broken = false
  }
})
test('The browser extension switches accounts unnoticed: nothing is published', async () => {
  const a = getPublicKey(generateSecretKey()),
    sk = generateSecretKey()
  const p = await person()
  await p.context().exposeFunction('__sign', (e) => finalizeEvent(e, sk))
  await p.addInitScript((a) => {
    window.nostr = { getPublicKey: async () => a, signEvent: (e) => window.__sign(e) }
  }, a)
  await p.goto(`https://localhost:${APP}/?lang=de#/settings`)
  await p.getByRole('button', { name: /Browser-Erweiterung/ }).click()
  await p.getByText('Dein öffentlicher Schlüssel').waitFor()
  await p.goto(url)
  await write(p, 'Unter falschem Namen')
  await p.locator('.blank .error', { hasText: /./ }).waitFor()
  assert.ok(!stock.some((e) => e.content.includes('Unter falschem Namen')))
})
test('A slow mobile network (400 kbit/s, 400 ms delay, slowed-down processor)', async () => {
  const p = await person()
  const cdp = await p.context().newCDPSession(p)
  await cdp.send('Network.enable')
  await cdp.send('Network.emulateNetworkConditions', {
    offline: false,
    latency: 400,
    downloadThroughput: 50000,
    uploadThroughput: 25000,
  })
  await cdp.send('Emulation.setCPUThrottlingRate', { rate: 4 })
  // The proper name of the place may arrive later than the board itself.
  const from = Date.now()
  await p.goto(url.replace('probe', 'erbach-he'), { waitUntil: 'commit' })
  await p.locator('.blank textarea').waitFor({ timeout: patient(60000) })
  const s = (Date.now() - from) / 1000
  assert.ok(s < 15, `${s} s until somebody can write`)
  await p.getByRole('heading', { name: 'Erbach (Hessen)' }).waitFor({ timeout: patient(30000) })
  return `ready for writing after ${s.toFixed(1)} s, name of the place after ${((Date.now() - from) / 1000).toFixed(1)} s`
})

let failed = 0
for (const [name, fn] of tests) {
  if (process.argv[2] && !name.includes(process.argv[2])) continue
  try {
    const more = await fn()
    console.log(`ok   ${name}${more ? `: ${more}` : ''}`)
  } catch (e) {
    failed++
    console.log(`FAIL ${name}\n     ${String(e.message).split('\n').slice(0, 4).join('\n     ')}`)
  }
  for (const c of browser.contexts()) await c.close()
}
console.log(failed ? `${failed} edge cases failed` : 'all edge cases passed')
await browser.close()
process.exit(failed ? 1 : 0)
