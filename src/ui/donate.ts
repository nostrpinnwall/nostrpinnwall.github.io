import { config } from '../core/config'
import { t } from '../core/i18n'
import { encodeLnurl, payUrl } from '../core/lnurl'
import type { Page } from './app'
import { backLink, qr } from './bits'
import { copy, h, icon, onPhone } from './dom'
import { lastWall } from './feeds'
import { donationCard } from './settings/donation'

/** Donations by QR code, and the optional share of every zap. */
export function donatePage(): Page {
  const code = encodeLnurl(payUrl(config.supportAddress) ?? '')
  const link = `lightning:${code}`
  const share = donationCard(t('donateShare'))
  share.paint()
  const picture = h(
    'a',
    { class: 'qr-link', href: link, 'aria-label': t('openWallet') },
    qr(code.toUpperCase(), t('donateScan')),
  )
  const buttons = h(
    'div',
    { class: 'row center' },
    h('a', { class: 'btn', href: link }, icon('bolt'), t('openWallet')),
    h('button', { type: 'button', class: 'btn quiet', onclick: () => void copy(code, t('copied')) }, t('donateCopy')),
  )
  return {
    title: t('supportTitle'),
    el: h(
      'main',
      { class: 'page narrow' },
      backLink(lastWall()),
      h('h1', null, t('supportTitle')),
      h(
        'section',
        { class: 'card donate' },
        h('h2', null, t('donateOnce')),
        h('p', null, t(onPhone() ? 'donateTouch' : 'donateScan')),
        onPhone() ? [buttons, picture] : [picture, buttons],
        h('p', { class: 'hint' }, t('legalDonations')),
      ),
      config.supportPubkey ? share.el : null,
    ),
  }
}
