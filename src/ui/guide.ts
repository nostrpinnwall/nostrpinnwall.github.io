import { announceRelays } from '../core/dm'
import { money, t } from '../core/i18n'
import { ensureSigner, exportSecret, signer } from '../core/identity'
import { fiatPerBtc, satsToFiat } from '../core/price'
import { displayName, freshProfile, profile } from '../core/profiles'
import { settings, updateSettings } from '../core/store'
import { isFramed } from '../core/wallet'
import type { Page } from './app'
import { backLink, field, qr } from './bits'
import { ctx, fullUrl, go } from './context'
import { copy, fill, h, icon } from './dom'
import { lastWall } from './feeds'
import { addressInput, savePerson, secretKey } from './person'

/**
 * First steps for people who do not know Nostr or Lightning. Every step has its
 * own address, so the back button works.
 */

/** Checked on 29 December 2026: all three provide an address that accepts zaps from 1 sat. */
const WALLETS = [
  { name: 'Wallet of Satoshi', url: 'https://www.walletofsatoshi.com', text: 'walletWos' },
  { name: 'Blitz Wallet', url: 'https://blitzwalletapp.com', text: 'walletBlitz' },
  { name: 'Blink', url: 'https://www.blink.sv', text: 'walletBlink' },
] as const

const WORDS = ['Key', 'Nostr', 'Sats', 'Lightning', 'Wallet', 'Address', 'Zap'] as const

type Part = Node | string | null
const para = (text: string, cls: string | null = null) => h('p', { class: cls }, text)
const link = (href: string, text: string, cls = 'btn') => h('a', { class: cls, href }, text)
const onward = (...parts: Part[]) => h('div', { class: 'row' }, parts)

/** Current value of 1,000 sats, empty if unknown. */
function worth(): HTMLElement {
  const line = h('p', { class: 'hint' })
  void fiatPerBtc().then((rate) => {
    if (rate) line.textContent = t('guideWorth', { money: money(satsToFiat(1000, rate)) })
  })
  return line
}

const page = (title: string, back: string, ...parts: Part[]): Page => ({
  title,
  el: h(
    'main',
    { class: 'page narrow guide' },
    h(
      'div',
      { class: 'no-print' },
      back === '#/start' ? h('a', { class: 'back', href: back }, icon('back'), t('guideTitle')) : backLink(back),
    ),
    parts,
  ),
})

const step = (count: [at: number, of: number] | null, title: string, ...parts: Part[]): HTMLElement =>
  h(
    'section',
    { class: 'card no-print' },
    count && para(t('tourCount', { n: count[0], all: count[1] }), 'tour-count'),
    h('h1', null, title),
    parts,
  )

function overview(): Page {
  const me = signer()
  const list = h('ol', { class: 'todo' })
  const item = (done: boolean, title: string, text: string, href: string, action: string) =>
    h(
      'li',
      { class: done ? 'card done' : 'card' },
      h('h2', null, title, done ? h('span', { class: 'ok' }, ` ✓ ${t('guideDone')}`) : null),
      para(text),
      link(href, action, done ? 'btn quiet small' : 'btn small'),
    )
  const paint = () =>
    fill(
      list,
      item(!!me, t('how1Title'), t('guideNote'), lastWall() === '#/' ? '#/' : lastWall(), t('guideNoteGo')),
      item(
        !!me && (settings().backupDone || !exportSecret()),
        t('guideKeyTitle'),
        t('guideKey'),
        '#/start/key',
        t('guideShow'),
      ),
      item(
        !!me && !!profile(me.pubkey)?.lud16,
        t('guidePurseTitle'),
        t('guidePurse'),
        '#/start/wallet',
        t('guideShow'),
      ),
    )
  paint()
  if (me) void freshProfile(me.pubkey, '', true).then(paint)
  return page(
    t('guideTitle'),
    lastWall(),
    h('h1', null, t('guideTitle')),
    para(t('guideIntro'), 'lead'),
    list,
    h('h2', null, t('wordsTitle')),
    h(
      'div',
      { class: 'words' },
      WORDS.map((w) => h('details', null, h('summary', null, t(`word${w}Title`)), para(t(`word${w}`)))),
    ),
  )
}

function keySteps(at: number): Page {
  const show = (...parts: Part[]) => page(t('keyTitle'), '#/start', ...parts)
  const nsec = exportSecret()
  if (!signer()) return show(step(null, t('keyTitle'), para(t('keyNone')), onward(link(lastWall(), t('guideNoteGo')))))
  if (!nsec) return show(step(null, t('keyTitle'), para(t('guideKeyExt')), onward(link('#/start', t('guideNext')))))
  // Never show the key inside a third-party page.
  if (isFramed || ctx.embed)
    return show(
      step(
        null,
        t('keyTitle'),
        para(t('keyFramed')),
        h('a', { class: 'btn', href: fullUrl('#/start/key'), target: '_blank', rel: 'noopener' }, t('openFull')),
      ),
    )
  if (at === 1)
    return show(
      step(
        [1, 3],
        t('key1Title'),
        para(t('key1')),
        para(t('key1b')),
        ctx.demo ? para(t('keyDemo'), 'hint') : null,
        onward(link('#/start/key/2', t('guideNext'))),
      ),
    )
  if (at === 2) {
    const on = link('#/start/key/3', t('key2done'), 'link')
    const saved = () => {
      on.className = 'btn'
      on.textContent = t('key2go')
    }
    const paper = h('section', { class: 'keycard' })
    const print = () => {
      const me = signer()!.pubkey
      fill(
        paper,
        h('h1', null, t('cardTitle')),
        para(`${displayName(me)}, ${location.host}`),
        qr(nsec, t('keyTitle')),
        h('code', null, nsec),
        para(t('cardText')),
      )
      // On phones print() returns before printing is done.
      addEventListener('afterprint', () => fill(paper), { once: true })
      window.print()
      saved()
    }
    return show(
      step(
        [2, 3],
        t('key2Title'),
        para(t('key2')),
        h(
          'ul',
          { class: 'ways' },
          h(
            'li',
            null,
            h('b', null, t('key2ManagerTitle')),
            para(t('key2Manager')),
            h(
              'button',
              {
                type: 'button',
                class: 'btn quiet',
                onclick: () => {
                  void copy(nsec, t('copied'))
                  saved()
                },
              },
              t('key2copy'),
            ),
          ),
          h(
            'li',
            null,
            h('b', null, t('key2PaperTitle')),
            para(t('key2Paper')),
            h('button', { type: 'button', class: 'btn quiet', onclick: print }, t('key2print')),
          ),
        ),
        secretKey(nsec, false),
        para(t('key2warn'), 'hint'),
        onward(on),
      ),
      paper,
    )
  }
  if (at === 3) {
    const input = h('input', {
      id: 'key-end',
      type: 'text',
      maxlength: '4',
      autocomplete: 'off',
      autocapitalize: 'none',
      spellcheck: 'false',
    })
    const error = h('p', { class: 'error', role: 'alert' })
    const finish = () => {
      updateSettings({ backupDone: true })
      go('#/start/key/4')
    }
    return show(
      step(
        [3, 3],
        t('key3Title'),
        h(
          'form',
          {
            novalidate: true,
            onsubmit: (e: Event) => {
              e.preventDefault()
              if (input.value.trim().toLowerCase() === nsec.slice(-4)) finish()
              else error.textContent = t('key3bad')
            },
          },
          field(t('key3'), input),
          error,
          onward(
            h('button', { type: 'submit', class: 'btn' }, t('key3check')),
            h('button', { type: 'button', class: 'link', onclick: finish }, t('key3skip')),
          ),
        ),
      ),
    )
  }
  return show(
    step(
      null,
      t('key4Title'),
      para(t('key4')),
      onward(link('#/start/wallet', t('guidePurseTitle')), link(lastWall(), t('back'), 'btn quiet')),
    ),
  )
}

function walletSteps(at: number): Page {
  const show = (...parts: Part[]) => page(t('guidePurseTitle'), '#/start', ...parts)
  if (at === 1)
    return show(
      step(
        [1, 4],
        t('purse1Title'),
        para(t('purse1')),
        worth(),
        para(t('purse1b')),
        onward(link('#/start/wallet/2', t('guideNext')), link('#/start/wallet/4', t('purse1have'), 'btn quiet')),
      ),
    )
  if (at === 2)
    return show(
      step(
        [2, 4],
        t('purse2Title'),
        h(
          'ul',
          { class: 'apps' },
          WALLETS.map((w) =>
            h(
              'li',
              null,
              h(
                'a',
                { href: w.url, target: '_blank', rel: 'noopener noreferrer' },
                h('b', null, w.name),
                h('span', null, t(w.text)),
                h('small', null, new URL(w.url).hostname.replace(/^www\./, '')),
              ),
            ),
          ),
        ),
        para(t('purse2words')),
        para(t('purse2warn'), 'hint'),
        onward(link('#/start/wallet/3', t('purse2go'))),
      ),
    )
  if (at === 3)
    return show(
      step(
        [3, 4],
        t('purse3Title'),
        h(
          'ol',
          { class: 'howto' },
          h('li', null, t('purse3a')),
          h('li', null, t('purse3b')),
          h('li', null, t('purse3c')),
        ),
        para(t('purse3hint'), 'hint'),
        onward(link('#/start/wallet/4', t('guideNext'))),
      ),
    )
  if (at === 4) {
    const input = addressInput()
    const me = signer()
    input.value = (me && profile(me.pubkey)?.lud16) || ''
    const error = h('p', { class: 'error', role: 'alert' })
    const button = h('button', { type: 'submit', class: 'btn' }, t('purse4go'))
    const person = async () => {
      const fresh = !signer()
      const s = await ensureSigner()
      if (fresh) void announceRelays(s)
      return s
    }
    return show(
      step(
        [4, 4],
        t('purse4Title'),
        h(
          'form',
          {
            novalidate: true,
            onsubmit: async (e: Event) => {
              e.preventDefault()
              if (!input.value.trim()) {
                error.textContent = t('lnBad')
                return
              }
              button.disabled = true
              const { works, text } = await savePerson(person, input.value)
              button.disabled = false
              if (works) go('#/start/wallet/5')
              else error.textContent = text
            },
          },
          field(t('lnLabel'), input),
          error,
          ctx.demo ? para(t('guideDemo'), 'hint') : null,
          onward(button),
        ),
      ),
    )
  }
  return show(
    step(
      null,
      t('purse5Title'),
      para(t('purse5')),
      h('h2', null, t('purseFirstTitle')),
      para(t('purseFirst')),
      h('h2', null, t('purseThankTitle')),
      para(t('purseThank')),
      onward(link(lastWall(), t('back'))),
    ),
  )
}

export function guidePage(topic = '', step = ''): Page {
  const at = Number(step) || 1
  if (topic === 'key') return keySteps(at)
  if (topic === 'wallet') return walletSteps(at)
  return overview()
}
