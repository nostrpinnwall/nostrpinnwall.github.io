import type { Event } from 'nostr-tools'
import { APP_TAG } from '../core/boards'
import { Inbox, mailbox, sendMessage } from '../core/dm'
import { mayWrite } from '../core/feed'
import { ago, dateTime, t } from '../core/i18n'
import { onIdentity, signer } from '../core/identity'
import { hexToNpub, isHex64, npubToHex } from '../core/keys'
import { net } from '../core/net'
import { isPlausible, isReply, now, plainText, rootOf } from '../core/pins'
import { displayName, onProfile } from '../core/profiles'
import { markSeen, settings } from '../core/store'
import { isGenuine, parseReceipt } from '../core/zaps'
import type { Page } from './app'
import { avatar, backLink, noteCode } from './bits'
import { ctx } from './context'
import { fill, h, icon } from './dom'
import { explain } from './errors'
import { lastWall } from './feeds'

const MAX_ITEMS = 300
const MAX_WAITING = 1000

interface Item {
  id: string
  at: number
  who: string
  sats: number
  text: string
  note: string
}

/** Answers, zaps and private messages for the current user. */
class Mail {
  items = new Map<string, Item>()
  inbox: Inbox | null = null
  onchange = new Set<() => void>()
  private stop: (() => void) | null = null
  private owner = ''
  private roots = new Map<string, Promise<string | null>>()
  private wanted = new Map<string, (e: Event | undefined) => void>()
  private timer: ReturnType<typeof setTimeout> | undefined
  private busy = 0
  private payments = new Set<string>()

  start(): void {
    const s = signer()
    if ((s?.pubkey ?? '') === this.owner) return
    this.owner = s?.pubkey ?? ''
    this.stop?.()
    this.inbox?.close()
    this.items.clear()
    this.payments.clear()
    this.inbox = null
    if (!s) {
      this.touch()
      return
    }
    this.stop = net().subscribe([{ kinds: [1, 9735], '#p': [s.pubkey], limit: 100 }], {
      onevent: (e) => void this.take(e, s.pubkey),
    })
    // Extensions ask before every decryption, so wait until the inbox is opened.
    if (s.kind === 'local') this.openInbox()
  }

  openInbox(): void {
    const s = signer()
    if (s && !this.inbox) this.inbox = new Inbox(s, () => this.touch())
  }

  private async take(e: Event, me: string, attempt = 0): Promise<void> {
    if (this.owner !== me || this.items.has(e.id) || e.pubkey === me || settings().muted.includes(e.pubkey)) return
    if (!isPlausible(e) || (!attempt && this.busy >= MAX_WAITING)) return
    this.busy++
    try {
      await this.sortIn(e, me, attempt)
    } finally {
      this.busy--
    }
  }

  private put(item: Item): void {
    this.items.set(item.id, item)
    if (this.items.size > MAX_ITEMS)
      this.items.delete([...this.items.values()].reduce((a, b) => (b.at < a.at ? b : a)).id)
  }

  private async sortIn(e: Event, me: string, attempt: number): Promise<void> {
    if (e.kind === 1 && isReply(e)) {
      if (!mayWrite(e.pubkey)) return
      const root = await this.pinFor(rootOf(e))
      if (!root) return this.later(e, me, attempt)
      if (this.owner !== me) return
      this.put({
        id: e.id,
        at: Math.min(e.created_at, now()),
        who: e.pubkey,
        sats: 0,
        text: plainText(e.content).slice(0, 200),
        note: root,
      })
    } else if (e.kind === 9735) {
      const z = parseReceipt(e)
      if (!z || z.to !== me || z.from === me || settings().muted.includes(z.from)) return
      const note = (await isGenuine(z)) ? await this.pinFor(z.noteId) : null
      if (!note) return this.later(e, me, attempt)
      if (this.owner !== me || this.payments.has(z.invoice)) return
      this.payments.add(z.invoice)
      if (z.createdAt > now() - 60) document.dispatchEvent(new CustomEvent('pinwall:thanked'))
      this.put({ id: e.id, at: Math.min(z.createdAt, now()), who: z.from, sats: z.sats, text: z.comment, note })
    } else return
    this.touch()
  }

  /** Retries after 3, 12 and 48 seconds. */
  private later(e: Event, me: string, attempt: number): void {
    if (attempt < 3) setTimeout(() => void this.take(e, me, attempt + 1), 3000 * 4 ** attempt)
  }

  /** Batches lookups, so that many mentions do not flood the relays. */
  private fetch(id: string): Promise<Event | undefined> {
    return new Promise((resolve) => {
      this.wanted.set(id, resolve)
      this.timer ??= setTimeout(() => {
        const wanted = [...this.wanted]
        this.wanted.clear()
        this.timer = undefined
        for (let i = 0; i < wanted.length; i += 100) {
          const chunk = wanted.slice(i, i + 100)
          void net()
            .query([{ ids: chunk.map(([x]) => x) }], 4000)
            .then(({ events }) => chunk.forEach(([x, done]) => done(events.find((e) => e.id === x))))
        }
      }, 250)
    })
  }

  /** Resolves an event id to its note. Answers resolve to the note they belong to. */
  private pinFor(id: string | null, depth = 0): Promise<string | null> {
    if (!isHex64(id) || depth > 1) return Promise.resolve(null)
    let hit = this.roots.get(id)
    if (!hit) {
      hit = this.fetch(id).then((e) =>
        !e
          ? null
          : isReply(e)
            ? this.pinFor(rootOf(e), depth + 1)
            : e.tags.some((x) => x[0] === 't' && x[1]?.startsWith(APP_TAG))
              ? e.id
              : null,
      )
      this.roots.set(id, hit)
      void hit.then((found) => found || this.roots.delete(id))
    }
    return hit
  }

  isNew(id: string, at: number): boolean {
    return at > settings().lastSeen && !settings().seen.includes(id)
  }

  unread(): number {
    const me = signer()?.pubkey
    const muted = settings().muted
    let n = [...this.items.values()].filter((i) => this.isNew(i.id, i.at)).length
    for (const m of this.inbox?.messages.values() ?? [])
      if (m.from !== me && !muted.includes(m.peer) && this.isNew(m.id, m.createdAt)) n++
    return n
  }

  private touch(): void {
    this.onchange.forEach((f) => f())
  }
}

export const mail = new Mail()
export function startMail(): void {
  mail.start()
  onIdentity(() => mail.start())
}

const refreshBadge = (): void => mail.onchange.forEach((f) => f())

const needKey = () =>
  h(
    'p',
    { class: 'status' },
    h('span', null, t('needKey')),
    h('a', { class: 'btn', href: '#/settings' }, t('settings')),
  )

export function postPage(): Page {
  const list = h('div')
  const paint = () => {
    if (!signer()) return fill(list, needKey())
    const items = [...mail.items.values()].sort((a, b) => b.at - a.at)
    const chats = mail.inbox?.conversations().filter((c) => !settings().muted.includes(c.peer)) ?? []
    fill(
      list,
      h(
        'section',
        null,
        h('h2', null, t('privateTab')),
        chats.length
          ? h(
              'ul',
              { class: 'mail' },
              chats.map((c) => {
                const m = c.messages.at(-1)!
                return h(
                  'li',
                  { class: m.from === c.peer && isNew(m.id, m.createdAt) ? 'new' : '' },
                  h(
                    'a',
                    { href: `#/inbox/${hexToNpub(c.peer)}` },
                    avatar(c.peer),
                    h('span', { class: 'line' }, h('b', null, displayName(c.peer)), h('span', null, m.text)),
                    h('time', null, ago(m.createdAt)),
                  ),
                )
              }),
            )
          : h('p', { class: 'hint' }, t('noMessages')),
      ),
      h(
        'section',
        null,
        h('h2', null, t('forYou')),
        items.length
          ? h(
              'ul',
              { class: 'mail' },
              items.map((i) =>
                h(
                  'li',
                  { class: isNew(i.id, i.at) ? 'new' : '' },
                  h(
                    'a',
                    { href: i.note ? `#/p/${noteCode(i.note)}` : '#/inbox' },
                    i.sats ? h('span', { class: 'marble zapped', 'aria-hidden': 'true' }, icon('bolt')) : avatar(i.who),
                    h(
                      'span',
                      { class: 'line' },
                      h(
                        'b',
                        null,
                        i.sats
                          ? t('zappedYou', { name: displayName(i.who), n: i.sats })
                          : t('answered', { name: displayName(i.who) }),
                      ),
                      h('span', null, i.text),
                    ),
                    h('time', null, ago(i.at)),
                  ),
                ),
              ),
            )
          : h('p', { class: 'hint' }, t('noActivity')),
      ),
    )
  }
  // Keep items marked as new until the page is left.
  const fresh = new Set<string>()
  const isNew = (id: string, at: number) => {
    if (mail.isNew(id, at)) fresh.add(id)
    return fresh.has(id)
  }
  mail.openInbox()
  mail.onchange.add(paint)
  const off = onProfile(paint)
  paint()
  return {
    title: t('inbox'),
    el: h('main', { class: 'page narrow' }, backLink(lastWall()), h('h1', null, t('inbox')), list),
    leave() {
      mail.onchange.delete(paint)
      off()
      markSeen([...mail.items.keys()])
      refreshBadge()
    },
  }
}

export function chatPage(npub: string): Page {
  const peer = npubToHex(npub)
  const name = h('h1')
  const log = h('ol', { class: 'chat' })
  const text = h('textarea', {
    id: 'dm',
    rows: '2',
    maxlength: '2000',
    placeholder: t('dmPlaceholder'),
    'aria-label': t('dmPlaceholder'),
  })
  const send = h('button', { class: 'btn', type: 'submit' }, icon('lock'), t('send'))
  const error = h('p', { class: 'error', role: 'alert' })
  const form = h(
    'form',
    {
      class: 'reply',
      novalidate: true,
      onsubmit: async (e: globalThis.Event) => {
        e.preventDefault()
        const s = signer()
        const words = text.value.trim()
        if (!s || !peer || send.disabled) return
        if (!words) return text.focus()
        send.disabled = true
        error.textContent = ''
        try {
          const m = await sendMessage(s, peer, words)
          text.value = ''
          mail.inbox?.add(m)
        } catch (x) {
          error.textContent = explain(x, t('dmFailed'))
        } finally {
          send.disabled = false
          text.focus()
        }
      },
    },
    text,
    send,
    error,
  )

  const unsure = h('p', { class: 'hint' })
  if (peer && !ctx.demo)
    void mailbox(peer).then(({ found }) => {
      if (!found) unsure.textContent = t('dmUnsure', { name: displayName(peer) })
    })

  let shown = -1
  const paint = () => {
    if (!peer) return
    name.textContent = displayName(peer)
    const messages = mail.inbox?.conversations().find((c) => c.peer === peer)?.messages ?? []
    if (messages.length === shown) return
    shown = messages.length
    fill(
      log,
      messages.map((m) =>
        h(
          'li',
          { class: m.from === peer ? 'theirs' : 'mine' },
          h('p', null, m.text),
          h('time', { title: dateTime(m.createdAt) }, ago(m.createdAt)),
        ),
      ),
    )
    log.lastElementChild?.scrollIntoView({ block: 'nearest' })
  }
  mail.openInbox()
  mail.onchange.add(paint)
  const off = onProfile(paint)
  paint()
  return {
    title: t('privateTab'),
    el: h(
      'main',
      { class: 'page narrow' },
      h('a', { class: 'back', href: '#/inbox' }, icon('back'), t('inbox')),
      name,
      !peer
        ? h('p', { class: 'status' }, t('badNpub'))
        : signer()
          ? [h('p', { class: 'hint' }, t('dmHint')), unsure, log, form]
          : needKey(),
    ),
    leave() {
      mail.onchange.delete(paint)
      off()
      if (peer)
        markSeen(
          mail.inbox
            ?.conversations()
            .find((c) => c.peer === peer)
            ?.messages.map((m) => m.id) ?? [],
        )
      refreshBadge()
    },
  }
}
