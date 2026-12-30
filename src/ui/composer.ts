import type { Event } from 'nostr-tools'
import { config } from '../core/config'
import { announceRelays } from '../core/dm'
import { mayWrite } from '../core/feed'
import { getLang, t } from '../core/i18n'
import { ensureSigner, isFreshKey, SignError, signer } from '../core/identity'
import { aliasFor } from '../core/keys'
import { net } from '../core/net'
import { rememberPhoto } from '../core/photos'
import { buildPin, CATEGORIES, type Category, expiryOf, MAX_TEXT, mine, now } from '../core/pins'
import { freshProfile, profile } from '../core/profiles'
import { guardSecret, holdsContact } from '../core/text'
import { ownSplit } from '../core/zaps'
import { field } from './bits'
import { ctx } from './context'
import { fill, h, icon, toast } from './dom'
import { explain } from './errors'
import { writeProfile } from './person'
import { canUpload, photoPicker } from './photo'

export interface ComposerTarget {
  board: string | null
  geohash: string | null
}

class PhotoError extends Error {}

const DAY = 86400
let uid = 0

/** The form at the start of a board. The first note creates the key. */
export function composer(target: ComposerTarget, done: (e: Event) => void): HTMLElement {
  if (!mayWrite(signer()?.pubkey)) {
    return h(
      'section',
      { class: 'note blank c-misc' },
      h('span', { class: 'ball', 'aria-hidden': 'true' }),
      h('p', { class: 'text' }, t('membersOnly')),
      h('a', { class: 'btn quiet small', href: '#/settings' }, t('settings')),
    )
  }
  const id = `new${++uid}`
  let category: Category = 'misc'
  let busy = false

  const text = h('textarea', {
    id: `${id}-text`,
    maxlength: MAX_TEXT,
    rows: '3',
    'aria-label': t('writeHere'),
    placeholder: t('writeHere'),
  })
  const name = h('input', {
    id: `${id}-name`,
    type: 'text',
    maxlength: '40',
    autocomplete: 'nickname',
    placeholder: t(ctx.names ? 'name' : 'nameOptional'),
    'aria-label': t(ctx.names ? 'name' : 'nameOptional'),
  })
  const from = h('input', { id: `${id}-from`, type: 'text', maxlength: '80' })
  const to = h('input', { id: `${id}-to`, type: 'text', maxlength: '80' })
  const at = h('input', { id: `${id}-at`, type: 'datetime-local' })
  const ttl = h(
    'select',
    { id: `${id}-ttl` },
    ([30, 7, 1, 0] as const)
      .filter((d) => !config.maxAgeDays || (d > 0 && d <= config.maxAgeDays))
      .map((d) => h('option', { value: String(d) }, t(`ttl_${d}`))),
  )
  const price = h('input', {
    id: `${id}-price`,
    type: 'number',
    inputmode: 'numeric',
    min: '1',
    max: '100000000',
    step: '1',
  })
  const error = h('p', { class: 'error', role: 'alert' })
  const send = h('button', { class: 'btn', type: 'submit' }, icon('pin'), t('pinIt'))
  const ride = h(
    'div',
    { class: 'ride-fields', hidden: true },
    field(t('from'), from),
    field(t('to'), to),
    field(t('when'), at),
  )
  const extra = h(
    'div',
    { class: 'extra', hidden: true },
    field(t('keep'), ttl),
    field(t('thanks'), price, t('thanksHint')),
  )
  const more = h(
    'button',
    {
      type: 'button',
      class: 'link',
      'aria-expanded': 'false',
      onclick: () => {
        extra.hidden = !extra.hidden
        more.textContent = t(extra.hidden ? 'more' : 'less')
        more.setAttribute('aria-expanded', String(!extra.hidden))
      },
    },
    t('more'),
  )

  const photo = canUpload() ? photoPicker((message) => fail(message)) : null

  const chips = h(
    'div',
    { class: 'chips', role: 'group', 'aria-label': t('filterLabel') },
    CATEGORIES.map((c) =>
      h(
        'button',
        {
          type: 'button',
          class: `chip c-${c}`,
          'data-c': c,
          'aria-pressed': String(c === category),
          onclick: () => choose(c),
        },
        icon(c),
        t(`category_${c}`),
      ),
    ),
  )

  function choose(c: Category): void {
    category = c
    chips.querySelectorAll('button').forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.c === c)))
    form.className = `note blank c-${c}`
    ride.hidden = c !== 'ride'
    text.placeholder = c === 'misc' ? t('writeHere') : t(`prompt_${c}`)
  }

  const form = h(
    'form',
    {
      class: 'note blank c-misc',
      novalidate: true,
      'aria-label': t('pinIt'),
      onsubmit: (e: globalThis.Event) => {
        e.preventDefault()
        void submit()
      },
    },
    h('span', { class: 'ball', 'aria-hidden': 'true' }),
    chips,
    ride,
    text,
    photo?.preview,
    extra,
    h('div', { class: 'sign' }, name, photo?.button, more, send),
    error,
    h('p', { class: 'hint' }, t('publicHint')),
  )

  function showName(): void {
    const me = signer()
    const known = me ? profile(me.pubkey)?.name : ''
    if (known && !name.value) name.value = known
    // Names from other Nostr apps can only be changed in the settings.
    name.readOnly = !!known && !isFreshKey()
    if (me && !known)
      name.placeholder = isFreshKey()
        ? `${t('name')}: ${aliasFor(me.pubkey, getLang())}`
        : aliasFor(me.pubkey, getLang())
  }
  showName()
  // Collapsed until it is used. Dictation enters text without a focus event.
  form.classList.add('idle')
  for (const name of ['focusin', 'input'] as const) {
    form.addEventListener(name, () => {
      if (!form.classList.contains('idle')) return
      form.classList.remove('idle')
      showName()
    })
  }

  const fail = (message: string, focus?: HTMLElement) => {
    error.textContent = message
    focus?.focus()
  }

  async function submit(): Promise<void> {
    if (busy) return
    error.textContent = ''
    const words = text.value.trim()
    const nick = name.value.replace(/\s+/g, ' ').trim()
    const isRide = category === 'ride'
    if (isRide && (!from.value.trim() || !to.value.trim())) return fail(t('rideMissing'), from.value.trim() ? to : from)
    if (!words && !isRide) return fail(t('textMissing'), text)
    try {
      guardSecret(words, nick, from.value, to.value)
    } catch {
      return fail(t('secretInText'), text)
    }
    if (config.hideContacts && [words, nick, from.value, to.value].some(holdsContact))
      return fail(t('contactInText'), text)
    if (ctx.names && !nick) return fail(t('nameNeeded'), name)

    busy = true
    send.disabled = true
    fill(send, t('pinning'))
    try {
      const first = !signer()
      const s = await ensureSigner()
      const leaves = at.value ? Math.floor(new Date(at.value).getTime() / 1000) : 0
      const days = Number(ttl.value)
      const sats = Math.floor(Number(price.value))
      const picture = await photo?.upload(s).catch((e: unknown) => {
        throw e instanceof SignError ? e : new PhotoError('photo upload failed', { cause: e })
      })
      const event = await s.sign(
        await mine(
          buildPin({
            text: words,
            category,
            board: target.board,
            geohash: target.geohash,
            price: sats > 0 ? sats : null,
            ride: isRide ? { from: from.value.trim(), to: to.value.trim(), at: leaves > 0 ? leaves : null } : null,
            // Rides expire six hours after departure.
            ttl: isRide && leaves > now() ? leaves - now() + 6 * 3600 : days ? days * DAY : null,
            photo: picture,
            split: ownSplit(s.pubkey),
          }),
          s.pubkey,
          config.minPow,
        ),
      )
      const known = isFreshKey() ? profile(s.pubkey) : nick ? await freshProfile(s.pubkey) : undefined
      if (nick && nick !== known?.name && (isFreshKey() || !known?.name)) {
        await writeProfile(s, { name: nick }, first).catch(() => undefined)
      }
      const result = await net().publish(event)
      if (!result.ok) return fail(t('publishFailed'))
      if (picture && expiryOf(event)) rememberPhoto(picture, s.pubkey, expiryOf(event))
      void announceRelays(s)
      for (const el of [text, from, to, at, price]) el.value = ''
      photo?.clear()
      toast(t('pinned'))
      form.classList.add('idle')
      if (document.activeElement instanceof HTMLElement) document.activeElement.blur()
      done(event)
      document.dispatchEvent(new CustomEvent('pinwall:pinned'))
    } catch (e) {
      console.warn('Pinwall:', e)
      fail(explain(e, t(e instanceof PhotoError ? 'photoFailed' : 'publishFailed')))
    } finally {
      busy = false
      send.disabled = false
      fill(send, icon('pin'), t('pinIt'))
    }
  }
  return form
}
