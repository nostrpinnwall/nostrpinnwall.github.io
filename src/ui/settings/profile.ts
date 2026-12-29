import { t } from '../../core/i18n'
import { signer } from '../../core/identity'
import { displayName, freshProfile, profile } from '../../core/profiles'
import { field } from '../bits'
import { fill, h, toast } from '../dom'
import { addressInput, savePerson } from '../person'
import { type Card, guideLink } from './card'

export function profileCard(): Card {
  const el = h('section', { class: 'card' })
  function paint(): void {
    const s = signer()
    el.hidden = !s
    if (!s) return
    const name = h('input', {
      id: 'name',
      type: 'text',
      maxlength: '40',
      autocomplete: 'nickname',
      placeholder: displayName(s.pubkey),
    })
    const ln = addressInput()
    const note = h('p', { class: 'hint', role: 'status' }, t('lnHelp'))
    const button = h('button', { class: 'btn', type: 'submit' }, t('save'))
    const show = () => {
      const p = profile(s.pubkey)
      if (document.activeElement !== name) name.value ||= p?.name ?? ''
      if (document.activeElement !== ln) ln.value ||= p?.lud16 ?? ''
    }
    show()
    void freshProfile(s.pubkey).then(() => el.isConnected && show())
    fill(
      el,
      h('h2', null, t('profileTitle')),
      h(
        'form',
        {
          novalidate: true,
          onsubmit: async (e: Event) => {
            e.preventDefault()
            button.disabled = true
            const { saved, text } = await savePerson(() => s, ln.value, name.value)
            button.disabled = false
            if (saved) toast(t('saved'))
            note.textContent = text || t('lnHelp')
          },
        },
        field(t('name'), name),
        field(t('lnLabel'), ln),
        note,
        h('div', { class: 'row' }, button, guideLink('#/start/wallet', t('purseNow'))),
      ),
    )
  }
  return { el, paint }
}
