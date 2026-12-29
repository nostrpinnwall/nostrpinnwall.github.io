import type { Filter } from 'nostr-tools'
import { APP_TAG, boardTag } from '../core/boards'
import { Feed } from '../core/feed'
import { decodeGeohash, distanceKm, neighbourhood } from '../core/geo'
import { ctx } from './context'

/** The last board stays subscribed, so going back is instant. */
let current: { key: string; feed: Feed; back: string } | null = null

function open(key: string, back: string, make: () => Feed): Feed {
  if (current?.key === key) return current.feed
  current?.feed.close()
  current = { key, back, feed: make() }
  return current.feed
}

export const boardWall = (slug: string): Feed =>
  open(
    `b:${slug}`,
    `#/b/${slug}`,
    () =>
      new Feed([{ kinds: [1], '#t': [boardTag(slug)], limit: 200 }], {
        accept: (p) => p.board === slug,
        moderators: ctx.moderators,
      }),
  )

export function nearWall(geohash: string, km: number): Feed {
  return open(`n:${geohash}:${km}`, `#/nearby/${geohash}`, () => {
    const here = decodeGeohash(geohash)
    const filter: Filter = { kinds: [1], '#g': neighbourhood(geohash.slice(0, 4)), '#t': [APP_TAG], limit: 300 }
    return new Feed([filter], {
      accept: (p) => {
        const there = p.geohash ? decodeGeohash(p.geohash) : null
        // Both positions are rounded to a geohash cell.
        return !!here && !!there && distanceKm(here, there) <= km + 2
      },
      moderators: ctx.moderators,
    })
  })
}

export function noteWall(id: string): { feed: Feed; back: string } {
  if (current?.feed.pins.has(id)) {
    current.feed.focus(id)
    return current
  }
  const key = `p:${id}`
  const feed = open(key, '#/', () => new Feed([{ ids: [id] }], { accept: () => true, moderators: ctx.moderators }))
  feed.focus(id)
  return { feed, back: current?.back ?? '#/' }
}

/** Target of the back link in settings and inbox. */
export const lastWall = (): string => current?.back ?? (ctx.board ? `#/b/${ctx.board}` : '#/')
