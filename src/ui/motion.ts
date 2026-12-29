import { t } from '../core/i18n'
import { cssVar, ctx, isModern, noteColours } from './context'
import { calm, h, topLayer } from './dom'
import { disc } from './pinball'

/** Damped swing around the pin, in the colourful theme only. */
function swing(note: HTMLElement, push: number): void {
  if (ctx.theme !== 'bright' || calm() || note.getAnimations().length) return
  const force = Math.max(-1, Math.min(1, push / 14)) || (Math.random() < 0.5 ? -0.5 : 0.5)
  const angles = [0, 1.7, -1.05, 0.6, -0.3, 0.12, 0].map((a) => ({ rotate: `${(a * force).toFixed(2)}deg` }))
  note.animate(angles, { duration: 1100, easing: 'ease-in-out' })
}

export function rain(): void {
  if (!isModern() || calm()) return
  const canvas = h('canvas', { class: 'rain', 'aria-hidden': 'true' })
  const g = canvas.getContext('2d')
  if (!g) return
  topLayer().append(canvas)
  const W = innerWidth
  const H = innerHeight
  canvas.width = W
  canvas.height = H
  const colours = [...noteColours(), cssVar('--fg')]
  const balls = Array.from({ length: 34 }, (_, i) => ({
    x: Math.random() * W,
    y: -20 - Math.random() * H * 0.5,
    vx: (Math.random() - 0.5) * 160,
    vy: 0,
    r: 6 + Math.random() * 9,
    c: colours[i % colours.length]!,
  }))
  const start = performance.now()
  let last = start
  const draw = (now: number) => {
    const dt = Math.min(0.04, (now - last) / 1000)
    last = now
    g.clearRect(0, 0, W, H)
    g.globalAlpha = Math.max(0, Math.min(1, (2200 - (now - start)) / 500))
    for (const b of balls) {
      b.vy += 1900 * dt
      b.x += b.vx * dt
      b.y += b.vy * dt
      if (b.y > H - b.r && b.vy > 0) {
        b.y = H - b.r
        b.vy *= -0.58
      }
      disc(g, b.x, b.y, b.r, b.c)
      disc(g, b.x - b.r * 0.33, b.y - b.r * 0.35, b.r * 0.22, '#ffffffb0')
    }
    if (now - start < 2200) requestAnimationFrame(draw)
    else canvas.remove()
  }
  requestAnimationFrame(draw)
}

/**
 * Makes the notes of a board draggable with the mouse. Positions are not stored,
 * and a button resets them.
 */
export function desk(grid: HTMLElement): HTMLElement | null {
  if (!isModern()) return null
  const tidy = h(
    'button',
    {
      type: 'button',
      class: 'link',
      hidden: true,
      onclick: () => {
        grid.querySelectorAll<HTMLElement>('.note').forEach((note) => {
          const from = note.style.translate
          note.style.translate = ''
          note.style.zIndex = ''
          if (from && !calm())
            note.animate([{ translate: from }, { translate: '0 0' }], { duration: 260, easing: 'ease-out' })
        })
        tidy.hidden = true
      },
    },
    t('tidyUp'),
  )

  grid.addEventListener('pointerover', (e) => {
    const note = (e.target as Element).closest<HTMLElement>('.note:not(.blank)')
    if (!note || note.contains(e.relatedTarget as Node | null) || e.pointerType !== 'mouse') return
    swing(note, e.movementX)
  })

  let top = 2
  grid.addEventListener('pointerdown', (e) => {
    const target = e.target as Element
    const note = target.closest<HTMLElement>('.note:not(.blank)')
    // Text has to stay selectable.
    if (!note || target.closest('a, button, .text') || e.pointerType !== 'mouse' || e.button) return
    const [dx = 0, dy = 0] = note.style.translate.split(' ').map((n) => Number.parseFloat(n) || 0)
    const start = { x: e.clientX, y: e.clientY }
    let moved = false
    const move = (m: PointerEvent) => {
      const x = m.clientX - start.x
      const y = m.clientY - start.y
      if (!moved && Math.hypot(x, y) < 5) return
      if (!moved) {
        moved = true
        note.classList.add('dragged')
        note.style.zIndex = String(++top)
      }
      note.style.translate = `${dx + x}px ${dy + y}px`
    }
    const end = () => {
      removeEventListener('pointermove', move)
      removeEventListener('pointerup', end)
      note.classList.remove('dragged')
      if (!moved) return
      tidy.hidden = false
      // Do not open the note after dragging it.
      const swallow = (c: MouseEvent) => c.stopPropagation()
      addEventListener('click', swallow, { capture: true, once: true })
      setTimeout(() => removeEventListener('click', swallow, { capture: true }))
    }
    e.preventDefault()
    addEventListener('pointermove', move)
    addEventListener('pointerup', end)
  })
  return tidy
}

/** Button for small screens that scrolls back to the form. */
export function writeBall(blank: HTMLElement): { el: HTMLElement; stop(): void } | null {
  if (!isModern() || !('IntersectionObserver' in window)) return null
  const el = h(
    'button',
    {
      type: 'button',
      class: 'fab away',
      'aria-label': t('writeNote'),
      onclick: () => {
        blank.scrollIntoView({ block: 'center' })
        blank.querySelector('textarea')?.focus()
      },
    },
    '+',
  )
  const watch = new IntersectionObserver(([entry]) => el.classList.toggle('away', !!entry?.isIntersecting))
  watch.observe(blank)
  return { el, stop: () => watch.disconnect() }
}
