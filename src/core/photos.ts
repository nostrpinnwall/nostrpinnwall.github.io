import type { Event } from 'nostr-tools'
import { config, isPublicHost } from './config'
import { getJson, request } from './http'
import { type Signer, signer } from './identity'
import { bytesToHex } from './keys'
import { expiryOf, now, photosOf } from './pins'
import { load, save } from './store'

export interface Photo {
  url: string
  sha256: string
  width: number
  height: number
}

/** The service as people know it: blossom.nostr.build belongs to nostr.build. */
export const photoHost = (): string => new URL(config.photoServer).hostname.replace(/^blossom\./, '')

/** Permission for one action on one file (Blossom, BUD-11). Not published on relays. */
async function permit(s: Signer, action: 'upload' | 'delete', sha256: string): Promise<string> {
  const e = await s.sign({
    kind: 24242,
    // Servers refuse dates in the future, and clocks differ.
    created_at: now() - 30,
    content: action === 'upload' ? 'Upload photo' : 'Delete photo',
    tags: [
      ['t', action],
      ['x', sha256],
      ['expiration', String(now() + 300)],
      ['server', new URL(config.photoServer).hostname],
    ],
  })
  const base64 = btoa(JSON.stringify(e)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')
  return `Nostr ${base64}`
}

/** The address of an uploaded file, or null if the answer does not fit what was sent. */
export function photoUrl(answer: Record<string, unknown>, sha256: string): string | null {
  if (typeof answer.url !== 'string' || answer.sha256 !== sha256) return null
  try {
    const url = new URL(answer.url)
    if (url.protocol !== 'https:' || !isPublicHost(url.host) || !url.pathname.includes(sha256)) return null
    // Other apps recognise pictures by their ending.
    return `${url.origin}${url.pathname}${/\.jpe?g$/i.test(url.pathname) ? '' : '.jpg'}`
  } catch {
    return null
  }
}

export async function uploadPhoto(s: Signer, file: Blob, width: number, height: number): Promise<Photo> {
  const sha256 = bytesToHex(new Uint8Array(await crypto.subtle.digest('SHA-256', await file.arrayBuffer())))
  const headers = { authorization: await permit(s, 'upload', sha256), 'content-type': file.type }
  const answer = await getJson(`${config.photoServer}/upload`, { method: 'PUT', headers, body: file }, 60000)
  const url = photoUrl(answer, sha256)
  if (!url) throw new Error('bad-answer')
  return { url, sha256, width, height }
}

async function deletePhoto(s: Signer, sha256: string): Promise<void> {
  const headers = { authorization: await permit(s, 'delete', sha256) }
  await request(`${config.photoServer}/${sha256}`, { method: 'DELETE', headers })
}

/** One entry per note with a photo, because no server deletes a photo by itself. */
interface Entry {
  sha256: string
  by: string
  /** When the note expires. */
  until: number
}
const entries = (): Entry[] => load<Entry[]>('photos', [])

export const rememberPhoto = (photo: Photo, by: string, until: number): void =>
  void save('photos', [...entries(), { sha256: photo.sha256, by, until }].slice(-200))

/** Deletes a photo unless another note still shows it. Best effort. */
export function removePhoto(s: Signer, sha256: string): void {
  if (config.photoServer && !entries().some((x) => x.sha256 === sha256))
    void deletePhoto(s, sha256).catch(() => undefined)
}

/** Deletes the photos of a note that was taken down. */
export function removePhotosOf(s: Signer, note: Event): void {
  const until = expiryOf(note)
  for (const sha256 of photosOf(note)) {
    save(
      'photos',
      entries().filter((x) => x.sha256 !== sha256 || x.until !== until),
    )
    removePhoto(s, sha256)
  }
}

/** Deletes photos whose notes have expired since the last visit. */
export async function removeExpiredPhotos(): Promise<void> {
  const s = signer()
  // Extensions would ask for every single photo.
  if (s?.kind !== 'local' || !config.photoServer) return
  const isOver = (x: Entry) => x.by === s.pubkey && x.until < now()
  const over = entries().filter(isOver)
  const shown = new Set(
    entries()
      .filter((x) => !isOver(x))
      .map((x) => x.sha256),
  )
  try {
    for (const { sha256 } of over) if (!shown.has(sha256)) await deletePhoto(s, sha256)
  } catch {
    return // offline, so try again next time
  }
  if (over.length)
    save(
      'photos',
      entries().filter((x) => !isOver(x)),
    )
}
