import { type Event, type EventTemplate, type Filter, SimplePool } from 'nostr-tools'
import { config } from './config'
import { settings } from './store'

export interface PublishResult {
  ok: number
  total: number
  errors: string[]
}

export interface SubscribeHandlers {
  onevent(event: Event): void
  oneose?(): void
  /** Lets relays that ask for a login (NIP-42) hand out private messages. */
  auth?(template: EventTemplate): Promise<Event>
}

export interface Net {
  subscribe(filters: Filter[], handlers: SubscribeHandlers, relays?: string[]): () => void
  query(filters: Filter[], maxWait?: number, relays?: string[]): Promise<{ events: Event[]; answered: boolean }>
  /** `only` sends to the given relays and nowhere else. */
  publish(event: Event, extraRelays?: string[], only?: boolean): Promise<PublishResult>
  relays(): string[]
  status(): { connected: number; total: number }
}

export const activeRelays = (): string[] => {
  const own = settings().relays
  return own?.length ? own : config.relays
}

const norm = (url: string) => url.replace(/\/+$/, '').toLowerCase()
export const uniqueRelays = (urls: string[]): string[] => {
  const seen = new Set<string>()
  return urls.filter((u) => !seen.has(norm(u)) && seen.add(norm(u)))
}

/** Relays disconnect when a request gets too long. The usual limit is 128 KB. */
const MAX_REQUEST = 100_000
export function inRequests(filters: Filter[]): Filter[][] {
  const out: Filter[][] = []
  let size = Number.POSITIVE_INFINITY
  for (const f of filters) {
    const more = JSON.stringify(f).length
    if (size + more > MAX_REQUEST) {
      out.push([])
      size = 0
    }
    out.at(-1)!.push(f)
    size += more
  }
  return out
}

export class RelayNet implements Net {
  private pool = new SimplePool({ enablePing: true, enableReconnect: true })

  relays = activeRelays

  subscribe(filters: Filter[], handlers: SubscribeHandlers, relays = this.relays()): () => void {
    const parts = inRequests(filters)
    let waiting = parts.length
    const oneose = () => {
      if (--waiting === 0) handlers.oneose?.()
    }
    const stops = parts.map((part) => this.listen(part, { ...handlers, oneose }, relays))
    return () => {
      for (const stop of stops) stop()
    }
  }

  /** Subscribes on every relay until the returned function is called. */
  private listen(filters: Filter[], handlers: SubscribeHandlers, relays: string[]): () => void {
    let closed = false
    let retry: ReturnType<typeof setTimeout> | undefined
    let closer: { close(): void } | undefined
    let delay = 2000
    let eosed = false
    const open = () => {
      if (closed) return
      closer = this.pool.subscribeMap(
        uniqueRelays(relays).flatMap((url) => filters.map((filter) => ({ url, filter }))),
        {
          maxWait: 5000,
          onevent: (e) => {
            delay = 2000
            if (!closed) handlers.onevent(e)
          },
          oneose: () => {
            if (closed || eosed) return
            eosed = true
            handlers.oneose?.()
          },
          // All relays are gone (offline, laptop asleep), so keep reconnecting.
          onclose: () => {
            if (closed) return
            retry = setTimeout(open, delay)
            delay = Math.min(delay * 2, 60000)
          },
          ...(handlers.auth ? { onauth: handlers.auth as never } : {}),
        },
      )
    }
    open()
    return () => {
      closed = true
      clearTimeout(retry)
      closer?.close()
    }
  }

  query(filters: Filter[], maxWait = 5000, relays = this.relays()): Promise<{ events: Event[]; answered: boolean }> {
    return new Promise((resolve) => {
      const found = new Map<string, Event>()
      let closer: { close(): void } | undefined
      let done = false
      const finish = () => {
        if (done) return
        done = true
        clearTimeout(timer)
        const answered = found.size > 0 || this.reached(relays) > 0
        closer?.close()
        resolve({ events: [...found.values()], answered })
      }
      const timer = setTimeout(finish, maxWait + 1000)
      closer = this.pool.subscribeMap(
        uniqueRelays(relays).flatMap((url) => filters.map((filter) => ({ url, filter }))),
        { maxWait, onevent: (e) => void found.set(e.id, e), oneose: finish },
      )
      if (done) closer.close()
    })
  }

  async publish(event: Event, extraRelays: string[] = [], only = false): Promise<PublishResult> {
    const urls = uniqueRelays([...(only ? [] : this.relays()), ...extraRelays]).slice(0, 12)
    const errors: string[] = []
    let ok = 0
    const attempts = this.pool.publish(urls, event, { maxWait: 6000 }).map((p) =>
      p.then(
        () => void ok++,
        (e: unknown) => void errors.push(e instanceof Error ? e.message : String(e)),
      ),
    )
    await new Promise<void>((resolve) => {
      // One relay is enough. Give the others a moment, then continue.
      let left = attempts.length
      const hard = setTimeout(resolve, 8000)
      attempts.forEach((a) =>
        a.then(() => {
          left--
          if (left === 0) {
            clearTimeout(hard)
            resolve()
          } else if (ok > 0) {
            setTimeout(resolve, 900)
          }
        }),
      )
    })
    return { ok, total: urls.length, errors }
  }

  status(): { connected: number; total: number } {
    return { connected: this.reached(this.relays()), total: this.relays().length }
  }

  /** How many of these relays are connected. A wallet's own relay says nothing about the others. */
  private reached(relays: string[]): number {
    const up = new Set([...this.pool.listConnectionStatus()].filter(([, on]) => on).map(([url]) => norm(url)))
    return uniqueRelays(relays).filter((url) => up.has(norm(url))).length
  }
}

let active: Net | null = null
export const net = (): Net => (active ??= new RelayNet())
export function useNet(n: Net): void {
  active = n
}
