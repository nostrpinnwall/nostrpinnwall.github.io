import { announceRelays } from '../../core/dm'
import { t } from '../../core/i18n'
import {
  ensureSigner,
  exportSecret,
  extension,
  forgetIdentity,
  isFreshKey,
  signer,
  useExtension,
  useSecret,
} from '../../core/identity'
import { hexToNpub, parseSecretKey } from '../../core/keys'
import { now } from '../../core/pins'
import { forgetPerson, settings, updateSettings } from '../../core/store'
import { field } from '../bits'
import { ctx } from '../context'
import { ask, copy, fill, h, icon } from '../dom'
import { secretKey } from '../person'
import { type Card, framed, guideLink, outside, say } from './card'

export function keyCard(repaint: () => void): Card {
  const el = h('section', { class: 'card' })
  function paint(): void {
    const s = signer()
    fill(el, h('h2', null, t('keyTitle')))
    if (s) {
      const npub = hexToNpub(s.pubkey)
      const nsec = exportSecret()
      if (nsec) {
        const safe = settings().backupDone
        el.append(
          h('h3', null, t('keySave')),
          safe ? h('p', { class: 'ok' }, `✓ ${t('keySaved')}`) : '',
          h('p', null, t('keySaveText')),
          framed ? '' : guideLink('#/start/key', t(safe ? 'keyAgain' : 'backupNow'), safe ? 'btn quiet' : 'btn'),
          secretKey(nsec, !framed),
        )
      }
      el.append(
        h('p', null, t('keyPublic')),
        h(
          'div',
          { class: 'code-line' },
          h('code', null, npub),
          h(
            'button',
            { type: 'button', class: 'btn small quiet', onclick: () => void copy(npub, t('copied')) },
            t('copy'),
          ),
        ),
      )
      el.append(
        h(
          'button',
          {
            type: 'button',
            class: 'link danger',
            onclick: async () => {
              if (!(await ask(t(s.kind === 'local' ? 'keyRemoveAsk' : 'signOutAsk'), t('keyRemove'), t('cancel'))))
                return
              forgetIdentity()
              forgetPerson()
              repaint()
            },
          },
          t('keyRemove'),
        ),
      )
      return
    }

    const changed = () => {
      updateSettings({ backupDone: !isFreshKey(), lastSeen: now() })
      repaint()
    }
    el.append(
      h('p', null, t('keyNone')),
      h(
        'button',
        {
          type: 'button',
          class: 'btn',
          onclick: async () => {
            void announceRelays(await ensureSigner())
            changed()
          },
        },
        icon('lock'),
        t('keyNew'),
      ),
    )
    // Never ask for a real key in the demo.
    if (ctx.demo) return void el.append(h('p', { class: 'hint' }, t('keyDemo')))
    el.append(h('h3', null, t('keyHave')))
    const error = h('p', { class: 'error', role: 'alert' })
    el.append(
      h(
        'div',
        { class: 'row' },
        h(
          'button',
          {
            type: 'button',
            class: 'btn quiet',
            onclick: async () => {
              if (!extension()) return say(error, t('keyExtMissing'))
              try {
                await useExtension()
                changed()
              } catch {
                error.textContent = t('signFailed')
              }
            },
          },
          t('keyExt'),
        ),
      ),
      h('p', { class: 'hint' }, t('keyExtWarn')),
    )
    if (framed) {
      el.append(error, h('p', { class: 'hint' }, t('keyFramed')), outside())
      return
    }
    const nsec = h('input', {
      id: 'nsec',
      type: 'password',
      autocomplete: 'off',
      spellcheck: 'false',
      placeholder: 'nsec1…',
    })
    el.append(
      h(
        'form',
        {
          class: 'inline',
          novalidate: true,
          onsubmit: (e: Event) => {
            e.preventDefault()
            const secret = parseSecretKey(nsec.value)
            nsec.value = ''
            if (!secret) return say(error, t('keyBad'))
            try {
              useSecret(secret, 'imported')
            } catch {
              return say(error, t('keyBad'))
            }
            changed()
          },
        },
        field(t('keyPaste'), nsec),
        h('button', { class: 'btn quiet', type: 'submit' }, t('keyUse')),
      ),
      error,
    )
  }
  return { el, paint }
}
