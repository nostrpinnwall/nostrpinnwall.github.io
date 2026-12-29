import { t } from '../core/i18n'
import { load, save } from '../core/store'
import { cssVar, noteColours } from './context'
import { h } from './dom'

/**
 * Playable logo of the front page. The ball is the dot of the I until a tap
 * launches it. The letters are the bumpers.
 */

const GRAVITY = 1500
const STEP = 1 / 240
const WORD = 'PINWALL'

interface Letter {
  char: string
  x: number
  y: number
  w: number
  h: number
  lit: number
}
interface Flipper {
  x: number
  y: number
  side: 1 | -1
  angle: number
  up: boolean
}

export interface Pinball {
  el: HTMLElement
  stop(): void
}

export function disc(g: CanvasRenderingContext2D, x: number, y: number, r: number, colour: string): void {
  g.fillStyle = colour
  g.beginPath()
  g.arc(x, y, r, 0, 7)
  g.fill()
}

export function pinball(): Pinball {
  const canvas = h('canvas', { 'aria-hidden': 'true' })
  const hint = h('p', null, t('pinballHint'))
  const el = h('div', { class: 'pinball' }, canvas, hint)
  const g = canvas.getContext('2d')!

  let W = 0
  let H = 0
  let R = 0
  let letters: Letter[] = []
  let flippers: Flipper[] = []
  let home = { x: 0, y: 0 }
  const ball = { x: 0, y: 0, vx: 0, vy: 0 }
  let playing = false
  let points = 0
  let best = load('pinball', 0)
  let frame = 0
  let last = 0
  let rest = 0
  let idle = 0
  let scale = 1
  let widths: number[] = []
  let ink = '#000'
  let paper = '#fff'
  let lamps: string[] = []

  const flipperLength = () => W * 0.135
  const flipperWidth = () => Math.max(7, W * 0.013)

  function layout(): void {
    // Not in the document yet. The observer calls again later.
    const width = el.clientWidth
    if (!width) return
    const sharp = Math.min(3, devicePixelRatio || 1)
    W = width
    H = Math.round(Math.max(210, Math.min(430, width * 0.46)))
    R = Math.max(8, W * 0.0185)
    canvas.width = W * sharp
    canvas.height = H * sharp
    canvas.style.height = `${H}px`
    g.setTransform(sharp, 0, 0, sharp, 0, 0)

    // Glyph sizes scale linearly, so measure them once.
    g.font = '400 100px Marquee, Impact, sans-serif'
    widths = [...WORD].map((c) => g.measureText(c).width / 100)
    readColours()
    place()
    const y = H - Math.sin(0.42) * flipperLength() - flipperWidth() - 4
    const reach = W * 0.5 - flipperLength() - R * 1.7
    flippers = ([1, -1] as const).map((side) => ({
      x: side === 1 ? reach : W - reach,
      y,
      side,
      angle: 0.42,
      up: false,
    }))
    if (!playing) park()
    draw()
  }

  /** The word is smaller during a game, so that the ball fits past it on both sides. */
  const letterSize = () => W * 0.235 * scale
  function place(): void {
    const size = letterSize()
    const gap = W * 0.0047 * scale
    const wide = [...WORD].map((c, i) => (c === 'I' ? W * 0.062 * scale : widths[i]! * size))
    const total = wide.reduce((a, b) => a + b, 0) + gap * (WORD.length - 1)
    const height = size * 0.72
    const top = H * (0.32 - (1 - scale) * 0.3)
    let x = (W - total) / 2
    letters = [...WORD].map((char, i) => {
      const letter = { char, x, y: top + (i % 2) * H * 0.018, w: wide[i]!, h: height, lit: letters[i]?.lit ?? 0 }
      x += wide[i]! + gap
      return letter
    })
    const pin = letters[1]!
    home = { x: pin.x + pin.w / 2, y: pin.y + R * 0.9 }
  }

  function readColours(): void {
    ink = cssVar('--fg')
    paper = cssVar('--bg')
    lamps = noteColours()
  }

  function park(): void {
    playing = false
    for (const letter of letters) letter.lit = 0
    Object.assign(ball, home, { vx: 0, vy: 0 })
    if (points > best) {
      best = points
      save('pinball', best)
    }
    hint.textContent = best ? t('pinballBest', { n: best }) : t('pinballHint')
  }

  function launch(): void {
    playing = true
    points = 0
    rest = 0
    idle = 0
    hint.textContent = ''
    ball.vx = (Math.random() < 0.5 ? -1 : 1) * W * (0.25 + Math.random() * 0.25)
    ball.vy = -H * 1.7
    last = performance.now()
    cancelAnimationFrame(frame)
    frame = requestAnimationFrame(loop)
  }

  /** Bounces the ball off a point. Returns whether they touched. */
  function bounce(px: number, py: number, reach: number, spring: number, kick = 0, ux = 0, uy = 0): boolean {
    const dx = ball.x - px
    const dy = ball.y - py
    const distance = Math.hypot(dx, dy) || 0.001
    if (distance >= reach) return false
    const nx = dx / distance
    const ny = dy / distance
    ball.x = px + nx * reach
    ball.y = py + ny * reach
    const into = (ball.vx - ux) * nx + (ball.vy - uy) * ny
    if (into < 0) {
      const push = -(1 + spring) * into + kick
      ball.vx += nx * push
      ball.vy += ny * push
    }
    return true
  }

  function advance(): void {
    ball.vy += GRAVITY * (H / 420) * STEP
    // Bumpers get weaker without input, so that every round ends.
    idle += STEP
    const life = Math.max(0, 1 - idle / 7)
    ball.x += ball.vx * STEP
    ball.y += ball.vy * STEP
    if (ball.x < R) bounce(0, ball.y, R, 0.7)
    if (ball.x > W - R) bounce(W, ball.y, R, 0.7)
    if (ball.y < R) bounce(ball.x, 0, R, 0.6)

    for (const letter of letters) {
      const inset = letter.char === 'I' ? letter.w * 0.28 : letter.w * 0.06
      const px = Math.max(letter.x + inset, Math.min(ball.x, letter.x + letter.w - inset))
      const py = Math.max(letter.y, Math.min(ball.y, letter.y + letter.h))
      if (letter.char === 'I' && letter.lit === 0 && points === 0) continue
      if (px === ball.x && py === ball.y) {
        // The ball starts inside a letter, so let it out through the top.
        ball.y = letter.y - R
        ball.vy = -Math.abs(ball.vy)
      } else if (bounce(px, py, R, py === letter.y ? 0.35 : 0.2 + 0.35 * life, py === letter.y ? 0 : W * 0.16 * life)) {
        // Keep the ball from resting on top of the word.
        if (py === letter.y) ball.vx += (ball.x < W / 2 ? -1 : 1) * W * 0.1
        if (letter.lit <= 0) points += letter.char === 'I' ? 50 : 10
        letter.lit = 0.14
      }
    }

    for (const f of flippers) {
      const edge = f.side === 1 ? 0 : W
      // Nearest point on the slope.
      const run = f.x - edge
      const fall = H * 0.13
      const along = Math.max(
        0,
        Math.min(1, ((ball.x - edge) * run + (ball.y - f.y + fall) * fall) / (run * run + fall * fall)),
      )
      const sx = edge + run * along
      const sy = f.y - fall * (1 - along)
      if (along < 1) bounce(sx, sy, R + 2, 0.35)

      const target = f.up ? -0.5 : 0.42
      const before = f.angle
      f.angle += Math.max(-22 * STEP, Math.min(22 * STEP, target - f.angle))
      const turn = (f.angle - before) / STEP
      const cos = Math.cos(f.angle) * f.side
      const sin = Math.sin(f.angle)
      const L = flipperLength()
      const s = Math.max(0, Math.min(L, (ball.x - f.x) * cos + (ball.y - f.y) * sin))
      const rx = s * cos
      const ry = s * sin
      const spin = turn * f.side
      if (bounce(f.x + rx, f.y + ry, R + flipperWidth(), 0.3, 0, -spin * ry, spin * rx) && f.up) points += 1
    }
    const limit = W * 2.6
    const speed = Math.hypot(ball.vx, ball.vy)
    if (speed > limit) {
      ball.vx *= limit / speed
      ball.vy *= limit / speed
    }
    // Nudge a ball that has come to rest.
    rest = speed < W * 0.03 ? rest + STEP : 0
    if (rest > 0.8) {
      ball.vx += (Math.random() - 0.5) * W
      ball.vy -= H * 1.2
      rest = 0
    }
  }

  function loop(now: number): void {
    let time = Math.min(0.05, (now - last) / 1000)
    last = now
    while (time > 0 && playing) {
      advance()
      for (const letter of letters) letter.lit = Math.max(0, letter.lit - STEP)
      if (ball.y > H + R * 2) park()
      time -= STEP
    }
    const wanted = playing ? 0.76 : 1
    if (scale !== wanted) {
      scale += (wanted - scale) * 0.16
      if (Math.abs(wanted - scale) <= 0.002) scale = wanted
      place()
      if (!playing) Object.assign(ball, home)
    }
    draw()
    if (playing || scale !== 1) frame = requestAnimationFrame(loop)
  }

  function draw(): void {
    g.clearRect(0, 0, W, H)
    g.lineJoin = 'round'
    g.lineCap = 'round'
    g.strokeStyle = ink

    g.font = `400 ${letterSize()}px Marquee, Impact, sans-serif`
    g.textBaseline = 'alphabetic'
    for (const [i, { char, x, y, w, h: height, lit }] of letters.entries()) {
      const lamp = lamps[i % 4]
      const fill = lit > 0 ? (lamp ? ink : paper) : lamp || ink
      const jump = lit > 0 ? 3 : 0
      const base = y + height
      if (char === 'I') {
        g.beginPath()
        g.moveTo(x + w * 0.24, y + R)
        g.lineTo(x + w * 0.76, y + R)
        g.lineTo(x + w * 0.5, base + H * 0.03)
        g.closePath()
        g.fillStyle = fill
        g.fill()
        g.lineWidth = Math.max(2, W * 0.004)
        g.stroke()
        continue
      }
      g.lineWidth = Math.max(3, W * 0.007)
      g.strokeText(char, x + jump, base + jump)
      g.fillStyle = fill
      g.fillText(char, x + jump, base + jump)
    }

    // The table is only visible during a game.
    for (const f of playing ? flippers : []) {
      const edge = f.side === 1 ? 0 : W
      g.lineWidth = 2
      g.beginPath()
      g.moveTo(edge, f.y - H * 0.13)
      g.lineTo(f.x, f.y)
      g.stroke()
      const L = flipperLength()
      const tip = [f.x + Math.cos(f.angle) * L * f.side, f.y + Math.sin(f.angle) * L] as const
      for (const [width, colour] of [
        [flipperWidth() * 2 + 4, ink],
        [flipperWidth() * 2, paper],
      ] as const) {
        g.lineWidth = width
        g.strokeStyle = colour
        g.beginPath()
        g.moveTo(f.x, f.y)
        g.lineTo(...tip)
        g.stroke()
      }
      g.strokeStyle = ink
      disc(g, f.x, f.y, flipperWidth() * 0.45, ink)
    }

    disc(g, ball.x, ball.y, R + 2.5, paper)
    disc(g, ball.x, ball.y, R, ink)
    disc(g, ball.x - R * 0.34, ball.y - R * 0.36, R * 0.24, paper)

    if (playing) {
      g.fillStyle = ink
      const tall = Math.max(24, W * 0.04)
      const text = String(points).padStart(4, '0')
      g.font = `400 ${tall}px Dots, monospace`
      const wide = g.measureText(text).width
      g.fillRect(W - wide - 18, 2, wide + 16, tall * 1.15)
      g.fillStyle = paper
      g.fillText(text, W - wide - 10, tall * 0.92)
    }
  }

  const flip = (side: 1 | -1 | 0, up: boolean) => {
    for (const f of flippers) if (!side || f.side === side) f.up = up
    if (up) idle = 0
  }
  const sideOf = (e: PointerEvent): 1 | -1 => (e.offsetX < W / 2 ? 1 : -1)
  canvas.addEventListener('pointerdown', (e) => {
    canvas.setPointerCapture(e.pointerId)
    if (playing) flip(sideOf(e), true)
    else launch()
  })
  for (const name of ['pointerup', 'pointercancel'] as const) canvas.addEventListener(name, () => flip(0, false))

  const KEYS: Record<string, 1 | -1> = { ArrowLeft: 1, ArrowRight: -1 }
  const onkey = (e: KeyboardEvent) => {
    const side = KEYS[e.key]
    // Arrow keys scroll the page unless a game is running.
    if (!side || !playing || (e.target as Element).closest?.('input, textarea, select')) return
    e.preventDefault()
    flip(side, e.type === 'keydown')
  }
  addEventListener('keydown', onkey)
  addEventListener('keyup', onkey)
  // React to the width only. The height is set here and would cause a loop.
  let resize = 0
  const watch = new ResizeObserver(() => {
    if (Math.round(el.clientWidth) === Math.round(W)) return
    cancelAnimationFrame(resize)
    resize = requestAnimationFrame(layout)
  })
  watch.observe(el)
  const relight = () => {
    readColours()
    draw()
  }
  document.addEventListener('pinwall:look', relight)
  // Draw again once the font has loaded.
  void document.fonts?.load('40px Marquee', WORD).then(layout, () => undefined)
  void document.fonts?.load('20px Dots', '0')

  return {
    el,
    stop() {
      cancelAnimationFrame(frame)
      cancelAnimationFrame(resize)
      watch.disconnect()
      removeEventListener('keydown', onkey)
      removeEventListener('keyup', onkey)
      document.removeEventListener('pinwall:look', relight)
    },
  }
}
