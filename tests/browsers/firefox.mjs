// Runs flow.js in Firefox.
//   npm i --no-save puppeteer-core@23.11.1
//   SERVE=1 PORTS=4900 node tests/e2e.mjs                    in one terminal
//   node tests/browsers/firefox.mjs 4900 /tmp/screenshots    in another
import { mkdirSync, readFileSync } from 'node:fs'
import puppeteer from 'puppeteer-core'

const PORT = Number(process.argv[2])
const WALLET = `http://127.0.0.1:${PORT + 2}`
const APP = `http://localhost:${PORT}`
const out = process.argv[3]
mkdirSync(out, { recursive: true })
const flow = readFileSync(new URL('./flow.js', import.meta.url), 'utf8')

const browser = await puppeteer.launch({
  browser: 'firefox',
  executablePath: process.env.FIREFOX ?? '/usr/bin/firefox',
  headless: true,
  extraPrefsFirefox: { 'intl.accept_languages': 'de-DE' },
})
console.log(await browser.version())

const messages = new Set()
let failed = 0

async function person(name, width = 1200, height = 850) {
  const page = await (await browser.createBrowserContext()).newPage()
  await page.setViewport({ width, height })
  page.on('console', (m) => ['error', 'warn', 'warning'].includes(m.type()) && messages.add(`${name}: ${m.text()}`))
  page.on('pageerror', (e) => messages.add(`${name}: ${e.message}`))
  return page
}

async function step(page, name, ...args) {
  await page.evaluate(flow)
  try {
    const result = await page.evaluate((n, a) => window.steps[n](...a), name, args)
    console.log(`ok   ${name}: ${result.slice(0, 60)}`)
    return result
  } catch (e) {
    failed++
    console.log(`FAIL ${name}: ${e.message.split('\n')[0]}`)
    await page.screenshot({ path: `${out}/FAILED-${name}.png` }).catch(() => {})
  }
}

const nadine = await person('Nadine')
const tarek = await person('Tarek')
await nadine.goto(`${APP}/?lang=de#/`)
await step(nadine, 'welcome')
await step(nadine, 'pin')
await nadine.reload()
await step(nadine, 'setAddress', `nadine@127.0.0.1:${PORT + 2}`)
await tarek.goto(`${APP}/?lang=de#/`)
await step(tarek, 'welcome')
await step(tarek, 'answer')
await step(nadine, 'seeAnswer')

const invoice = await step(tarek, 'requestInvoice')
await fetch(`${WALLET}/test/settle?pr=${invoice}`)
await step(tarek, 'finishZap')
await step(nadine, 'seeScore')

await step(tarek, 'sendPrivately', 'Wo wohnst du?')
await step(nadine, 'sendPrivately', 'Gartenweg 7')
await step(tarek, 'receivePrivately', 'Gartenweg 7')

const club = await person('club', 1000, 950)
await club.goto(`${APP}/examples/verein.html`)
await step(club, 'embed')

const phone = await person('phone', 320, 568)
await phone.goto(`${APP}/?lang=de#/`)
await step(phone, 'welcome')
await step(phone, 'fitsScreen')

const stored = await (await fetch(`${WALLET}/test/events`)).text()
if (stored.includes('Gartenweg')) {
  failed++
  console.log('FAIL private text is readable on the relay')
}
console.log(messages.size ? `console:\n  ${[...messages].join('\n  ')}` : 'console clean')
console.log(failed ? `${failed} steps failed` : 'all steps passed')
await browser.close()
process.exit(failed || messages.size ? 1 : 0)
