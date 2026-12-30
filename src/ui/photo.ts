import { config } from '../core/config'
import { t } from '../core/i18n'
import type { Signer } from '../core/identity'
import { type Photo, photoHost, removePhoto, uploadPhoto } from '../core/photos'
import { rememberOpened } from './bits'
import { ctx } from './context'
import { fill, h, icon } from './dom'

const MAX_SIDE = 1600

/** Demo and copies without a photo server do not offer uploads. */
export const canUpload = (): boolean => !!config.photoServer && config.loadImages && !ctx.demo

/** Browsers that resist fingerprinting return noise instead of the picture. */
function canvasWorks(): boolean {
  const pen = h('canvas', { width: '1', height: '1' }).getContext('2d')
  if (!pen) return false
  pen.fillStyle = '#204080'
  pen.fillRect(0, 0, 1, 1)
  const [r = 0, g = 0, b = 0] = pen.getImageData(0, 0, 1, 1).data
  return Math.abs(r - 32) + Math.abs(g - 64) + Math.abs(b - 128) < 8
}

/**
 * Draws the picture again in a smaller size. The result contains nothing but
 * pixels: location, time and camera are gone.
 */
async function redraw(file: Blob): Promise<HTMLCanvasElement> {
  // Firefox cannot decode a file that consists of several parts.
  const image = await createImageBitmap(new Blob([await file.arrayBuffer()], { type: file.type }))
  const scale = Math.min(1, MAX_SIDE / Math.max(image.width, image.height))
  const [width, height] = [image.width, image.height].map((x) => Math.max(1, Math.round(x * scale))) as [number, number]
  const canvas = h('canvas', { width, height })
  const pen = canvas.getContext('2d')
  if (!pen) throw new Error('canvas')
  // JPEG has no transparency.
  pen.fillStyle = '#fff'
  pen.fillRect(0, 0, width, height)
  pen.imageSmoothingQuality = 'high'
  pen.drawImage(image, 0, 0, width, height)
  image.close()
  return canvas
}

const toJpeg = (canvas: HTMLCanvasElement): Promise<Blob> =>
  new Promise((resolve, reject) =>
    canvas.toBlob((blob) => (blob ? resolve(blob) : reject(new Error('canvas'))), 'image/jpeg', 0.82),
  )

export interface PhotoPicker {
  button: HTMLElement
  preview: HTMLElement
  /** Uploads the chosen photo, or returns null if there is none. */
  upload(s: Signer): Promise<Photo | null>
  clear(): void
}

export function photoPicker(fail: (message: string) => void): PhotoPicker {
  let canvas: HTMLCanvasElement | null = null
  let sent: { photo: Photo; by: Signer } | null = null

  const clear = () => {
    canvas = null
    sent = null
    preview.hidden = true
    fill(preview)
  }
  /** The upload may have worked although the note did not. */
  const discard = () => {
    if (sent) removePhoto(sent.by, sent.photo.sha256)
    clear()
  }
  const input = h('input', {
    type: 'file',
    accept: 'image/*',
    hidden: true,
    onchange: async () => {
      const file = input.files?.[0]
      input.value = ''
      if (!file) return
      fail('')
      try {
        if (!canvasWorks()) return fail(t('photoBlocked'))
        const drawn = await redraw(file)
        discard()
        canvas = drawn
        show(drawn)
      } catch {
        fail(t('photoUnreadable'))
      }
    },
  })
  const button = h(
    'button',
    { type: 'button', class: 'link photo-button', onclick: () => input.click() },
    icon('camera'),
    t('photo'),
  )
  const preview = h('div', { class: 'photo-preview', hidden: true })

  function show(drawn: HTMLCanvasElement): void {
    const host = photoHost()
    fill(
      preview,
      drawn,
      h(
        'div',
        null,
        h('p', { class: 'hint' }, t('photoHint', { host })),
        config.photoTerms
          ? h(
              'p',
              { class: 'hint' },
              h('a', { href: config.photoTerms, target: '_blank', rel: 'noopener' }, t('photoTerms', { host })),
            )
          : null,
        h('button', { type: 'button', class: 'link', onclick: discard }, t('photoRemove')),
      ),
    )
    preview.hidden = false
  }

  return {
    button: h('span', null, button, input),
    preview,
    async upload(s) {
      if (!canvas) return null
      sent ??= { photo: await uploadPhoto(s, await toJpeg(canvas), canvas.width, canvas.height), by: s }
      rememberOpened(sent.photo.url)
      return sent.photo
    },
    clear,
  }
}
