import type { Event } from 'nostr-tools'
import { labelFromSlug, loadPlaces, placeGeohash } from '../core/boards'
import type { Feed } from '../core/feed'
import { t } from '../core/i18n'
import { exportSecret, isFreshKey, signer } from '../core/identity'
import { net } from '../core/net'
import { CATEGORIES, type Category } from '../core/pins'
import { onProfile, profile } from '../core/profiles'
import { isKept, onSettings, rememberBoard, settings, updateSettings } from '../core/store'
import type { Page } from './app'
import { iconButton } from './bits'
import { composer } from './composer'
import { ctx, fullUrl, go } from './context'
import { copy, fill, h, icon } from './dom'
import { boardWall, nearWall } from './feeds'
import { desk, writeBall } from './motion'
import { type NoteCard, noteCard } from './note'
import { explain } from './tour'

let filter: Category | 'all' = 'all'
let sort: 'new' | 'sats' = 'new'
let radius = 10

export async function boardPage(slug: string): Promise<Page> {
  // Do not wait for the list of places on a slow connection. The name is updated below.
  const places = loadPlaces()
  let late = true
  await Promise.race([
    places.then(() => {
      late = false
    }),
    new Promise((r) => setTimeout(r, 1200)),
  ])
  const label = labelFromSlug(slug)
  if (!ctx.embed) rememberBoard({ slug, label })
  const tools = [
    iconButton('share', t('share'), () => void share(label, fullUrl(`#/b/${slug}`))),
    ctx.embed ? null : iconButton('print', t('posterCta'), () => go(`#/poster/${slug}`)),
    ctx.embed ? null : iconButton('code', t('embedCta'), () => go(`#/embed/${slug}`)),
    iconButton('info', t('info'), explain),
  ]
  const target = { board: slug, geohash: placeGeohash(slug) }
  const page = wall(label, null, tools, () => boardWall(slug), target)
  if (late) {
    void places.then(() => {
      target.geohash = placeGeohash(slug)
      const name = labelFromSlug(slug)
      const head = page.el.querySelector('h1')
      if (name === label || !head) return
      head.textContent = name
      if (!ctx.embed) rememberBoard({ slug, label: name })
      if (page.el.isConnected) document.title = `${name} · Pinwall`
      page.title = name
    })
  }
  return page
}

export function nearPage(geohash: string): Page {
  const sub = h('label', { class: 'radius' })
  const select = h(
    'select',
    { id: 'radius', 'aria-label': 'km' },
    [5, 10, 20].map((km) => h('option', { value: String(km), selected: km === radius }, `${km} km`)),
  )
  sub.append(
    ...t('nearbySub', { km: '\u0000' })
      .split('\u0000 km')
      .flatMap((part, i) => (i ? [select, part] : [part])),
  )
  const page = wall(t('nearbyTitle'), sub, [], () => nearWall(geohash, radius), { board: null, geohash })
  select.addEventListener('change', () => {
    radius = Number(select.value)
    page.rewire()
  })
  return page
}

async function share(title: string, url: string): Promise<void> {
  if (navigator.share) {
    try {
      await navigator.share({ title: `Pinwall ${title}`, url })
      return
    } catch (e) {
      if (e instanceof DOMException && e.name === 'AbortError') return
    }
  }
  await copy(url, t('copied'))
}

function wall(
  label: string,
  sub: HTMLElement | null,
  tools: (HTMLElement | null)[],
  connect: () => Feed,
  target: { board: string | null; geohash: string | null },
): Page & { rewire(): void } {
  let feed = connect()
  const cards = new Map<string, NoteCard>()
  const grid = h('div', { class: ctx.layout === 'list' ? 'wall list' : 'wall' })
  const status = h('div', { class: 'status', role: 'status' })
  const nudge = h('div', { class: 'nudge', hidden: true })

  const blank = composer(target, (e: Event) => {
    feed.addPin(e)
    filter = 'all'
    fresh.add(e.id)
    offerBackup()
    paint()
  })
  grid.append(blank)
  const fresh = new Set<string>()

  const filters = h(
    'div',
    { class: 'chips scroll', role: 'group', 'aria-label': t('filterLabel') },
    (['all', ...CATEGORIES] as const).map((c) =>
      h(
        'button',
        {
          type: 'button',
          class: `chip c-${c}`,
          'data-c': c,
          onclick: () => {
            filter = c
            paint()
          },
        },
        icon(c),
        t(`category_${c}`),
      ),
    ),
  )
  const order = h(
    'select',
    {
      id: 'sort',
      'aria-label': t('sortLabel'),
      onchange: () => {
        sort = order.value as typeof sort
        paint()
      },
    },
    h('option', { value: 'new', selected: sort === 'new' }, t('sortNew')),
    h('option', { value: 'sats', selected: sort === 'sats' }, t('sortSats')),
  )

  const later = () => updateSettings({ nudgeAfter: Date.now() + 3 * 86400000 })
  const purse = h(
    'div',
    { class: 'nudge', hidden: true },
    h('span', null, t('purseNudge')),
    h('a', { class: 'btn small', href: '#/start/wallet' }, t('purseNow')),
    h('button', { type: 'button', class: 'link', onclick: later }, t('later')),
  )

  function offerPurse(): void {
    const me = signer()?.pubkey
    const mine = !!me && isFreshKey() && feed.visible().some((p) => p.pubkey === me)
    purse.hidden = !mine || !nudge.hidden || !!profile(me)?.lud16 || settings().nudgeAfter > Date.now()
  }

  function offerBackup(): void {
    // Without storage the key is lost when the tab closes, so this hint cannot be dismissed.
    if (!isKept() && exportSecret()) {
      nudge.hidden = false
      fill(nudge, h('span', null, t('notKept')), h('a', { class: 'btn small', href: '#/start/key' }, t('backupNow')))
      return
    }
    nudge.hidden = settings().backupDone || settings().nudgeAfter > Date.now() || !isFreshKey() || !exportSecret()
    if (nudge.hidden || nudge.childElementCount) return
    nudge.append(
      h('span', null, t('backupNudge')),
      h('a', { class: 'btn small', href: '#/start/key' }, t('backupNow')),
      h(
        'button',
        {
          type: 'button',
          class: 'link',
          onclick: () => {
            nudge.hidden = true
            later()
          },
        },
        t('later'),
      ),
    )
  }

  function paint(): void {
    const all = feed.visible()
    const shown = all.filter((p) => filter === 'all' || p.category === filter)
    if (sort === 'sats') shown.sort((a, b) => feed.sats(b.id) - feed.sats(a.id) || b.createdAt - a.createdAt)
    filters.querySelectorAll('button').forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.c === filter)))

    const keep = new Set(shown.map((p) => p.id))
    for (const [id, card] of cards) {
      if (keep.has(id)) continue
      card.el.remove()
      cards.delete(id)
    }
    let previous: Element = blank
    for (const pin of shown) {
      let card = cards.get(pin.id)
      if (!card) {
        card = noteCard(pin, feed)
        if (fresh.has(pin.id)) card.el.classList.add('drop')
        cards.set(pin.id, card)
      }
      card.update()
      if (previous.nextElementSibling !== card.el) previous.after(card.el)
      previous = card.el
    }
    const offline = net().status().connected === 0
    fill(
      status,
      shown.length
        ? offline && feed.ready
          ? t('offline')
          : null
        : !feed.ready
          ? t('loading')
          : offline
            ? t('offline')
            : all.length
              ? t('emptyFilter')
              : [h('strong', null, t('emptyTitle')), h('span', null, t('emptyText'))],
    )
    status.hidden = !status.childNodes.length
    offerPurse()
  }

  const offProfile = onProfile(() => {
    cards.forEach((c) => c.update())
    offerPurse()
  })
  const offSettings = onSettings(paint)
  const onzap = (z: { sats: number }) => document.dispatchEvent(new CustomEvent('pinwall:jackpot', { detail: z.sats }))
  const attach = () => {
    feed.onchange.add(paint)
    feed.onzap.add(onzap)
  }
  const detach = () => {
    feed.onchange.delete(paint)
    feed.onzap.delete(onzap)
  }
  attach()
  const ball = writeBall(blank)
  const clock = setInterval(paint, 30000)
  paint()
  offerBackup()

  return {
    title: label,
    el: h(
      'main',
      { class: 'page board' },
      h(
        'div',
        { class: 'board-top' },
        h('div', { class: 'headline' }, h('h1', null, label), sub, h('div', { class: 'tools' }, order, tools)),
        h('div', { class: 'row between' }, filters, desk(grid)),
      ),
      nudge,
      purse,
      grid,
      status,
      ball?.el,
    ),
    rewire() {
      detach()
      feed = connect()
      cards.forEach((c) => c.el.remove())
      cards.clear()
      attach()
      paint()
    },
    leave() {
      clearInterval(clock)
      ball?.stop()
      detach()
      offProfile()
      offSettings()
    },
  }
}
