import { isOpenBoard, loadPlaces, slugify } from '../core/boards'
import { config } from '../core/config'
import { decodeGeohash } from '../core/geo'
import { getLang, t } from '../core/i18n'
import { removeExpiredPhotos } from '../core/photos'
import { settings, updateSettings } from '../core/store'
import { balance } from './balance'
import { iconButton, noteId } from './bits'
import { boardPage, nearPage } from './board'
import { cssVar, ctx, dress, fullUrl, go, isModern, setLights, wear, wordmarkOf } from './context'
import { detailPage } from './detail'
import { fill, h } from './dom'
import { donatePage } from './donate'
import { embedPage } from './embed'
import { guidePage } from './guide'
import { homePage, surprise } from './home'
import { chatPage, mail, postPage, startMail } from './inbox'
import { endFlash, jackpot } from './jackpot'
import { legalPage } from './legal'
import { posterPage } from './poster'
import { privacyPage } from './privacy'
import { settingsPage } from './settings'
import { startTour, welcome } from './tour'

export interface Page {
  title: string
  el: HTMLElement
  /** Clean-up before the next page is shown. */
  leave?(): void
}

const first = slugify(config.boards[0] ?? '')
const ownBoard = (): string => (ctx.board && isOpenBoard(ctx.board) ? ctx.board : first || 'pinwall')
const home = (): string => (ctx.embed ? `#/b/${ownBoard()}` : '#/')
/** With a single board there is no front page. */
const front = (): Page | Promise<Page> => (ctx.embed || config.boards.length === 1 ? boardPage(ownBoard()) : homePage())

function route(): Page | Promise<Page> {
  let hash = location.hash || (ctx.board ? `#/b/${ownBoard()}` : home())
  try {
    hash = decodeURIComponent(hash)
  } catch {
    /* unreadable address: carry on with the raw text */
  }
  const [, name = '', arg = '', more = ''] = hash.split('/')
  if (['b', 'embed', 'poster'].includes(name) && !isOpenBoard(slugify(arg))) return front()
  if (name === 'b' && slugify(arg)) return boardPage(slugify(arg))
  if (name === 'nearby' && !config.boards.length && decodeGeohash(arg)) return nearPage(arg.slice(0, 5))
  if (name === 'p') {
    const id = noteId(arg)
    if (id) return detailPage(id)
  }
  if (name === 'inbox') return arg ? chatPage(arg) : postPage()
  if (name === 'settings') return settingsPage()
  if (name === 'start') return guidePage(arg, more)
  if (name === 'donate' && config.supportAddress) return donatePage()
  if (name === 'legal') return legalPage()
  if (name === 'privacy') return privacyPage()
  if (name === 'embed' && slugify(arg)) return embedPage(slugify(arg))
  if (name === 'poster' && slugify(arg)) return posterPage(slugify(arg))
  return front()
}

export function startApp(root: HTMLElement): void {
  document.documentElement.lang = getLang()
  document.querySelector('meta[name=description]')?.setAttribute('content', t('intro'))
  const plain = ctx.theme.startsWith('plain')
  document.documentElement.classList.toggle('plain', plain)
  if (plain && ctx.accent) {
    document.documentElement.style.setProperty('--accent', ctx.accent.colour)
    document.documentElement.style.setProperty('--on-accent', ctx.accent.on)
  }
  document.documentElement.classList.toggle('embed', ctx.embed)

  const modern = isModern()
  document.documentElement.classList.toggle('modern', modern)
  const wordmark = h('img', { src: wordmarkOf(), alt: 'Pinwall', width: '1120', height: '480' })
  document.addEventListener('pinwall:look', () => {
    wordmark.setAttribute('src', wordmarkOf())
    if (modern) document.querySelector('meta[name=theme-color]')?.setAttribute('content', cssVar('--bg'))
  })
  dress()

  const view = h('div', { id: 'view' })
  fill(root, header(wordmark), view, footer())

  let page: Page | null = null
  let turn = 0
  const scroll = new Map<string, number>()
  let here = location.hash
  const show = async () => {
    const mine = ++turn
    scroll.set(here, scrollY)
    here = location.hash
    let next: Page
    try {
      next = await route()
    } catch (e) {
      console.error('Pinwall:', e)
      next = await front()
    }
    if (mine !== turn) return next.leave?.()
    page?.leave?.()
    endFlash()
    const moved = page !== null
    page = next
    fill(view, next.el)
    document.title = next.el.classList.contains('home') ? `Pinwall: ${next.title}` : `${next.title} · Pinwall`
    scrollTo(0, next.el.classList.contains('board') ? (scroll.get(here) ?? 0) : 0)
    report()
    if (moved && ctx.embed && parent !== window) parent.postMessage({ pinwall: 'top' }, '*')
  }
  addEventListener('hashchange', () => void show())

  document.addEventListener('pinwall:jackpot', (e) => jackpot((e as CustomEvent<number>).detail))
  startMail()
  void removeExpiredPhotos()
  void loadPlaces()
  void show()
  welcome()
  startTour()

  // Lets the surrounding page grow the iframe with its content (attribute height="auto").
  function report(): void {
    if (ctx.embed && parent !== window)
      parent.postMessage({ pinwall: 'height', height: Math.ceil(root.getBoundingClientRect().height) }, '*')
  }
  if (ctx.embed) new ResizeObserver(report).observe(root)
}

function header(wordmark: HTMLElement): HTMLElement {
  const badge = h('span', { class: 'badge', hidden: true })
  const inbox = iconButton('mail', t('inbox'), () => go('#/inbox'))
  inbox.append(badge)
  mail.onchange.add(() => {
    const n = mail.unread()
    badge.textContent = n > 99 ? '99+' : String(n)
    badge.hidden = n === 0
    inbox.setAttribute('aria-label', n ? `${t('inbox')} (${n})` : t('inbox'))
  })
  return h(
    'header',
    { class: 'bar' },
    ctx.embed
      ? h(
          'a',
          { class: 'brand', href: fullUrl(home()), target: '_blank', rel: 'noopener', title: t('openFull') },
          wordmark,
        )
      : h('a', { class: 'brand', href: '#/' }, wordmark),
    ctx.demo ? h('span', { class: 'demo-tag' }, 'Demo') : null,
    balance(),
    h(
      'nav',
      { 'aria-label': 'Pinwall' },
      isModern() && !ctx.embed ? colourSwitch() : null,
      inbox,
      iconButton('gear', t('settings'), () => go('#/settings')),
    ),
  )
}

function footer(): HTMLElement {
  const links = [
    [config.imprintUrl, t('imprint')],
    [config.privacyUrl, t('privacy')],
    [config.sourceUrl, t('source')],
  ].filter(([href]) => href)
  const ownPrivacy = !config.demoOnly && !config.privacyUrl
  return h(
    'footer',
    { class: 'foot' },
    ctx.demo
      ? h(
          'p',
          { class: 'demo' },
          t('demoBanner'),
          ' ',
          ctx.embed || config.demoOnly ? null : h('a', { href: appRoot() }, t('demoLeave')),
        )
      : null,
    h(
      'p',
      null,
      ctx.theme.startsWith('plain')
        ? h('a', { href: fullUrl(home()), target: '_blank', rel: 'noopener' }, 'Pinwall')
        : null,
      h('a', { href: '#/start' }, t('guideTitle')),
      config.supportAddress && !ctx.embed ? h('a', { href: '#/donate' }, t('donate')) : null,
      h('a', { href: '#/legal' }, t('legalTitle')),
      ownPrivacy ? h('a', { href: '#/privacy' }, t('privacy')) : null,
      links.map(([href, label]) => h('a', { href, target: '_blank', rel: 'noopener' }, label)),
      ctx.embed ? null : languageSwitch(),
    ),
    isModern() && !ctx.embed ? oldWeb() : null,
  )
}

function colourSwitch(): HTMLElement {
  const el = h(
    'button',
    {
      type: 'button',
      class: 'colours',
      role: 'switch',
      title: t('lookLabel'),
      'aria-label': t('lookLabel'),
      onclick: () => wear(ctx.theme === 'mono' ? 'bright' : 'mono'),
    },
    h('span'),
  )
  const show = () => el.setAttribute('aria-checked', String(ctx.theme !== 'mono'))
  document.addEventListener('pinwall:look', show)
  show()
  return el
}

function oldWeb(): HTMLElement {
  return h(
    'p',
    { class: 'old-web' },
    h('img', { src: 'badge.svg', alt: '', width: '88', height: '31' }),
    h('span', null, t('bestViewed')),
    h(
      'button',
      { type: 'button', class: 'link', onclick: () => setLights(settings().lights === 'off' ? 'on' : 'off') },
      t('lights'),
    ),
    config.boards.length ? null : h('button', { type: 'button', class: 'link', onclick: surprise }, t('surprise')),
  )
}

function languageSwitch(): HTMLElement {
  const other = getLang() === 'de' ? 'en' : 'de'
  return h(
    'button',
    {
      type: 'button',
      class: 'link',
      lang: other,
      onclick: () => {
        updateSettings({ lang: other })
        const url = new URL(location.href)
        url.searchParams.delete('lang')
        // Only the query changes, so the page has to be reloaded by hand.
        history.replaceState(null, '', url)
        location.reload()
      },
    },
    other === 'de' ? 'Deutsch' : 'English',
  )
}

const appRoot = (): string => fullUrl('').replace('?demo=1', '')
