import { t } from '../../core/i18n'
import { isFramed } from '../../core/wallet'
import { ctx, fullUrl } from '../context'
import { h } from '../dom'

export interface Card {
  el: HTMLElement
  paint(): void
  leave?(): void
}

/** Keys and wallets are not requested inside other websites. */
export const framed = isFramed || ctx.embed

export const outside = (): HTMLElement =>
  h('a', { class: 'btn quiet', href: fullUrl('#/settings'), target: '_blank', rel: 'noopener' }, t('openFull'))

export const guideLink = (href: string, text: string, cls = 'btn quiet'): HTMLElement =>
  h('a', { class: cls, href }, text)

export const say = (place: HTMLElement, text: string): void => {
  place.textContent = text
}
