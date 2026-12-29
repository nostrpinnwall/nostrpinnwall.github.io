import { labelFromSlug, loadPlaces } from '../core/boards'
import { t } from '../core/i18n'
import type { Page } from './app'
import { qr } from './bits'
import { fullUrl, isModern, wordmarkOf } from './context'
import { h, icon } from './dom'

/** A4 poster with tear-off strips. */
export async function posterPage(slug: string): Promise<Page> {
  await loadPlaces()
  const label = labelFromSlug(slug)
  const url = fullUrl(`#/b/${slug}`)
  const short = url.replace(/^https?:\/\//, '')
  return {
    title: t('posterCta'),
    el: h(
      'main',
      { class: 'page poster-page' },
      h(
        'div',
        { class: 'row between no-print' },
        h('a', { class: 'back', href: `#/b/${slug}` }, icon('back'), label),
        h('button', { type: 'button', class: 'btn', onclick: () => print() }, icon('print'), t('print')),
      ),
      h(
        'div',
        { class: 'poster' },
        h('img', {
          src: isModern() ? wordmarkOf() : 'logo.svg',
          alt: 'Pinwall',
          width: '1220',
          height: '760',
        }),
        h('h1', null, t('posterTitle', { board: label })),
        h('p', null, t('posterSub')),
        qr(url, url),
        h('p', { class: 'scan' }, t('posterScan')),
        h(
          'ul',
          { class: 'strips' },
          Array.from({ length: 9 }, () =>
            h('li', null, h('span', null, h('b', null, `Pinwall ${label}`), h('br'), short)),
          ),
        ),
      ),
    ),
  }
}
