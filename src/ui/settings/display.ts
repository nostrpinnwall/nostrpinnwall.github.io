import { isRelayUrl } from '../../core/config'
import { currency, forceLang, getLang, t } from '../../core/i18n'
import { activeRelays } from '../../core/net'
import { displayName } from '../../core/profiles'
import { LOOKS, settings, updateSettings } from '../../core/store'
import { field } from '../bits'
import { ctx, isModern, wear } from '../context'
import { fill, h } from '../dom'
import { type Card, say } from './card'

const check = (id: string, label: string, on: boolean, change: (v: boolean) => void) => {
  const box = h('input', { type: 'checkbox', id, checked: on, onchange: () => change(box.checked) })
  return h('label', { class: 'check' }, box, h('span', null, label))
}

export function displayCard(): Card {
  const el = h('section', { class: 'card' })
  // The switch in the header changes the theme as well.
  const follow = () => {
    const look = el.querySelector<HTMLSelectElement>('#look')
    if (look) look.value = ctx.theme
  }
  document.addEventListener('pinwall:look', follow)

  function paint(): void {
    const lang = h(
      'select',
      {
        id: 'lang',
        onchange: () => {
          forceLang(null)
          updateSettings({ lang: lang.value === 'en' ? 'en' : 'de' })
          location.reload()
        },
      },
      (['de', 'en'] as const).map((l) =>
        h('option', { value: l, selected: l === getLang() }, l === 'de' ? 'Deutsch' : 'English'),
      ),
    )
    const look = h(
      'select',
      { id: 'look', onchange: () => wear(look.value === 'mono' ? 'mono' : 'bright') },
      LOOKS.map((x) => h('option', { value: x, selected: x === ctx.theme }, t(`theme_${x}`))),
    )
    const relays = h('textarea', { id: 'relays', rows: '4', spellcheck: 'false', autocapitalize: 'none' })
    relays.value = activeRelays().join('\n')
    const error = h('p', { class: 'error', role: 'alert' })
    const muted = settings().muted
    fill(
      el,
      h('h2', null, t('displayTitle')),
      field(t('language'), lang),
      isModern() ? field(t('lookLabel'), look) : null,
      ctx.demo
        ? null
        : check('fiat', t('fiat', { currency: currency() }), settings().showFiat, (on) =>
            updateSettings({ showFiat: on }),
          ),
      ctx.demo
        ? null
        : h(
            'form',
            {
              novalidate: true,
              onsubmit: (e: Event) => {
                e.preventDefault()
                const list = relays.value.split(/\s+/).filter(Boolean)
                if (!list.length || !list.every(isRelayUrl)) return say(error, t('relaysBad'))
                updateSettings({ relays: list.slice(0, 10) })
                location.reload()
              },
            },
            field(t('relays'), relays, t('relaysHelp')),
            error,
            h(
              'div',
              { class: 'row' },
              h('button', { class: 'btn quiet', type: 'submit' }, t('save')),
              h(
                'button',
                {
                  class: 'link',
                  type: 'button',
                  onclick: () => {
                    updateSettings({ relays: null })
                    location.reload()
                  },
                },
                t('relaysReset'),
              ),
            ),
          ),
      h('h3', null, t('mutedTitle')),
      muted.length
        ? h(
            'ul',
            { class: 'names' },
            muted.map((m) =>
              h(
                'li',
                null,
                displayName(m),
                h(
                  'button',
                  {
                    type: 'button',
                    class: 'link',
                    onclick: () => {
                      updateSettings({ muted: settings().muted.filter((x) => x !== m) })
                      paint()
                    },
                  },
                  t('unmute'),
                ),
              ),
            ),
          )
        : h('p', { class: 'hint' }, t('mutedNone')),
      h('p', { class: 'hint' }, t('placeData')),
    )
  }
  return { el, paint, leave: () => document.removeEventListener('pinwall:look', follow) }
}
