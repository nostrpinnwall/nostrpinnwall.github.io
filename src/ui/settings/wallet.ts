import { t } from '../../core/i18n'
import { settings, updateSettings } from '../../core/store'
import { nwcCall, parseNwc, WalletError } from '../../core/wallet'
import { field } from '../bits'
import { ctx } from '../context'
import { fill, h, icon } from '../dom'
import { type Card, framed, outside, say } from './card'

export function walletCard(): Card {
  const el = h('section', { class: 'card' })
  function paint(): void {
    fill(el, h('h2', null, t('walletTitle')))
    if (ctx.demo) return void el.append(h('p', { class: 'hint' }, t('walletDemo')))
    if (framed) {
      el.append(h('p', { class: 'hint' }, t('walletFramed')), outside())
      return
    }
    if (parseNwc(settings().nwc)) {
      el.append(
        h('p', { class: 'ok' }, icon('bolt'), t('walletOn')),
        h(
          'button',
          {
            type: 'button',
            class: 'btn quiet',
            onclick: () => {
              updateSettings({ nwc: '' })
              paint()
            },
          },
          t('walletOff'),
        ),
      )
      return
    }
    const uri = h('input', {
      id: 'nwc',
      type: 'password',
      autocomplete: 'off',
      spellcheck: 'false',
      placeholder: t('walletPlaceholder'),
    })
    const error = h('p', { class: 'error', role: 'alert' })
    const button = h('button', { class: 'btn', type: 'submit' }, t('connect'))
    el.append(
      h('p', null, t('walletText')),
      h(
        'form',
        {
          class: 'inline',
          novalidate: true,
          onsubmit: async (e: Event) => {
            e.preventDefault()
            const link = parseNwc(uri.value)
            if (!link) return say(error, t('walletBad'))
            button.disabled = true
            updateSettings({ nwc: uri.value.trim() })
            // Wallets without get_info reply with an error, which also proves the connection.
            const failure = await nwcCall(link, 'get_info', {}, 10000).then(
              () => '',
              (x: unknown) => (x instanceof WalletError ? x.code : 'offline'),
            )
            if (failure === 'unknown' || failure === 'offline') {
              updateSettings({ nwc: '' })
              button.disabled = false
              error.textContent = t('walletDead')
            } else if (el.isConnected) paint()
          },
        },
        field('Nostr Wallet Connect', uri),
        button,
      ),
      error,
    )
  }
  return { el, paint }
}
