import {
  APP_TAG,
  labelFromSlug,
  loadPlaces,
  placeBySlug,
  randomPlace,
  searchPlaces,
  slugFromTag,
  slugify,
} from '../core/boards'
import { config } from '../core/config'
import { encodeGeohash } from '../core/geo'
import { fmt, t } from '../core/i18n'
import { net } from '../core/net'
import { parsePin } from '../core/pins'
import { forgetBoard, settings } from '../core/store'
import type { Page } from './app'
import { iconButton } from './bits'
import { ctx, go, isModern } from './context'
import { fill, h, icon } from './dom'
import { pinball } from './pinball'
import { tourUrl } from './tour'

export async function surprise(): Promise<void> {
  await loadPlaces()
  const slug = randomPlace()
  if (slug) go(`#/b/${slug}`)
}

export async function homePage(): Promise<Page> {
  void loadPlaces()
  const results = h('ul', { class: 'results', id: 'results', hidden: true })
  const message = h('p', { class: 'hint', role: 'status' })
  const input = h('input', {
    id: 'search',
    type: 'search',
    autocomplete: 'off',
    enterkeyhint: 'go',
    maxlength: '60',
    placeholder: t('searchPlaceholder'),
    'aria-label': t('searchLabel'),
    'aria-controls': 'results',
  })

  const suggest = async () => {
    const query = input.value.trim()
    await loadPlaces()
    if (query !== input.value.trim()) return
    const places = searchPlaces(query)
    const slug = slugify(query)
    const free = slug && !places.some((p) => p.slug === slug)
    fill(
      results,
      places.map((p) =>
        h('li', null, h('a', { href: `#/b/${p.slug}` }, icon('pin'), h('b', null, p.name), h('span', null, p.region))),
      ),
      free
        ? h(
            'li',
            null,
            h(
              'a',
              { href: `#/b/${slug}` },
              icon('misc'),
              h('b', null, t('openFree', { q: query })),
              h('span', null, t('freeHint')),
            ),
          )
        : null,
    )
    results.hidden = !results.childElementCount
  }
  input.addEventListener('input', () => void suggest())
  input.addEventListener('focus', () => {
    results.hidden = !input.value || !results.childElementCount
  })
  input.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') results.hidden = true
  })
  const closeSuggestions = (e: Event) => {
    if (!input.closest('form')?.contains(e.target as Node)) results.hidden = true
  }
  document.addEventListener('pointerdown', closeSuggestions)

  const near = h(
    'button',
    {
      type: 'button',
      class: 'btn quiet',
      onclick: () => {
        message.textContent = t('locating')
        const failed = () => {
          message.textContent = t('locateFailed')
        }
        if (!navigator.geolocation) return failed()
        navigator.geolocation.getCurrentPosition(
          // Rounded here. The exact position is never stored or sent.
          (p) => go(`#/nearby/${encodeGeohash({ lat: p.coords.latitude, lon: p.coords.longitude }, 5)}`),
          failed,
          { timeout: 12000, maximumAge: 600000 },
        )
      },
    },
    icon('pin'),
    t('nearby'),
  )

  const boards = h('section', { class: 'band', hidden: true })
  const paintBoards = () => {
    const fixed = config.boards.map((b) => ({ slug: slugify(b), label: labelFromSlug(slugify(b)) }))
    const mine = fixed.length ? fixed : settings().boards
    boards.hidden = !mine.length
    fill(
      boards,
      h('h2', null, t(fixed.length ? 'boards' : 'yourBoards')),
      h(
        'ul',
        { class: 'tiles' },
        mine.map((b) =>
          h(
            'li',
            null,
            h('a', { class: 'tile', href: `#/b/${b.slug}` }, labelFromSlug(b.slug) || b.label),
            fixed.length
              ? null
              : iconButton(
                  'close',
                  `${t('forget')}: ${b.label}`,
                  () => {
                    forgetBoard(b.slug)
                    paintBoards()
                  },
                  'round tiny',
                ),
          ),
        ),
      ),
    )
  }
  paintBoards()

  const busy = h('section', { class: 'band', hidden: true })
  if (!config.boards.length)
    void Promise.all([net().query([{ kinds: [1], '#t': [APP_TAG], limit: 300 }], 5000), loadPlaces()]).then(
      ([{ events }]) => {
        // Board names are untrusted text, so only list real places. Count people instead
        // of notes, so that one person cannot push a board to the top.
        const count = new Map<string, Set<string>>()
        for (const e of events) {
          const slug = parsePin(e)
            ? e.tags.map((x) => (x[0] === 't' ? slugFromTag(x[1] ?? '') : null)).find((s) => s)
            : null
          if (slug && (ctx.demo || placeBySlug(slug)))
            count.set(slug, (count.get(slug) ?? new Set<string>()).add(e.pubkey))
        }
        const top = [...count]
          .map(([slug, people]) => [slug, people.size] as const)
          .sort((a, b) => b[1] - a[1])
          .slice(0, 10)
        if (!top.length) return
        busy.hidden = false
        fill(
          busy,
          h('h2', null, t('activeBoards')),
          h(
            'ul',
            { class: 'tiles' },
            top.map(([slug, n]) =>
              h(
                'li',
                null,
                h(
                  'a',
                  { class: 'tile', href: `#/b/${slug}` },
                  labelFromSlug(slug),
                  h('span', { class: 'count' }, fmt(n)),
                ),
              ),
            ),
          ),
        )
        paintBoards()
      },
    )

  const table = isModern() ? pinball() : null
  const step = (c: string, title: string, text: string) =>
    h(
      'li',
      { class: `note c-${c}` },
      h('span', { class: 'ball', 'aria-hidden': 'true' }),
      h('h3', null, title),
      h('p', { class: 'text' }, text),
    )

  return {
    title: t('tagline'),
    el: h(
      'main',
      { class: 'home' },
      h(
        'section',
        { class: 'hero' },
        table
          ? [h('h1', { class: 'sr' }, 'Pinwall'), table.el]
          : h('h1', null, h('img', { src: 'logo.svg', alt: 'Pinwall', width: '1220', height: '760', class: 'logo' })),
        h('p', { class: 'lead' }, t('intro')),
        config.boards.length
          ? null
          : h(
              'form',
              {
                class: 'search',
                role: 'search',
                onsubmit: (e: Event) => {
                  e.preventDefault()
                  const first = results.querySelector('a')
                  const slug = slugify(input.value)
                  if (first && !results.hidden) location.hash = first.hash
                  else if (slug) go(`#/b/${slug}`)
                  else input.focus()
                },
              },
              icon('search'),
              input,
              h('button', { class: 'btn', type: 'submit' }, t('open')),
              results,
            ),
        config.boards.length
          ? null
          : h(
              'div',
              { class: 'row center' },
              near,
              h('button', { type: 'button', class: 'btn quiet', onclick: surprise }, t('surprise')),
              ctx.demo ? null : h('a', { class: 'btn quiet', href: tourUrl() }, t('demoOpen')),
            ),
        message,
      ),
      boards,
      busy,
      h(
        'section',
        { class: 'band' },
        h('h2', null, t('howTitle')),
        h(
          'ol',
          { class: 'steps' },
          step('misc', t('how1Title'), t('how1')),
          step('seek', t('how2Title'), t('how2')),
          step('offer', t('how3Title'), t('how3')),
        ),
        h('p', null, h('a', { class: 'btn quiet', href: '#/start' }, t('guideLong'))),
      ),
    ),
    leave() {
      document.removeEventListener('pointerdown', closeSuggestions)
      table?.stop()
    },
  }
}
