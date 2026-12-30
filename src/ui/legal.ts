import { config } from '../core/config'
import { t } from '../core/i18n'
import { photoHost } from '../core/photos'
import type { Page } from './app'
import { backLink } from './bits'
import { h } from './dom'
import { lastWall } from './feeds'

const isMail = (text: string): boolean => /^[^\s@<>"]+@[^\s@<>"]+\.[a-z]{2,}$/i.test(text)

export function contactLine(): Node | string {
  const { operator, contact } = config
  if (!operator && !contact) return t('contactMissing')
  const reach = isMail(contact) ? h('a', { href: `mailto:${contact}` }, contact) : contact
  return h('span', null, operator, operator && contact ? h('br') : null, reach)
}

/** Terms for user content, required by Article 14 of the Digital Services Act. */
function rules(): HTMLElement {
  const paragraphs = [
    t('rulesForbidden'),
    config.autoHidePercent ? t('rulesReports', { percent: config.autoHidePercent }) : null,
    config.moderators.length ? t('rulesModerators') : null,
    config.hideContacts ? t('rulesContacts') : null,
    config.photoServer ? t('rulesPhotos', { host: photoHost() }) : null,
    config.maxAgeDays ? t('rulesAge', { days: config.maxAgeDays }) : null,
    config.contact ? t('rulesComplaints', { contact: config.contact }) : null,
  ]
  return h(
    'section',
    { class: 'card rules' },
    h('h2', null, t('rulesTitle')),
    paragraphs.map((x) => x && h('p', null, x)),
  )
}

export function legalPage(): Page {
  const part = (title: string, ...body: (string | Node | null)[]) =>
    h('section', { class: 'card' }, h('h2', null, title), h('p', null, body))
  const demo = [
    part(t('demoOnlyTitle'), t('demoOnly')),
    part(t('demoSilentTitle'), t('demoSilent')),
    part(t('demoRealTitle'), t('demoReal')),
    part(t('legalLiabilityTitle'), t('legalLiability')),
    part(
      t('legalDataTitle'),
      t('demoData'),
      location.hostname.endsWith('.github.io') ? ` ${t('demoDataGithub')}` : null,
    ),
  ]
  const board = [
    part(t('legalHobbyTitle'), t('legalHobby')),
    part(t('legalNotesTitle'), t('legalNotes')),
    part(t('legalDealsTitle'), t('legalDeals')),
    rules(),
    part(t('legalDonationsTitle'), t('legalDonations')),
    part(t('legalLiabilityTitle'), t('legalLiability')),
    part(t('legalDataTitle'), t('legalData')),
  ]
  return {
    title: t('legalTitle'),
    el: h(
      'main',
      { class: 'page narrow' },
      backLink(lastWall()),
      h('h1', null, t('legalTitle')),
      config.demoOnly ? demo : board,
      part(t('licenceTitle'), t('licence'), ' ', h('a', { href: 'THIRD-PARTY-LICENCES.txt' }, t('licenceLink'))),
      part(
        t('contactTitle'),
        contactLine(),
        config.operator && !config.demoOnly ? h('span', { class: 'hint block' }, t('contactDsa')) : null,
      ),
    ),
  }
}
