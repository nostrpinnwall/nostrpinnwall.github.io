import { config } from './config'
import { encodeGeohash, type Point } from './geo'
import { getLang, t } from './i18n'

/** Tag of every note, in addition to the one of its board. */
export const APP_TAG = 'pinwall'

export function slugify(text: string): string {
  return text
    .trim()
    .toLowerCase()
    .replace(/ä/g, 'ae')
    .replace(/ö/g, 'oe')
    .replace(/ü/g, 'ue')
    .replace(/ß/g, 'ss')
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 60)
    .replace(/-+$/, '')
}

/** False for boards that config.js does not allow on this copy. */
export const isOpenBoard = (slug: string | null): boolean =>
  !config.boards.length || (!!slug && config.boards.map(slugify).includes(slug))

/**
 * Hashtags in other Nostr apps end at a hyphen, so the board tag uses
 * underscores: writing #pinwall_erbach_he anywhere on Nostr lands on the wall.
 */
export const boardTag = (slug: string): string => `${APP_TAG}_${slug.replace(/-/g, '_')}`

export function slugFromTag(tag: string): string | null {
  const m = /^pinwall_([a-z0-9]+(?:_[a-z0-9]+)*)$/.exec(tag)
  return m ? m[1]!.replace(/_/g, '-') : null
}

let allowed: Set<string> | null = null
/** Demo only: other boards get a neutral name unless they are real places. */
export function onlyBoards(slugs: string[]): void {
  allowed = new Set(slugs)
}

export function labelFromSlug(slug: string): string {
  const known = placeBySlug(slug)
  if (known) return known.label
  if (allowed && !allowed.has(slug)) return t('demoBoard')
  return slug
    .split('-')
    .map((w) => w.charAt(0).toUpperCase() + w.slice(1))
    .join(' ')
}

export interface Place extends Point {
  name: string
  label: string
  region: string
  slug: string
  size: number
}

type Row = [name: string, region: number, lat: number, lon: number, size: number, slug: string]
interface PlaceFile {
  regions: [string, string][]
  rows: Row[]
}

const places: Place[] = []
const bySlug = new Map<string, Place>()
let loading: Promise<void> | null = null

/** Slugs are unique across all lists, so the order of loading does not matter. */
export function usePlaces(file: PlaceFile): void {
  const added = file.rows.map(([name, r, lat, lon, size, slug]) => {
    const region = file.regions[r]?.[1] ?? ''
    // The label names the region only where the slug needed it to be unique.
    const unique = slug === slugify(name)
    const twin = /-(\d+)$/.exec(slug)?.[1]
    return { name, region, lat, lon, size, slug, label: unique ? name : `${name} (${region}${twin ? ` ${twin}` : ''})` }
  })
  for (const place of added) {
    if (bySlug.has(place.slug)) continue
    places.push(place)
    bySlug.set(place.slug, place)
  }
}

async function loadList(name: string): Promise<void> {
  const response = await fetch(name)
  if (!response.ok) throw new Error(`${name}: ${response.status}`)
  usePlaces((await response.json()) as PlaceFile)
}

/**
 * The lists ship with the app, so searching needs no server. English readers get
 * both, because many of them live in a German-speaking town.
 */
export function loadPlaces(): Promise<void> {
  const lists = getLang() === 'en' ? ['places-en.json', 'places.json'] : ['places.json']
  loading ??= Promise.all(lists.map(loadList)).then(
    () => undefined,
    () => {
      loading = null
    },
  )
  return loading
}

export const placeBySlug = (slug: string): Place | undefined => bySlug.get(slug)

export function searchPlaces(query: string, limit = 7): Place[] {
  const q = slugify(query)
  if (q.length < 2) return []
  const hits: { place: Place; rank: number }[] = []
  for (const place of places) {
    const name = slugify(place.name)
    const rank = name === q ? 0 : name.startsWith(q) ? 1 : `-${place.slug}`.includes(`-${q}`) ? 2 : -1
    if (rank >= 0) hits.push({ place, rank })
  }
  return hits
    .sort((a, b) => a.rank - b.rank || b.place.size - a.place.size)
    .slice(0, limit)
    .map((h) => h.place)
}

export const placeGeohash = (slug: string): string | null => {
  const p = placeBySlug(slug)
  return p ? encodeGeohash(p, 5) : null
}

/** Larger towns only, where a board is more likely to be in use. */
export function randomPlace(): string | null {
  const towns = places.filter((p) => p.size >= 200)
  return towns[Math.floor(Math.random() * towns.length)]?.slug ?? null
}
