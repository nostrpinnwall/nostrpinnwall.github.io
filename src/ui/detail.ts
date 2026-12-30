import type { Event } from 'nostr-tools'
import { config } from '../core/config'
import { announceRelays } from '../core/dm'
import { mayWrite } from '../core/feed'
import { ago, dateTime, fmt, t } from '../core/i18n'
import { ensureSigner, signer } from '../core/identity'
import { hexToNpub } from '../core/keys'
import { net } from '../core/net'
import { removePhotosOf } from '../core/photos'
import {
  buildApproval,
  buildRemoval,
  buildReply,
  buildReport,
  MAX_TEXT,
  mine,
  type Pin,
  plainText,
  type ReportReason,
} from '../core/pins'
import { displayName, onProfile } from '../core/profiles'
import { hide, mute, onSettings, unhide } from '../core/store'
import { ownSplit } from '../core/zaps'
import type { Page } from './app'
import { avatar, noteCode, richText, verdictText } from './bits'
import { ctx, fullUrl, go } from './context'
import { ask, copy, dialog, fill, h, icon, toast } from './dom'
import { explain } from './errors'
import { noteWall } from './feeds'
import { answers, noteFace } from './note'
import { openZap } from './zap'

export function detailPage(id: string): Page {
  const wall = noteWall(id)
  const feed = wall.feed
  let back = wall.back === '#/' && ctx.board ? `#/b/${ctx.board}` : wall.back
  const isMod = () => [...ctx.moderators, ...config.moderators].includes(signer()?.pubkey ?? '')
  const paper = h('div')
  const thread = h('ol', { class: 'thread' })
  const heading = h('h2')
  const title = h('h1', { class: 'sr' }, t('loading'))
  const missing = h('p', { class: 'status', role: 'status' })

  const text = h('textarea', {
    id: 'reply',
    rows: '2',
    maxlength: MAX_TEXT,
    placeholder: t('replyPlaceholder'),
    'aria-label': t('reply'),
  })
  const send = h('button', { class: 'btn', type: 'submit' }, t('send'))
  const error = h('p', { class: 'error', role: 'alert' })
  const form = h(
    'form',
    {
      class: 'reply',
      novalidate: true,
      onsubmit: (e: globalThis.Event) => {
        e.preventDefault()
        void answer()
      },
    },
    text,
    send,
    error,
  )
  const talk = h(
    'section',
    { class: 'talk' },
    heading,
    thread,
    mayWrite(signer()?.pubkey) ? form : h('p', { class: 'hint' }, t('membersOnly')),
  )

  async function answer(): Promise<void> {
    const pin = feed.pins.get(id)
    const words = text.value.trim()
    if (!pin || send.disabled) return
    if (!words) return text.focus()
    error.textContent = ''
    send.disabled = true
    try {
      const s = await ensureSigner()
      const e = await s.sign(
        await mine(
          buildReply(pin.event, pin.event, words, ownSplit(s.pubkey), net().relays()[0] ?? ''),
          s.pubkey,
          config.minPow,
        ),
      )
      const result = await net().publish(e)
      if (!result.ok) throw new Error('publish-failed')
      text.value = ''
      void announceRelays(s)
      feed.addAround(e)
    } catch (x) {
      error.textContent = explain(x, t('publishFailed'))
    } finally {
      send.disabled = false
    }
  }

  function report(e: Pick<Event, 'id' | 'pubkey'>): void {
    const d = dialog(t('reportAsk'), t('close'))
    const reasons: ReportReason[] = ['spam', 'profanity', 'illegal', 'nudity', 'other']
    d.body.append(
      h(
        'div',
        { class: 'stack' },
        reasons.map((r) =>
          h(
            'button',
            {
              type: 'button',
              class: 'btn quiet',
              onclick: () => {
                d.close()
                if (!isMod()) hide(e.id)
                toast(t('reported'))
                void sendReport(e, r).catch(() => undefined)
                if (e.id === id && !isMod()) go(back)
              },
            },
            t(`reason_${r}`),
          ),
        ),
      ),
      h('p', { class: 'hint' }, t(isMod() ? 'reportMod' : 'reportNote')),
      config.contact && !isMod()
        ? h('p', { class: 'hint' }, `${t('reportMail')} `, h('a', { href: complaintLink(e) }, t('reportMailLink')))
        : '',
    )
  }

  const isMine = (e: Pick<Event, 'pubkey'>) => signer()?.pubkey === e.pubkey
  const verdictFor = (e: Event) => (isMod() || isMine(e) ? verdictText(feed.verdictOn(e.id), isMine(e)) : '')

  function verdictLine(e: Event): HTMLElement | null {
    const text = verdictFor(e)
    if (!text) return null
    return h(
      'p',
      { class: 'reported' },
      text,
      isMod()
        ? h('button', { type: 'button', class: 'btn quiet small', onclick: () => void approve(e) }, t('approve'))
        : null,
    )
  }

  async function approve(e: Event): Promise<void> {
    try {
      const label = await (await ensureSigner()).sign(buildApproval(e))
      if (!(await net().publish(label)).ok) throw new Error('publish-failed')
      unhide(e.id)
      feed.addAround(label)
      toast(t('approved'))
    } catch {
      toast(t('publishFailed'), 'bad')
    }
  }

  async function sendReport(e: Pick<Event, 'id' | 'pubkey'>, reason: ReportReason): Promise<void> {
    const s = await ensureSigner()
    const signed = await s.sign(await mine(buildReport(e, reason), s.pubkey, isMod() ? 0 : config.minPow))
    await net().publish(signed)
    feed.addAround(signed)
  }

  /** Prefilled notice as described in Article 16 of the Digital Services Act. */
  const complaintLink = (e: Pick<Event, 'id'>): string => {
    const body = t('mailBody', { link: `${fullUrl('')}#/p/${noteCode(id)}`, id: e.id })
    return `mailto:${config.contact}?${new URLSearchParams({ subject: t('mailSubject'), body }).toString().replace(/\+/g, '%20')}`
  }

  async function takeDown(e: Event): Promise<void> {
    if (!(await ask(t('takeDownAsk'), t('takeDown'), t('cancel')))) return
    try {
      const s = await ensureSigner()
      const gone = await s.sign(buildRemoval(e.id))
      if (!(await net().publish(gone)).ok) throw new Error('publish-failed')
      feed.addAround(gone)
      removePhotosOf(s, e)
      hide(e.id)
      if (e.id === id) go(back)
    } catch {
      toast(t('publishFailed'), 'bad')
    }
  }

  const actions = (e: Event, price: number | null): HTMLElement => {
    const mine = signer()?.pubkey === e.pubkey
    const main = e.id === id
    return h(
      'div',
      { class: main ? 'actions' : 'actions minor' },
      mine
        ? h(
            'button',
            { type: 'button', class: 'btn quiet small', onclick: () => void takeDown(e) },
            icon('trash'),
            t('takeDown'),
          )
        : [
            h(
              'button',
              { type: 'button', class: main ? 'btn' : 'btn small', onclick: () => openZap(e, price) },
              icon('bolt'),
              t('zap'),
            ),
            h(
              'a',
              { class: main ? 'btn quiet' : 'btn quiet small', href: `#/inbox/${hexToNpub(e.pubkey)}` },
              icon('lock'),
              t('private'),
            ),
            h('button', { type: 'button', class: 'link', onclick: () => report(e) }, t('report')),
            h(
              'button',
              {
                type: 'button',
                class: 'link',
                onclick: () => {
                  mute(e.pubkey)
                  toast(t('muted'))
                  if (main) go(back)
                },
              },
              t('mute'),
            ),
          ],
      main
        ? h(
            'button',
            { type: 'button', class: 'link', onclick: () => void copy(fullUrl(location.hash), t('copied')) },
            t('share'),
          )
        : null,
    )
  }

  const zapLine = (noteId: string) => {
    const main = feed.words(noteId).slice(0, 5)
    const total = feed.sats(noteId)
    const waiting = feed.uncheckedOn(noteId)
    return total || waiting
      ? h(
          'div',
          { class: 'zaps' },
          total ? h('span', { class: 'dmd small' }, icon('bolt'), `${fmt(total)} ${t('sats')}`) : null,
          h(
            'ul',
            null,
            main.map((z) =>
              h(
                'li',
                null,
                h('b', null, displayName(z.from)),
                ` ${t('quoted', { text: z.comment })} `,
                z.from === signer()?.pubkey
                  ? null
                  : h(
                      'button',
                      { type: 'button', class: 'link', onclick: () => report({ id: z.id, pubkey: z.from }) },
                      t('report'),
                    ),
              ),
            ),
          ),
          waiting
            ? h(
                'p',
                { class: 'hint' },
                `${t('zapsWaiting', { n: waiting })} `,
                h('button', { type: 'button', class: 'link', onclick: () => feed.checkNow(noteId) }, t('zapsCheck')),
              )
            : null,
        )
      : null
  }

  const person = (e: Event) =>
    h(
      'span',
      { class: 'who' },
      avatar(e.pubkey),
      h('span', { class: 'name' }, displayName(e.pubkey)),
      e.pubkey === signer()?.pubkey ? h('span', { class: 'you' }, `(${t('you')})`) : null,
    )

  const returns = h('a', { class: 'back', href: back })
  const showBack = (to: string) => {
    back = to
    returns.href = to
    fill(returns, icon('back'), t(to === '#/' ? 'home' : 'back'))
  }
  showBack(back)

  let last = ''
  function paint(): void {
    const pin: Pin | undefined = feed.visible().find((p) => p.id === id)
    // Opened from a link, so go back to the board of the note.
    if (pin?.board && back === '#/') showBack(`#/b/${pin.board}`)
    talk.hidden = !pin
    missing.hidden = !!pin
    if (!pin) {
      last = ''
      paper.replaceChildren()
      missing.textContent = t(feed.ready ? 'notFound' : 'loading')
      return
    }
    const headline = `${t(`category_${pin.category}`)}: ${(pin.ride ? `${pin.ride.from} → ${pin.ride.to}` : pin.text).replace(/\s+/g, ' ').slice(0, 60)}`
    title.textContent = headline
    document.title = `${headline} · Pinwall`
    const list = feed.thread(id)
    const state = JSON.stringify([
      list.map((r) => [r.id, feed.sats(r.id), feed.uncheckedOn(r.id), displayName(r.pubkey)]),
      feed.sats(id),
      feed.uncheckedOn(id),
      verdictFor(pin.event),
      list.map(verdictFor),
      displayName(pin.pubkey),
      signer()?.pubkey,
      [id, ...list.map((r) => r.id)].map((x) => feed.words(x).map((z) => [z.id, displayName(z.from)])),
    ])
    if (state === last) return
    last = state
    fill(
      paper,
      h(
        'article',
        { class: `note big c-${pin.category}` },
        h('span', { class: 'ball', 'aria-hidden': 'true' }),
        ...noteFace(pin, true),
        h('footer', null, person(pin.event)),
      ),
      verdictLine(pin.event),
      zapLine(id),
      actions(pin.event, pin.price),
      pin.category === 'offer' || pin.category === 'ride' ? h('p', { class: 'hint tip' }, t('meetFirst')) : null,
    )
    heading.textContent = answers(list.length)
    fill(
      thread,
      list.map((r) =>
        h(
          'li',
          { class: r.pubkey === pin.pubkey ? 'answer author' : 'answer' },
          h('div', { class: 'meta' }, person(r), h('time', { title: dateTime(r.created_at) }, ago(r.created_at))),
          h('p', { class: 'text' }, richText(plainText(r.content), true)),
          verdictLine(r),
          zapLine(r.id),
          actions(r, null),
        ),
      ),
    )
  }

  const jackpot = (z: { sats: number }) =>
    document.dispatchEvent(new CustomEvent('pinwall:jackpot', { detail: z.sats }))
  feed.onchange.add(paint)
  feed.onzap.add(jackpot)
  const offs = [onProfile(paint), onSettings(paint)]
  paint()
  return {
    title: title.textContent ?? '',
    el: h('main', { class: 'page detail' }, title, returns, missing, h('div', { class: 'spread' }, paper, talk)),
    leave() {
      feed.onchange.delete(paint)
      feed.onzap.delete(jackpot)
      offs.forEach((f) => f())
    },
  }
}
