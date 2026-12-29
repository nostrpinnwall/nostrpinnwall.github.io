import { labelFromSlug, loadPlaces } from '../core/boards'
import { config, THEMES } from '../core/config'
import { t } from '../core/i18n'
import { hexToNpub, npubToHex } from '../core/keys'
import type { Page } from './app'
import { field } from './bits'
import { accentOf, appBase, ctx } from './context'
import { copy, fill, h, icon } from './dom'

const attr = (s: string) => s.replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;')

export async function embedPage(slug: string): Promise<Page> {
  await loadPlaces()
  const label = labelFromSlug(slug)
  const layout = h(
    'select',
    { id: 'e-layout' },
    h('option', { value: 'board' }, t('layout_board')),
    h('option', { value: 'list' }, t('layout_list')),
  )
  const theme = h(
    'select',
    { id: 'e-theme' },
    THEMES.map((x) => h('option', { value: x }, t(`theme_${x}`))),
  )
  const accent = h('input', {
    id: 'e-accent',
    type: 'text',
    placeholder: '#0f4c64',
    autocomplete: 'off',
    spellcheck: 'false',
    maxlength: '7',
  })
  const accentField = field(t('embedAccent'), accent, t('embedAccentHelp'))
  const height = h('input', { id: 'e-height', type: 'number', min: '300', max: '2000', step: '10', value: '640' })
  const names = h('input', { id: 'e-names', type: 'checkbox' })
  const mods = h('input', {
    id: 'e-mods',
    type: 'text',
    placeholder: 'npub1…',
    autocomplete: 'off',
    spellcheck: 'false',
  })
  const error = h('p', { class: 'error', role: 'alert' })
  const script = h('pre', { tabindex: '0' })
  const iframe = h('pre', { tabindex: '0' })
  const badge = h('pre', { tabindex: '0' })
  const stage = h('div', { class: 'stage' })
  let shown = ''

  function paint(): void {
    const list = mods.value
      .split(',')
      .map((m) => m.trim())
      .filter(Boolean)
    const bad = list.some((k) => !npubToHex(k))
    const plain = theme.value.startsWith('plain')
    accentField.hidden = !plain
    const colour = plain && accent.value.trim() ? accentOf(accent.value.trim()) : null
    error.textContent = bad ? t('badNpub') : plain && accent.value.trim() && !colour ? t('badColour') : ''
    const tall = Math.min(2000, Math.max(300, Math.round(Number(height.value)) || 640))
    const o: [string, string][] = [['board', slug]]
    if (layout.value === 'list') o.push(['layout', 'list'])
    o.push(['theme', theme.value])
    if (colour) o.push(['accent', colour.colour])
    if (names.checked) o.push(['names', '1'])
    const goodMods = list
      .map(npubToHex)
      .filter((m): m is string => !!m)
      .map(hexToNpub)
    if (goodMods.length) o.push(['mods', goodMods.join(',')])

    // The code must not point to a demo, so use a placeholder there.
    const base = config.demoOnly ? `https://${t('yourAddress')}/` : appBase()
    script.textContent = `<script src="${attr(base)}embed.js" async></script>\n<pinwall-board ${[...o, ['height', String(tall)]].map(([k, v]) => `${k}="${attr(v!)}"`).join(' ')}></pinwall-board>`
    const src = `${base}?${new URLSearchParams([['embed', '1'], ...o])}`
    iframe.textContent = `<iframe src="${attr(src)}" title="Pinwall ${attr(label)}" style="width:100%;height:${tall}px;border:0" allow="clipboard-write" loading="lazy"></iframe>`
    badge.textContent = `<a href="${attr(`${base}#/b/${slug}`)}"><img src="${attr(base)}badge.svg" alt="Pinwall ${attr(label)}" width="88" height="31"></a>`
    const live = `${appBase()}?${new URLSearchParams([['embed', '1'], ...o, ...(ctx.demo ? [['demo', '1']] : [])])}`
    const key = live + tall
    if (key !== shown) {
      shown = key
      fill(stage, h('iframe', { src: live, title: t('preview'), style: { height: `${tall}px` } }))
    }
  }
  const form = h(
    'form',
    { class: 'card grid2', novalidate: true, onsubmit: (e: Event) => e.preventDefault() },
    field(t('embedLayout'), layout),
    field(t('embedTheme'), theme),
    accentField,
    field(t('embedHeight'), height),
    h('label', { class: 'check' }, names, h('span', null, t('embedNames'))),
    field(t('embedMods'), mods),
    error,
  )
  form.addEventListener('change', paint)
  paint()

  const block = (title: string, pre: HTMLElement) =>
    h(
      'div',
      { class: 'code-block' },
      h(
        'div',
        { class: 'row between' },
        h('h2', { class: 'minor-title' }, title),
        h(
          'button',
          { type: 'button', class: 'btn small', onclick: () => void copy(pre.textContent ?? '', t('copied')) },
          t('copy'),
        ),
      ),
      pre,
    )
  return {
    title: t('embedTitle'),
    el: h(
      'main',
      { class: 'page narrow' },
      h('a', { class: 'back', href: `#/b/${slug}` }, icon('back'), label),
      h('h1', null, t('embedTitle')),
      h('p', null, t(config.demoOnly ? 'embedDemo' : 'embedText')),
      form,
      block(t('codeIframe'), iframe),
      h('p', { class: 'hint' }, t('embedTrust')),
      block(t('codeScript'), script),
      h('h2', { class: 'minor-title' }, t('badgeTitle')),
      h(
        'p',
        { class: 'row' },
        h('img', { src: 'badge.svg', alt: 'Pinwall', width: '88', height: '31' }),
        t('badgeText'),
      ),
      block(t('badgeCode'), badge),
      h('h2', null, t('preview')),
      stage,
    ),
  }
}
