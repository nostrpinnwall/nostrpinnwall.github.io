import { isLightningAddress } from '../core/config'
import { t } from '../core/i18n'
import type { Signer } from '../core/identity'
import { payInfo } from '../core/lnurl'
import { type ProfilePatch, saveProfile } from '../core/profiles'
import { ask, copy, fill, h } from './dom'
import { explain } from './errors'

const isUnreachable = (e: unknown): boolean => e instanceof Error && e.message === 'profile-unreachable'

export const addressInput = (): HTMLInputElement =>
  h('input', {
    id: 'lud16',
    type: 'text',
    inputmode: 'email',
    autocomplete: 'off',
    autocapitalize: 'none',
    spellcheck: 'false',
    placeholder: t('lnPlaceholder'),
  })

/**
 * Saves a profile. If an imported key has none on our relays, asks first, because
 * a new one would replace it in other apps. Returns false if the user declines.
 */
export async function writeProfile(s: Signer, patch: ProfilePatch, fresh = false): Promise<boolean> {
  try {
    await saveProfile(s, patch, fresh ? 'fresh' : '')
  } catch (e) {
    if (!(e instanceof Error) || e.message !== 'profile-missing') throw e
    if (!(await ask(t('profileMissing'), t('profileAnew'), t('cancel')))) return false
    await saveProfile(s, patch, 'anew')
  }
  return true
}

/** Saves name and Lightning address and checks whether the address works. */
export async function savePerson(
  signer: () => Signer | Promise<Signer>,
  address: string,
  name = '',
): Promise<{ saved: boolean; works: boolean; text: string }> {
  const lud16 = address
    .trim()
    .toLowerCase()
    .replace(/^lightning:/, '')
  const nick = name.replace(/\s+/g, ' ').trim()
  if (lud16 && !isLightningAddress(lud16)) return { saved: false, works: false, text: t('lnBad') }
  try {
    if (!(await writeProfile(await signer(), { ...(nick ? { name: nick } : {}), lud16 })))
      return { saved: false, works: false, text: '' }
  } catch (e) {
    return { saved: false, works: false, text: explain(e, t(isUnreachable(e) ? 'profileUnreachable' : 'saveFailed')) }
  }
  if (!lud16) return { saved: true, works: false, text: '' }
  const info = await payInfo(lud16)
  return { saved: true, works: !!info, text: !info ? t('lnDead') : info.nostrPubkey ? `✓ ${t('lnOk')}` : t('lnNoZap') }
}

/**
 * Shows the secret key on request. No copy button in iframes, because the page
 * around it could ask the user to paste.
 */
export function secretKey(nsec: string, copyable: boolean): HTMLElement {
  const line = h('div', { class: 'code-line', hidden: true })
  const warning = h('p', { class: 'hint', hidden: true }, t('keySecret'))
  const toggle = h(
    'button',
    {
      type: 'button',
      class: 'link',
      onclick: () => {
        line.hidden = !line.hidden
        warning.hidden = line.hidden
        toggle.textContent = t(line.hidden ? 'keyShow' : 'keyHide')
        fill(
          line,
          line.hidden ? null : h('code', null, nsec),
          line.hidden || !copyable
            ? null
            : h(
                'button',
                { type: 'button', class: 'btn small quiet', onclick: () => void copy(nsec, t('copied')) },
                t('copy'),
              ),
        )
      },
    },
    t('keyShow'),
  )
  return h('div', { class: 'secret' }, toggle, line, warning)
}
