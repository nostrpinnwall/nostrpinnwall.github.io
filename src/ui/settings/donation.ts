import { config } from '../../core/config'
import { t } from '../../core/i18n'
import { updateSettings } from '../../core/store'
import { donatesReceived, supportPercent } from '../../core/zaps'
import { ctx } from '../context'
import { fill, h } from '../dom'
import type { Card } from './card'

export function donationCard(title = t('supportTitle')): Card {
  const el = h('section', { class: 'card' })
  function paint(): void {
    fill(el, h('h2', null, title))
    if (!config.supportPubkey) {
      el.append(
        config.supportAddress
          ? h('a', { class: 'btn quiet', href: '#/donate' }, t('donateOnce'))
          : h('p', { class: 'hint' }, t('supportMissing')),
      )
    } else {
      const percent = supportPercent()
      const choices = [0, ...new Set([...config.supportChoices, percent].filter((n) => n > 0))].sort((a, b) => a - b)
      el.append(
        h('p', null, t('supportText', { zaps: t(donatesReceived() ? 'zapsBoth' : 'zapsGiven') })),
        h(
          'div',
          { class: 'chips', role: 'group', 'aria-label': t('supportTitle') },
          choices.map((n) =>
            h(
              'button',
              {
                type: 'button',
                class: 'chip',
                'aria-pressed': String(n === percent),
                onclick: () => {
                  updateSettings({ supportPercent: n })
                  paint()
                },
              },
              n ? t('supportPart', { n }) : t('supportNone'),
            ),
          ),
        ),
      )
    }
    if (ctx.demo) el.append(h('p', { class: 'hint' }, t('supportDemo')))
    el.append(h('p', null, h('a', { href: '#/legal' }, t('legalTitle'))))
  }
  return { el, paint }
}
