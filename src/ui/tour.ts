import { config } from '../core/config'
import { demoHome } from '../core/demo-content'
import { getLang, type TextKey, t } from '../core/i18n'
import { signer } from '../core/identity'
import { CATEGORIES } from '../core/pins'
import { load, save } from '../core/store'
import { isFramed } from '../core/wallet'
import { appBase, ctx } from './context'
import { calm, dialog, fill, h, type IconName, icon } from './dom'

const SEEN = 'introSeen'

/** Address of the guided demo, with the current page to return to. */
export const tourUrl = (back = '#/'): string =>
  `${appBase()}?${new URLSearchParams({ demo: '1', tour: '1', lang: getLang(), back })}#/b/${demoHome(getLang())}`

/** Offers the demo on the first visit to a real board. */
export function welcome(): void {
  if (ctx.embed || isFramed || ctx.demo || load(SEEN, false) || signer() || location.hash.startsWith('#/legal')) return
  if (location.hash.startsWith('#/privacy')) return
  const d = dialog(t('welcomeTitle'), t('close'), () => save(SEEN, true))
  d.body.append(
    h('p', null, t('welcomeText')),
    h(
      'div',
      { class: 'stack' },
      h(
        'button',
        {
          type: 'button',
          class: 'btn big',
          onclick: () => {
            save(SEEN, true)
            location.href = tourUrl(location.hash || '#/')
          },
        },
        t('welcomeDemo'),
      ),
      h('button', { type: 'button', class: 'btn quiet', onclick: () => d.close() }, t('welcomeSkip')),
    ),
  )
}

/** Dialog that explains the symbols. */
export function explain(): void {
  const row = (name: IconName, title: string, text: string, cls: string | null = null) =>
    h('li', { class: cls }, icon(name), h('div', null, h('b', null, title), h('span', null, text)))
  const d = dialog(t('info'), t('close'))
  d.body.append(
    h(
      'ul',
      { class: 'legend' },
      CATEGORIES.map((c) => row(c, t(`category_${c}`), t(`info_${c}`), `c-${c}`)),
      row('chat', t('reply'), t('infoAnswer')),
      row('lock', t('private'), t('infoPrivate')),
      row('bolt', t('zap'), t('infoZap')),
    ),
    h('p', { class: 'hint' }, t('publicHint')),
  )
  const leave = () => d.close()
  d.body.append(
    h(
      'div',
      { class: 'stack' },
      h('a', { class: 'btn big', href: '#/start', onclick: leave }, t('guideTitle')),
      ctx.embed ? null : h('a', { class: 'btn quiet', href: tourUrl(location.hash || '#/') }, t('welcomeDemo')),
    ),
  )
}

interface Step {
  title: TextKey
  text: TextKey
  /** Event that completes the step. The button works too. */
  until?: string
  /** Selector of the element to highlight. */
  at?: string
}
const STEPS: Step[] = [
  { title: 'tour1Title', text: 'tour1' },
  { title: 'tour2Title', text: 'tour2', until: 'pinwall:pinned', at: '.blank' },
  { title: 'tour3Title', text: 'tour3', until: 'hashchange' },
  { title: 'tour4Title', text: 'tour4', until: 'pinwall:zapped', at: '.answer' },
  { title: 'tour5Title', text: 'tour5' },
]

/** Only accepts targets inside the app, because the value comes from the URL. */
const wayBack = (): string => (/^#\/[a-z0-9/_-]*$/i.test(ctx.back) ? ctx.back : '#/')

export function startTour(): void {
  if (!ctx.demo || ctx.embed || !(ctx.tour || (config.demoOnly && !load(SEEN, false)))) return
  const panel = h('aside', { class: 'tour', 'aria-label': t('tourLabel'), 'aria-live': 'polite' })
  const root = document.documentElement
  let stopWaiting = () => {}

  function finish(): void {
    stopWaiting()
    save(SEEN, true)
    panel.remove()
    delete root.dataset.tour
  }

  function show(index: number): void {
    stopWaiting()
    const step = STEPS[index]
    if (!step) {
      finish()
      return
    }
    root.dataset.tour = String(index + 1)
    const last = index === STEPS.length - 1
    const target = step.until?.startsWith('pinwall:') ? document : window
    const next = () => show(index + 1)
    if (step.until) {
      target.addEventListener(step.until, next, { once: true })
      stopWaiting = () => target.removeEventListener(step.until!, next)
    }
    // The page may still be rendering.
    if (step.at) setTimeout(lookAt, 250, step.at)
    fill(
      panel,
      h('p', { class: 'tour-count' }, t('tourCount', { n: index + 1, all: STEPS.length })),
      h('h2', null, t(step.title)),
      h('p', null, t(step.text)),
      h(
        'div',
        { class: 'row between' },
        last
          ? h('span')
          : h('button', { type: 'button', class: 'link', onclick: config.demoOnly ? finish : leave }, t('tourSkip')),
        last && !config.demoOnly
          ? h('button', { type: 'button', class: 'btn', onclick: leave }, icon('pin'), t('demoLeave'))
          : h(
              'button',
              { type: 'button', class: 'btn', onclick: last ? finish : next },
              t(last ? 'tourDone' : 'tourNext'),
            ),
      ),
    )
  }

  function leave(): void {
    location.href = appBase() + wayBack()
  }

  function lookAt(css: string): void {
    document.querySelector(css)?.scrollIntoView({ block: 'start', behavior: calm() ? 'auto' : 'smooth' })
  }

  document.body.append(panel)
  show(0)
}
