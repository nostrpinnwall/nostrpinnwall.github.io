import type { Feed } from '../core/feed'
import { ago, dateTime, fmt, shortDate, t } from '../core/i18n'
import { signer } from '../core/identity'
import type { Pin } from '../core/pins'
import { displayName } from '../core/profiles'
import { avatar, noteCode, richText, verdictText } from './bits'
import { h, icon } from './dom'
import { openZap } from './zap'

export const answers = (n: number): string =>
  n === 0 ? t('answers_0') : n === 1 ? t('answers_1') : t('answers_n', { n })
const tilt = (id: string): string => `${((parseInt(id.slice(0, 2), 16) / 255) * 2.4 - 1.2).toFixed(2)}deg`

export function noteFace(pin: Pin, full: boolean): (HTMLElement | null)[] {
  return [
    h(
      'header',
      { class: 'note-head' },
      h('span', { class: 'cat' }, icon(pin.category), t(`category_${pin.category}`)),
      h(
        'time',
        { datetime: new Date(pin.createdAt * 1000).toISOString(), title: dateTime(pin.createdAt) },
        ago(pin.createdAt),
      ),
    ),
    pin.ride
      ? h(
          'div',
          { class: 'ride' },
          h('strong', null, pin.ride.from),
          h('span', { class: 'arrow' }, '→'),
          h('strong', null, pin.ride.to),
          pin.ride.at ? h('span', { class: 'when' }, dateTime(pin.ride.at)) : null,
        )
      : null,
    pin.text ? h('p', { class: 'text' }, richText(pin.text, full)) : null,
    pin.price || pin.expires
      ? h(
          'p',
          { class: 'facts' },
          pin.price ? h('span', null, icon('bolt'), t('suggested', { n: pin.price })) : null,
          pin.expires && pin.category !== 'ride' ? h('span', null, t('until', { date: shortDate(pin.expires) })) : null,
        )
      : null,
  ]
}

export interface NoteCard {
  el: HTMLElement
  update(): void
}

export function noteCard(pin: Pin, feed: Feed): NoteCard {
  const href = `#/p/${noteCode(pin.id)}`
  const mine = () => signer()?.pubkey === pin.pubkey
  const who = h('span', { class: 'who' })
  const reported = h('p', { class: 'reported', hidden: true })
  const replies = h('a', { class: 'pill', href })
  const zap = h('button', { type: 'button', class: 'pill zap', onclick: () => openZap(pin.event, pin.price) })
  const time = noteFace(pin, false)
  const el = h(
    'article',
    { class: `note c-${pin.category}`, 'data-id': pin.id, style: { '--tilt': tilt(pin.id) } },
    h('span', { class: 'ball', 'aria-hidden': 'true' }),
    ...time,
    reported,
    h('footer', null, who, h('span', { class: 'pills' }, replies, zap)),
  )
  el.addEventListener('click', (e) => {
    if ((e.target as Element).closest('a,button') || getSelection()?.toString()) return
    location.hash = href
  })
  const clock = el.querySelector('time')
  let last = ''
  return {
    el,
    update() {
      const n = feed.thread(pin.id).length
      const sats = feed.sats(pin.id)
      const name = displayName(pin.pubkey)
      const verdict = feed.isModerator() || mine() ? verdictText(feed.verdictOn(pin.id), mine()) : ''
      const state = `${n}|${sats}|${name}|${mine()}|${verdict}`
      if (clock) clock.textContent = ago(pin.createdAt)
      if (state === last) return
      last = state
      who.replaceChildren(
        avatar(pin.pubkey),
        h('span', { class: 'name' }, name),
        mine() ? h('span', { class: 'you' }, `(${t('you')})`) : '',
      )
      reported.hidden = !verdict
      reported.textContent = verdict
      replies.replaceChildren(icon('chat'), answers(n))
      zap.replaceChildren(icon('bolt'), sats ? fmt(sats) : t('zap'))
      zap.classList.toggle('lit', sats > 0)
      zap.setAttribute('aria-label', sats ? `${t('zap')}: ${fmt(sats)} ${t('sats')}` : t('zap'))
      zap.disabled = mine()
    },
  }
}
