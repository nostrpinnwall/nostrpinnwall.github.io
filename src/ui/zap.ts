import type { Event } from 'nostr-tools'
import { generateSecretKey } from 'nostr-tools'
import { config } from '../core/config'
import { currency, fmt, money, t } from '../core/i18n'
import { LocalSigner, signer } from '../core/identity'
import { hexToNpub } from '../core/keys'
import { net } from '../core/net'
import { zapTargets } from '../core/pins'
import { fiatPerBtc, fiatToSats, satsToFiat } from '../core/price'
import { displayName, freshAddress } from '../core/profiles'
import { settings, updateSettings } from '../core/store'
import { connectedWallet, WalletError } from '../core/wallet'
import { type Bill, donatesReceived, payableTargets, planShares, prepareZap, ZapError } from '../core/zaps'
import { field, qr } from './bits'
import { ctx } from './context'
import { ask, copy, dialog, fill, h, icon, onPhone } from './dom'
import { explain } from './errors'
import { rain } from './motion'

const PRESETS = [100, 500, 1000, 5000, 21000]
/** Above this amount a connected wallet pays only after a second confirmation. */
const ASK_ABOVE = 21000

export function openZap(note: Event, suggested: number | null): void {
  const name = displayName(note.pubkey)
  let cleanup: (() => void) | null = null
  let alive = true
  let busy = false
  const d = dialog(t('zapTitle', { name }), t('close'), () => {
    alive = false
    cleanup?.()
  })
  d.el.classList.add('zap')
  const targets = payableTargets(zapTargets(note), note.pubkey)
  const wallet = connectedWallet()
  const touch = onPhone()

  const amount = h('input', {
    type: 'number',
    inputmode: 'numeric',
    min: '1',
    step: '1',
    id: 'zap-amount',
    value: String(suggested ?? 500),
    required: true,
  })
  const unit = h('select', { id: 'zap-unit', 'aria-label': t('amount') }, h('option', { value: 'sat' }, t('sats')))
  const comment = h('input', { type: 'text', id: 'zap-comment', maxlength: '140', autocomplete: 'off' })
  const worth = h('span', { class: 'hint' })
  const split = h('div', { class: 'split' })
  const error = h('p', { class: 'error', role: 'alert' })
  const pay = h('button', { class: 'btn big', type: 'submit' })
  let rate: number | null = null

  const sats = (): number => {
    const n = Number(amount.value)
    if (!Number.isFinite(n) || n <= 0) return 0
    return unit.value === 'fiat' && rate ? fiatToSats(n, rate) : Math.floor(n)
  }
  const who = (pubkey: string) =>
    pubkey === note.pubkey ? name : pubkey === config.supportPubkey ? t('splitSupport') : displayName(pubkey)

  const refresh = () => {
    const total = sats()
    error.textContent = ''
    worth.textContent =
      rate && total
        ? unit.value === 'fiat'
          ? `= ${fmt(total)} ${t('sats')}`
          : t('about', { money: money(satsToFiat(total, rate)) })
        : ''
    fill(
      pay,
      icon('bolt'),
      h(
        'span',
        null,
        wallet ? t(`payWith_${wallet.name}`, { n: total }) : t(touch ? 'payTouch' : 'payQr', { n: total }),
      ),
    )
    const shares = total >= 1 ? planShares(total, targets, note.pubkey) : []
    fill(
      split,
      shares.some((s) => s.pubkey !== note.pubkey)
        ? [
            h('h3', null, t('splitTitle')),
            h(
              'ul',
              null,
              shares.map((s) =>
                h('li', null, h('span', null, who(s.pubkey)), h('b', null, `${fmt(s.sats)} ${t('sats')}`)),
              ),
            ),
            shares.some((s) => s.pubkey === config.supportPubkey) ? h('p', { class: 'hint' }, t('splitOff')) : null,
          ]
        : null,
    )
    presets
      .querySelectorAll('button')
      .forEach((b) => b.setAttribute('aria-pressed', String(unit.value === 'sat' && Number(b.dataset.n) === total)))
  }
  const values = [...new Set([...(suggested ? [suggested] : []), ...PRESETS])].sort((a, b) => a - b).slice(0, 6)
  const presets = h(
    'div',
    { class: 'chips' },
    values.map((n) =>
      h(
        'button',
        {
          type: 'button',
          class: 'chip',
          'data-n': n,
          onclick: () => {
            unit.value = 'sat'
            amount.value = String(n)
            refresh()
          },
        },
        fmt(n),
      ),
    ),
  )

  const form = h(
    'form',
    {
      novalidate: true,
      onsubmit: (e: globalThis.Event) => {
        e.preventDefault()
        void start()
      },
    },
    presets,
    h('div', { class: 'amount' }, field(t('amount'), amount), unit),
    worth,
    field(t('comment'), comment),
    split,
    error,
    pay,
  )
  const noWallet = () => h('a', { class: 'link', href: '#/start/wallet', onclick: () => d.close() }, t('zapNoWallet'))
  fill(
    d.body,
    wallet ? null : h('p', { class: 'hint' }, `${t('zapIntro', { name })} `, ctx.demo ? null : noWallet()),
    form,
  )
  // Check for an address before the user picks an amount.
  void freshAddress(planShares(100, targets, note.pubkey)[0]!.pubkey).then((lud16) => {
    if (!alive || lud16 || busy || !net().status().connected) return
    fill(
      d.body,
      h('p', null, t('err_noaddress', { name })),
      h(
        'a',
        { class: 'btn', href: `#/inbox/${hexToNpub(note.pubkey)}`, onclick: () => d.close() },
        icon('lock'),
        t('private'),
      ),
    )
  })
  amount.addEventListener('input', refresh)
  unit.addEventListener('change', () => {
    if (rate) {
      const n = Number(amount.value) || 0
      amount.value = unit.value === 'fiat' ? satsToFiat(n, rate).toFixed(2) : String(fiatToSats(n, rate))
      amount.step = unit.value === 'fiat' ? '0.01' : '1'
    }
    refresh()
  })
  refresh()
  void fiatPerBtc().then((r) => {
    if (!r || !alive) return
    rate = r
    unit.append(h('option', { value: 'fiat' }, currency()))
    refresh()
  })

  function whyNot(e: unknown): string {
    if (e instanceof ZapError) {
      const key = `err_${e.problem.replace('-', '')}` as
        | 'err_noaddress'
        | 'err_unreachable'
        | 'err_toosmall'
        | 'err_toolarge'
        | 'err_badinvoice'
      return t(key, { name, n: e.limitSats })
    }
    if (e instanceof WalletError) {
      if (e.code === 'unknown') return t('zapUnknown')
      if (e.code === 'INSUFFICIENT_BALANCE') return t(ctx.demo ? 'zapEmptyDemo' : 'zapEmpty')
      if (e.code === 'QUOTA_EXCEEDED') return t('zapLimit')
      return t('zapFailed', { code: e.code })
    }
    return explain(e, t('zapFailed', { code: e instanceof Error ? e.message.slice(0, 80) : '?' }))
  }

  async function start(): Promise<void> {
    if (busy) return
    busy = true
    try {
      await payOnce()
    } finally {
      busy = false
    }
  }

  async function payOnce(): Promise<void> {
    const total = sats()
    if (total < 1) {
      error.textContent = t('amountMissing')
      amount.focus()
      return
    }
    if (wallet && total > ASK_ABOVE) {
      const about = rate ? ` (${t('about', { money: money(satsToFiat(total, rate)) })})` : ''
      if (!(await ask(t('zapSure', { n: total }) + about, t('zapSureYes'), t('cancel'))) || !alive) return
    }
    pay.disabled = true
    fill(pay, t('preparing'))
    try {
      // Without a key the zap is sent anonymously.
      const s = signer() ?? new LocalSigner(generateSecretKey())
      const bills = await prepareZap(s, total, targets, note.pubkey, note, comment.value.trim())
      if (!alive) return
      if (wallet) {
        fill(pay, t('paying'))
        const [main, ...rest] = bills as [Bill, ...Bill[]]
        try {
          await wallet.pay(main.invoice)
        } catch (e) {
          // No answer. The payment may still arrive, so do not offer to pay again.
          if (!alive || ctx.demo || (e instanceof WalletError && e.code === 'unknown')) throw e
          showCode(bills, 0, 0, whyNot(e))
          return
        }
        // The recipient has been paid. A failed side share is not worth an error.
        let paid = main.share.sats
        for (const b of rest)
          await wallet.pay(b.invoice).then(
            () => {
              paid += b.share.sats
            },
            () => undefined,
          )
        if (alive) finished(paid)
      } else {
        showCode(bills, 0, 0)
      }
    } catch (e) {
      if (!alive) return
      pay.disabled = false
      refresh()
      error.textContent = whyNot(e)
    }
  }

  /** `refused`: reason why the connected wallet did not pay. */
  function showCode(bills: Bill[], index: number, paid: number, refused = ''): void {
    cleanup?.()
    const bill = bills[index]
    if (!bill) {
      finished(paid)
      return
    }
    const next = (settled: boolean) => {
      cleanup?.()
      cleanup = null
      if (alive) showCode(bills, index + 1, paid + (settled ? bill.share.sats : 0))
    }
    if (bill.requestId) {
      cleanup = net().subscribe(
        [{ kinds: [9735], '#p': [bill.share.pubkey], since: Math.floor(Date.now() / 1000) - 60 }],
        {
          onevent: (e) => {
            if (e.tags.some((x) => x[0] === 'bolt11' && x[1]?.toLowerCase() === bill.invoice.toLowerCase())) next(true)
          },
        },
      )
    }
    const code = [
      h(
        'a',
        { href: `lightning:${bill.invoice}`, class: 'qr-link', 'aria-label': t('openWallet') },
        qr(bill.invoice.toUpperCase(), t('scan')),
      ),
      h('p', { class: 'dmd small' }, `${fmt(bill.share.sats)} ${t('sats')}`),
    ]
    const buttons = h(
      'div',
      { class: 'row' },
      h('a', { class: 'btn', href: `lightning:${bill.invoice}` }, icon('bolt'), t('openWallet')),
      h(
        'button',
        { class: 'btn quiet', type: 'button', onclick: () => void copy(bill.invoice, t('copied')) },
        t('copyInvoice'),
      ),
    )
    fill(
      d.body,
      refused ? h('p', { class: 'error', role: 'alert' }, `${refused} ${t('payOther')}`) : null,
      h(
        'p',
        null,
        index === 0 ? t(touch ? 'scanTouch' : 'scan') : t('step2', { n: bill.share.sats, who: who(bill.share.pubkey) }),
      ),
      touch ? [buttons, code] : [code, buttons],
      index === 0 ? h('p', { class: 'hint' }, noWallet()) : null,
      h('p', { class: 'hint' }, bill.counted ? t('waiting') : t('uncounted')),
      h(
        'div',
        { class: 'row end' },
        index > 0 ? h('button', { class: 'btn quiet', type: 'button', onclick: () => next(false) }, t('skip')) : null,
        h('button', { class: 'btn quiet', type: 'button', onclick: () => next(true) }, t('iPaid')),
      ),
    )
  }

  /** Asks about donations once, after the first zap. */
  function wish(): HTMLElement | null {
    if (
      !config.supportPubkey ||
      [note.pubkey, signer()?.pubkey].includes(config.supportPubkey) ||
      settings().supportAsked ||
      settings().supportPercent !== null
    )
      return null
    updateSettings({ supportAsked: true })
    const box = h('section', { class: 'wish', 'aria-label': t('supportTitle') })
    const answer = (percent: number) => {
      updateSettings({ supportPercent: percent })
      fill(box, h('p', null, t(percent ? 'wishYes' : 'wishNo')))
    }
    fill(
      box,
      h('p', null, t('wish', { zaps: t(donatesReceived() ? 'zapsBoth' : 'zapsGiven') })),
      h(
        'div',
        { class: 'row' },
        [...config.supportChoices, 0].map((n) =>
          h(
            'button',
            { type: 'button', class: 'btn quiet small', onclick: () => answer(n) },
            n ? t('supportPart', { n }) : t('supportNo'),
          ),
        ),
      ),
    )
    return box
  }

  function finished(total: number): void {
    document.dispatchEvent(new CustomEvent('pinwall:zapped'))
    cleanup?.()
    cleanup = null
    fill(
      d.body,
      h(
        'div',
        { class: 'jackpot' },
        h('p', { class: 'dmd' }, `${t('jackpot')}!`),
        h('p', null, t('zapDone', { n: total })),
      ),
      wish(),
      h('button', { class: 'btn big', type: 'button', onclick: () => d.close() }, t('close')),
    )
    rain()
  }
}
