type Child = Node | string | number | null | undefined | false | Child[]
type Props = Record<string, unknown>

/**
 * Creates a DOM element. Strings become text nodes, never markup, so user content
 * cannot inject HTML.
 */
export function h<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  props?: Props | null,
  ...children: Child[]
): HTMLElementTagNameMap[K] {
  const el = document.createElement(tag)
  for (const [key, value] of Object.entries(props ?? {})) {
    if (value === null || value === undefined || value === false) continue
    if (key.startsWith('on') && typeof value === 'function') el.addEventListener(key.slice(2), value as EventListener)
    else if (key === 'class') el.className = String(value)
    else if (key === 'style' && typeof value === 'object') {
      for (const [k, v] of Object.entries(value as Record<string, string>)) el.style.setProperty(k, v)
    } else if (key === 'value') (el as unknown as HTMLInputElement).value = String(value)
    else if (key === 'checked' || key === 'disabled' || key === 'open' || key === 'selected')
      (el as unknown as Record<string, unknown>)[key] = !!value
    else el.setAttribute(key, value === true ? '' : String(value))
  }
  append(el, children)
  return el
}

export function append(el: Element, children: Child[]): void {
  for (const c of children) {
    if (c === null || c === undefined || c === false) continue
    if (Array.isArray(c)) append(el, c)
    else el.append(c instanceof Node ? c : String(c))
  }
}

export function fill(el: Element, ...children: Child[]): void {
  el.replaceChildren()
  append(el, children)
}

const PATHS = {
  bolt: 'M13 2 4 14h6l-1 8 9-12h-6l1-8Z',
  chat: 'M4 4h16v12H10l-5 4v-4H4V4Z',
  lock: 'M7 11V8a5 5 0 0 1 10 0v3h2v10H5V11h2Zm2 0h6V8a3 3 0 0 0-6 0v3Z',
  search:
    'M10 3a7 7 0 1 1-4.5 12.4A7 7 0 0 1 10 3Zm0 2.5a4.5 4.5 0 1 0 0 9 4.5 4.5 0 0 0 0-9Zm5.6 8.3 5.7 5.7-1.9 1.9-5.7-5.7 1.9-1.9Z',
  pin: 'M12 2a7 7 0 0 1 7 7c0 5-7 13-7 13S5 14 5 9a7 7 0 0 1 7-7Zm0 4.2A2.8 2.8 0 1 0 12 11.8 2.8 2.8 0 0 0 12 6.2Z',
  gear: 'm10.3 2-.5 2.7-1.7.9-2.6-.9-1.7 3 2.1 1.7v2.2L3.8 14.3l1.7 3 2.6-.9 1.7.9.5 2.7h3.4l.5-2.7 1.7-.9 2.6.9 1.7-3-2.1-1.7v-2.2l2.1-1.7-1.7-3-2.6.9-1.7-.9-.5-2.7h-3.4ZM12 8.5a3 3 0 1 1 0 6 3 3 0 0 1 0-6Z',
  mail: 'M3 5h18v14H3V5Zm2.5 2.5L12 12.7l6.5-5.2v-.1h-13v.1Zm0 2.9v6.2h13v-6.2L12 15.6l-6.5-5.2Z',
  share: 'M12 2.5 17 8l-1.7 1.7-2.1-2.2V15h-2.4V7.5L8.7 9.7 7 8l5-5.5ZM5 12h2.5v7h9v-7H19v9.5H5V12Z',
  back: 'M11 4 3 12l8 8 1.8-1.8-4.9-4.9H21v-2.6H7.9l4.9-4.9L11 4Z',
  close: 'm5.5 3.7 6.5 6.5 6.5-6.5 1.8 1.8-6.5 6.5 6.5 6.5-1.8 1.8-6.5-6.5-6.5 6.5-1.8-1.8 6.5-6.5-6.5-6.5 1.8-1.8Z',
  code: 'm8 5 1.8 1.8L4.6 12l5.2 5.2L8 19l-7-7 7-7Zm8 0 7 7-7 7-1.8-1.8 5.2-5.2-5.2-5.2L16 5Z',
  print: 'M7 3h10v4H7V3ZM3 8.5h18V17h-3.5v-3.5h-11V17H3V8.5ZM8 15h8v6H8v-6Z',
  flag: 'M5 3h2.5v1.5H19L16 9l3 4.5H7.5V21H5V3Z',
  mute: 'M4 9h4l5-4.5v15L8 15H4V9Zm11.2.8 1.5-1.5 2 2 2-2 1.5 1.5-2 2 2 2-1.5 1.5-2-2-2 2-1.5-1.5 2-2-2-2Z',
  camera:
    'M8.5 5 10 3h4l1.5 2H21v15H3V5h5.5ZM12 8a4.5 4.5 0 1 0 0 9 4.5 4.5 0 0 0 0-9Zm0 2.3a2.2 2.2 0 1 1 0 4.4 2.2 2.2 0 0 1 0-4.4Z',
  trash: 'M9 3h6l1 2h4v2.5H4V5h4l1-2ZM5.5 9h13l-1 12h-11l-1-12Z',
  wallet:
    'M5.5 4H18v3h3v13H5.5A2.5 2.5 0 0 1 3 17.5v-11A2.5 2.5 0 0 1 5.5 4Zm0 2a.5.5 0 0 0 0 1H16V6H5.5ZM17 11.9a1.6 1.6 0 1 0 0 3.2 1.6 1.6 0 0 0 0-3.2Z',
  info: 'M12 2.5a9.5 9.5 0 1 1 0 19 9.5 9.5 0 0 1 0-19Zm0 2.4a7.1 7.1 0 1 0 0 14.2 7.1 7.1 0 0 0 0-14.2Zm-1.2 5.8h2.4V17h-2.4v-6.3ZM12 6.6a1.4 1.4 0 1 1 0 2.8 1.4 1.4 0 0 1 0-2.8Z',
  all: 'M4 4h7v7H4V4Zm9 0h7v7h-7V4ZM4 13h7v7H4v-7Zm9 0h7v7h-7v-7Z',
  misc: 'M3 9v6h4l8 5V4L7 9H3Zm14.5-1.5v9a5 5 0 0 0 0-9Z',
  seek: 'M10 3a7 7 0 1 1-4.5 12.4A7 7 0 0 1 10 3Zm0 2.5a4.5 4.5 0 1 0 0 9 4.5 4.5 0 0 0 0-9Zm5.6 8.3 5.7 5.7-1.9 1.9-5.7-5.7 1.9-1.9Z',
  ride: 'm5.5 5-2.7 6.5V19h3v-2h12.4v2h3v-7.5L18.5 5h-13Zm1.6 2.4h9.8l1.5 3.8H5.6l1.5-3.8ZM6.5 12.7a1.5 1.5 0 1 1 0 3 1.5 1.5 0 0 1 0-3Zm11 0a1.5 1.5 0 1 1 0 3 1.5 1.5 0 0 1 0-3Z',
  offer: 'M12.5 2.5H21V11L11 21l-8.5-8.5 10-10Zm4 2.5a2 2 0 1 0 0 4 2 2 0 0 0 0-4Z',
} as const
export type IconName = keyof typeof PATHS

export function icon(name: IconName): SVGSVGElement {
  const ns = 'http://www.w3.org/2000/svg'
  const svg = document.createElementNS(ns, 'svg')
  svg.setAttribute('viewBox', '0 0 24 24')
  svg.setAttribute('class', 'icon')
  svg.setAttribute('aria-hidden', 'true')
  const p = document.createElementNS(ns, 'path')
  p.setAttribute('d', PATHS[name])
  p.setAttribute('fill-rule', 'evenodd')
  svg.append(p)
  return svg
}

/**
 * In a tall iframe, position: fixed refers to the iframe instead of the screen.
 * An IntersectionObserver reports the visible part, even across origins.
 */
export function visibleArea(): Promise<{ top: number; height: number } | null> {
  if (window.parent === window || !('IntersectionObserver' in window)) return Promise.resolve(null)
  return new Promise((resolve) => {
    const watch = new IntersectionObserver(([entry]) => {
      watch.disconnect()
      const r = entry?.intersectionRect
      resolve(r && r.height > 160 && r.height < innerHeight - 8 ? { top: r.top, height: r.height } : null)
    })
    watch.observe(document.documentElement)
    setTimeout(() => {
      watch.disconnect()
      resolve(null)
    }, 400)
  })
}

/** Parent for overlays. An open dialog covers everything outside of it. */
export const topLayer = (): Element => [...document.querySelectorAll('dialog[open]')].at(-1) ?? document.body

/** A phone cannot scan its own screen. */
export const onPhone = (): boolean => matchMedia('(pointer: coarse)').matches

export const calm = (): boolean => matchMedia('(prefers-reduced-motion: reduce)').matches

let toastTimer: ReturnType<typeof setTimeout> | undefined
export function toast(text: string, kind: 'ok' | 'bad' = 'ok'): void {
  let box = document.querySelector<HTMLElement>('#toast')
  if (!box) {
    box = h('div', { id: 'toast', role: 'status', 'aria-live': 'polite' })
    document.body.append(box)
  }
  topLayer().append(box)
  box.className = `toast ${kind}`
  box.style.bottom = ''
  const shown = box
  void visibleArea().then((v) => {
    if (v) shown.style.bottom = `${innerHeight - v.top - v.height + 26}px`
  })
  box.textContent = text
  clearTimeout(toastTimer)
  toastTimer = setTimeout(() => {
    if (box) box.className = 'toast gone'
  }, 4200)
}

export async function copy(text: string, done: string): Promise<void> {
  try {
    await navigator.clipboard.writeText(text)
  } catch {
    // Clipboard access is often blocked inside iframes.
    const area = h('textarea', { style: { position: 'fixed', opacity: '0' } })
    area.value = text
    topLayer().append(area)
    area.select()
    document.execCommand('copy')
    area.remove()
  }
  toast(done)
}

export interface Dialog {
  el: HTMLDialogElement
  body: HTMLElement
  close(): void
}

export function dialog(title: string, closeLabel: string, onclose?: () => void): Dialog {
  const body = h('div', { class: 'dialog-body' })
  const el = h(
    'dialog',
    { class: 'dialog', 'aria-label': title },
    h(
      'header',
      null,
      h('h2', null, title),
      h(
        'button',
        { class: 'round', type: 'button', 'aria-label': closeLabel, onclick: () => el.close() },
        icon('close'),
      ),
    ),
    body,
  )
  el.addEventListener('close', () => {
    el.remove()
    onclose?.()
  })
  el.addEventListener('click', (e) => e.target === el && el.close())
  document.body.append(el)
  el.showModal()
  void visibleArea().then(
    (v) => v && Object.assign(el.style, { margin: `${v.top + 12}px auto auto`, maxHeight: `${v.height - 24}px` }),
  )
  return { el, body, close: () => el.close() }
}

export function ask(question: string, yes: string, no: string): Promise<boolean> {
  return new Promise((resolve) => {
    let answer = false
    const d = dialog(question, no, () => resolve(answer))
    d.body.append(
      h(
        'div',
        { class: 'row end' },
        h('button', { class: 'btn quiet', type: 'button', onclick: () => d.close() }, no),
        h(
          'button',
          {
            class: 'btn danger',
            type: 'button',
            onclick: () => {
              answer = true
              d.close()
            },
          },
          yes,
        ),
      ),
    )
  })
}
