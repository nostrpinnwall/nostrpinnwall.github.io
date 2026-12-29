import { fmt, t } from '../core/i18n'
import { h, toast, visibleArea } from './dom'

let flash: { el: HTMLElement; sats: number; timer: ReturnType<typeof setTimeout> } | null = null
export function endFlash(): void {
  clearTimeout(flash?.timer)
  flash?.el.remove()
  flash = null
}

export function jackpot(more: number): void {
  // Shares of one zap arrive separately, so add them up. The payer sees the result in the dialog.
  const sats = more + (flash?.sats ?? 0)
  endFlash()
  if (document.querySelector('dialog[open]')) return
  if (document.documentElement.classList.contains('plain')) {
    toast(`+${fmt(sats)} ${t('sats')}`)
    return
  }
  const el = h(
    'div',
    { class: 'jackpot-flash', 'aria-hidden': 'true' },
    h('span', { class: 'dmd' }, t('jackpot')),
    h('b', { class: 'dmd' }, `+${fmt(sats)} ${t('sats')}`),
  )
  document.body.append(el)
  void visibleArea().then(
    (v) => v && Object.assign(el.style, { position: 'absolute', inset: `${v.top}px 0 auto`, height: `${v.height}px` }),
  )
  flash = { el, sats, timer: setTimeout(endFlash, 2600) }
}
