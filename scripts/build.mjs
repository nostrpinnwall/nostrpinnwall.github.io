// Builds the app into dist/.
//   --serve   development server on localhost, rebuilds on every change
//   --lan     with --serve: also reachable for phones in the same network, with
//             real notes instead of the demo
//   --tests   bundles the unit tests instead
import { appendFileSync, cpSync, mkdirSync, readdirSync, readFileSync, rmSync, watch, writeFileSync } from 'node:fs'
import { networkInterfaces } from 'node:os'
import { fileURLToPath } from 'node:url'
import { build, context, transform } from 'esbuild'
import qrcode from 'qrcode-generator'
import { thirdPartyLicences } from './licences.mjs'

process.chdir(fileURLToPath(new URL('..', import.meta.url)))
const has = (flag) => process.argv.includes(flag)
const serve = has('--serve')
const lan = has('--lan')

if (has('--tests')) {
  rmSync('tests/.build', { recursive: true, force: true })
  await build({
    entryPoints: readdirSync('tests/unit').map((name) => `tests/unit/${name}`),
    bundle: true,
    platform: 'node',
    format: 'esm',
    outdir: 'tests/.build',
    outExtension: { '.js': '.mjs' },
    logLevel: 'warning',
  })
  process.exit(0)
}

const FONTS = {
  'luckiest-guy': 'luckiest-guy/files/luckiest-guy-latin-400-normal.woff2',
  'barlow-500': 'barlow/files/barlow-latin-500-normal.woff2',
  'barlow-700': 'barlow/files/barlow-latin-700-normal.woff2',
  'barlow-500-ext': 'barlow/files/barlow-latin-ext-500-normal.woff2',
  'barlow-700-ext': 'barlow/files/barlow-latin-ext-700-normal.woff2',
  doto: 'doto/files/doto-latin-900-normal.woff2',
}
mkdirSync('public/fonts', { recursive: true })
for (const [name, file] of Object.entries(FONTS)) {
  cpSync(`node_modules/@fontsource/${file}`, `public/fonts/${name}.woff2`)
}
for (const name of ['luckiest-guy', 'barlow', 'doto']) {
  cpSync(`node_modules/@fontsource/${name}/LICENSE`, `public/fonts/${name}-LICENSE.txt`)
}

const out = lan ? '.lan' : serve ? '.dev' : 'dist'
const copyPublic = async () => {
  cpSync('public', out, { recursive: true })
  // One stylesheet, without nested rules for browsers from before 2023.
  const css = ['styles.css', 'look.css'].map((name) => readFileSync(`public/${name}`, 'utf8')).join('\n')
  const target = ['chrome97', 'firefox98', 'safari15.4']
  writeFileSync(`${out}/styles.css`, (await transform(css, { loader: 'css', target, minify: !serve })).code)
  rmSync(`${out}/look.css`)
  // Messengers need an absolute URL for the preview picture. In workflows GitHub provides it.
  const [owner, repo] = (process.env.GITHUB_REPOSITORY ?? '').split('/')
  const site =
    process.env.SITE_URL ??
    (repo ? `https://${repo.endsWith('.github.io') ? repo : `${owner}.github.io/${repo}`}/` : '')
  if (site) {
    const page = readFileSync(`${out}/index.html`, 'utf8')
    writeFileSync(
      `${out}/index.html`,
      page.replace('content="icons/share.png"', `content="${new URL('icons/share.png', site)}"`),
    )
  }
  if (lan) appendFileSync(`${out}/config.js`, '\nwindow.PINWALL_CONFIG.demoOnly = false;\n')
}
rmSync(out, { recursive: true, force: true })
await copyPublic()
cpSync('LICENSE', `${out}/LICENSE`)
writeFileSync(`${out}/THIRD-PARTY-LICENCES.txt`, thirdPartyLicences())

const options = {
  entryPoints: ['src/main.ts'],
  outfile: `${out}/app.js`,
  bundle: true,
  format: 'esm',
  target: ['es2022'],
  minify: !serve,
  sourcemap: true,
  legalComments: 'none',
  logLevel: 'info',
  // Live reload, except with --lan, where people may be writing a note.
  ...(serve && !lan
    ? { banner: { js: "new EventSource('/esbuild').addEventListener('change', () => location.reload());" } }
    : {}),
}

if (!serve) {
  await build(options)
  process.exit(0)
}

const port = Number(process.env.PORT) || 4321
const watcher = await context(options)
await watcher.watch()
// Editors save through temporary files, which may be gone before they are copied.
let copying
watch('public', { recursive: process.platform !== 'linux' }, () => {
  clearTimeout(copying)
  copying = setTimeout(() => copyPublic().catch((e) => console.warn(`Not copied: ${e.message}`)), 80)
})
await watcher.serve({ servedir: out, port, host: lan ? '0.0.0.0' : '127.0.0.1' })
console.log(`Pinwall is running on http://localhost:${port}`)
if (lan) showLanAddress()

function showLanAddress() {
  const privateRange = /^(192\.168|10|172\.(1[6-9]|2\d|3[01]))\./
  const own = Object.values(networkInterfaces())
    .flat()
    .find((i) => i.family === 'IPv4' && !i.internal && privateRange.test(i.address))
  if (!own) return console.log('No local network found.')
  const url = `http://${own.address}:${port}/#/b/my-test`
  const code = qrcode(0, 'L')
  code.addData(url)
  code.make()
  console.log(`\nOpen on a phone in the same network: ${url}\n\n${code.createASCII(1, 2)}`)
  console.log('Careful: whatever you pin there is public on the real Nostr network. Stop with Ctrl+C.')
}
