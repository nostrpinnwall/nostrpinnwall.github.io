// A small Nostr relay for development and tests. Keeps everything in memory only.

import { matchFilter, verifyEvent } from 'nostr-tools'
import { WebSocketServer } from 'ws'

const replaceable = (k) => k === 0 || k === 3 || (k >= 10000 && k < 20000)
const ephemeral = (k) => k >= 20000 && k < 30000

/** `jitter` delays every answer at random by up to that many milliseconds and keeps the order. */
export function startRelay(port = 7447, { reject, jitter = 0 } = {}) {
  const events = new Map()
  const server = new WebSocketServer({
    port,
    host: '127.0.0.1',
    verifyClient: (_, done) => setTimeout(() => done(true), Math.random() * jitter),
  })
  const expired = (e) => {
    const t = e.tags.find((x) => x[0] === 'expiration')
    return t && Number(t[1]) <= Date.now() / 1000
  }
  const store = (e) => {
    if (events.has(e.id)) return [true, 'duplicate:']
    const no = reject?.(e)
    if (no) return [false, no]
    if (!verifyEvent(e)) return [false, 'invalid: signature']
    if (expired(e)) return [false, 'invalid: expired']
    if (replaceable(e.kind)) {
      for (const old of events.values()) {
        if (old.kind !== e.kind || old.pubkey !== e.pubkey) continue
        if (old.created_at > e.created_at) return [true, 'duplicate: newer exists']
        events.delete(old.id)
      }
    }
    if (e.kind === 5) {
      for (const t of e.tags) if (t[0] === 'e' && events.get(t[1])?.pubkey === e.pubkey) events.delete(t[1])
    }
    if (!ephemeral(e.kind)) events.set(e.id, e)
    for (const c of server.clients) {
      for (const [id, filters] of c.subs ?? [])
        if (filters.some((f) => matchFilter(f, e))) c.send(JSON.stringify(['EVENT', id, e]))
    }
    return [true, '']
  }
  server.on('connection', (c) => {
    c.subs = new Map()
    if (jitter) {
      const send = c.send.bind(c)
      const line = []
      const next = () => {
        while (line.length && line[0].at <= Date.now()) {
          const { m } = line.shift()
          if (c.readyState === 1) send(m)
        }
        if (line.length) setTimeout(next, Math.max(1, line[0].at - Date.now()))
      }
      c.send = (m) => {
        line.push({ m, at: Date.now() + Math.random() * jitter })
        if (line.length === 1) setTimeout(next, Math.max(1, line[0].at - Date.now()))
      }
    }
    c.on('message', (raw) => {
      let m
      try {
        m = JSON.parse(String(raw))
      } catch {
        return
      }
      if (m[0] === 'EVENT') {
        const [ok, why] = store(m[1])
        c.send(JSON.stringify(['OK', m[1].id, ok, why]))
      } else if (m[0] === 'REQ') {
        const [, id, ...filters] = m
        c.subs.set(id, filters)
        const sent = new Set()
        for (const f of filters) {
          ;[...events.values()]
            .filter((e) => !expired(e) && matchFilter(f, e))
            .sort((a, b) => b.created_at - a.created_at)
            .slice(0, f.limit ?? 500)
            .forEach((e) => {
              if (!sent.has(e.id)) {
                sent.add(e.id)
                c.send(JSON.stringify(['EVENT', id, e]))
              }
            })
        }
        c.send(JSON.stringify(['EOSE', id]))
      } else if (m[0] === 'CLOSE') c.subs.delete(m[1])
    })
  })
  return {
    events,
    store,
    url: `ws://127.0.0.1:${port}`,
    close: () => {
      server.clients.forEach((c) => c.terminate())
      server.close()
    },
  }
}

if (process.argv[1]?.endsWith('dev-relay.mjs')) {
  const r = startRelay(Number(process.env.PORT) || 7447)
  console.log(`Test relay on ${r.url} (in memory only)`)
}
