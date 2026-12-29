import { t } from '../../core/i18n'
import type { Page } from '../app'
import { backLink } from '../bits'
import { h } from '../dom'
import { lastWall } from '../feeds'
import type { Card } from './card'
import { displayCard } from './display'
import { donationCard } from './donation'
import { keyCard } from './key'
import { profileCard } from './profile'
import { walletCard } from './wallet'

export function settingsPage(): Page {
  const repaint = () => cards.forEach((card) => card.paint())
  const cards: Card[] = [keyCard(repaint), profileCard(), donationCard(), walletCard(), displayCard()]
  repaint()
  return {
    title: t('settings'),
    el: h(
      'main',
      { class: 'page narrow' },
      backLink(lastWall()),
      h('h1', null, t('settings')),
      cards.map((card) => card.el),
    ),
    leave: () => cards.forEach((card) => card.leave?.()),
  }
}
