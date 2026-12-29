import { fmt, t } from '../core/i18n'
import { onSettings, settings } from '../core/store'
import { connectedWallet } from '../core/wallet'
import { h, icon } from './dom'

/**
 * Balance of the connected wallet. Hidden without a wallet or if it does not
 * report one.
 */
export function balance(): HTMLElement {
  const digits = h('span')
  const el = h(
    'a',
    { class: 'dmd balance', href: '#/settings', title: t('balance'), hidden: true },
    icon('wallet'),
    digits,
  )
  let turn = 0
  let asked = 0
  const refresh = async () => {
    const mine = ++turn
    asked = Date.now()
    const sats = (await connectedWallet()?.balance()) ?? null
    if (mine !== turn) return
    el.hidden = sats === null
    if (sats === null) return
    digits.textContent = fmt(sats)
    el.setAttribute('aria-label', `${t('balance')}: ${fmt(sats)} ${t('sats')}`)
  }
  let link = settings().nwc
  onSettings(() => {
    if (settings().nwc === link) return
    link = settings().nwc
    void refresh()
  })
  document.addEventListener('pinwall:zapped', () => void refresh())
  document.addEventListener('pinwall:thanked', () => void refresh())
  document.addEventListener('visibilitychange', () => {
    if (!document.hidden && Date.now() - asked > 30000) void refresh()
  })
  void refresh()
  return el
}
