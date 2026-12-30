import { config } from '../core/config'
import { t } from '../core/i18n'
import { net } from '../core/net'
import { photoHost } from '../core/photos'
import type { Page } from './app'
import { backLink } from './bits'
import { h } from './dom'
import { lastWall } from './feeds'
import { contactLine } from './legal'

const hostOf = (url: string): string => new URL(url).hostname

/** Privacy policy of a real board. Copies can link to their own with privacyUrl. */
export function privacyPage(): Page {
  const part = (title: string, ...body: (string | Node | null)[]) =>
    h('section', { class: 'card' }, h('h2', null, title), h('p', null, body))
  const onGitHub = location.hostname.endsWith('.github.io')
  const receivers = [
    onGitHub ? t('privacyGithub') : t('privacyHost', { host: location.hostname }),
    t('privacyRelays', { hosts: net().relays().map(hostOf).join(', ') }),
    config.priceUrl ? t('privacyPrice', { host: hostOf(config.priceUrl) }) : null,
    t('privacyWallets'),
    t('privacyImages'),
    config.photoServer ? t('privacyPhotos', { host: photoHost() }) : null,
  ].filter((x) => x !== null)
  return {
    title: t('privacy'),
    el: h(
      'main',
      { class: 'page narrow' },
      backLink(lastWall()),
      h('h1', null, t('privacy')),
      part(t('privacyWhoTitle'), contactLine()),
      part(t('privacyStoredTitle'), t('privacyStored')),
      h(
        'section',
        { class: 'card' },
        h('h2', null, t('privacyIpTitle')),
        h('p', null, t('privacyIp')),
        h(
          'ul',
          { class: 'plain-list' },
          receivers.map((x) => h('li', null, x)),
        ),
        h('p', null, t('privacyAbroad')),
      ),
      part(t('privacyPublicTitle'), t('privacyPublic')),
      part(t('privacyBasisTitle'), t('privacyBasis')),
      part(t('privacyHowLongTitle'), t('privacyHowLong')),
      part(t('privacyRightsTitle'), t('privacyRights')),
    ),
  }
}
