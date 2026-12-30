import type { Event, Filter } from 'nostr-tools'
import { isOpenBoard } from './boards'
import { config } from './config'
import { signer } from './identity'
import { Moderation, type Verdict } from './moderation'
import { net } from './net'
import { isExpired, isPlausible, isSensitive, isTooOld, type Pin, parsePin, rootOf, workOf, zapTargets } from './pins'
import { settings } from './store'
import { isGenuine, mayCheck, parseReceipt, type Zap } from './zaps'

export interface FeedOptions {
  /** Which notes belong here. */
  accept(pin: Pin): boolean
  /** npubs whose reports hide a note on this wall. */
  moderators: string[]
}

const MAX_PINS = 400
const MAX_ANSWERS = 300
const MAX_PER_PERSON = 15
const MAX_ANSWERS_PER_PERSON = 20
const MAX_RECEIPTS = 3000
/** Page size of a query, and how far to look back when a single key floods the board. */
const PAGE = 200
const MAX_PAGES = 10

export const mayWrite = (pubkey: string | undefined): boolean =>
  !config.members.length || (!!pubkey && config.members.includes(pubkey))

/** What may appear on this copy at all, before reports are counted. */
export const isWelcome = (e: Event): boolean =>
  isPlausible(e) && !isExpired(e) && !isSensitive(e) && !isTooOld(e) && mayWrite(e.pubkey) && workOf(e) >= config.minPow

const members = () => (config.members.length ? { authors: config.members } : {})

/** Live state of a board: notes, answers, zaps and removals. */
export class Feed {
  readonly pins = new Map<string, Pin>()
  readonly onchange = new Set<() => void>()
  readonly onzap = new Set<(zap: Zap) => void>()
  ready = false
  private readonly replies = new Map<string, Map<string, Event>>()
  private readonly zaps = new Map<string, Zap>()
  private readonly removed = new Map<string, Set<string>>()
  private readonly moderation = new Moderation((pubkey) => this.moderators().includes(pubkey))
  private verdicts: Map<string, Verdict> | null = null
  private readonly receipts = new Set<string>()
  /** Receipt per invoice. Some wallets send more than one. */
  private readonly payments = new Map<string, string>()
  /** Zaps that cannot be verified without contacting the author's own server. */
  private readonly unchecked = new Map<string, Zap>()
  /** The note opened on its own page. */
  private open = ''
  private waiting = 0
  private stopMain: () => void
  private stopAround: (() => void) | null = null
  private timer: ReturnType<typeof setTimeout> | undefined
  private paint: ReturnType<typeof setTimeout> | undefined
  private closed = false
  private born = Math.floor(Date.now() / 1000)

  constructor(
    filters: Filter[],
    private readonly o: FeedOptions,
  ) {
    let heard = 0
    // With a member list, only ask relays for those authors.
    if (config.members.length) filters = filters.map((f) => (f.ids ? f : { ...f, authors: config.members }))
    this.stopMain = net().subscribe(filters, {
      onevent: (e) => {
        heard++
        this.addPin(e)
      },
      oneose: () => {
        this.ready = true
        this.touch()
        if (heard >= PAGE)
          for (const f of filters)
            void this.lookBack(
              f,
              () => this.pins.size >= 60,
              (e) => this.addPin(e),
            )
      },
    })
  }

  /**
   * Relays return the newest notes only. If one key posts hundreds, everybody else
   * drops out of that window, so older pages are loaded until the board is filled.
   */
  private async lookBack(filter: Filter, enough: () => boolean, take: (e: Event) => void): Promise<void> {
    let until: number | undefined
    for (let page = 0; page < MAX_PAGES && !this.closed && !enough(); page++) {
      const { events } = await net().query([{ ...filter, limit: PAGE, ...(until ? { until } : {}) }], 5000)
      if (this.closed) return
      events.forEach(take)
      if (events.length < PAGE) return
      const oldest = events.map((e) => e.created_at).sort((a, b) => b - a)[PAGE - 1]!
      until = until === oldest ? oldest - 1 : oldest
    }
  }

  /** Loads answers and zaps of an opened note separately from the rest of the board. */
  focus(id: string): void {
    if (this.open === id) return
    this.open = id
    if (this.pins.has(id)) this.around(id)
  }

  private around(id: string): void {
    const people = () => new Set([...(this.replies.get(id)?.values() ?? [])].map((e) => e.pubkey)).size
    void this.lookBack(
      { kinds: [1], '#e': [id], ...members() },
      () => people() >= 60,
      (e) => this.addAround(e),
    )
    void this.lookBack(
      { kinds: [9735], '#e': [id] },
      () => this.receipts.size >= MAX_RECEIPTS,
      (e) => this.addAround(e),
    )
  }

  private touch(): void {
    this.verdicts = null
    this.paint ??= setTimeout(() => {
      this.paint = undefined
      if (!this.closed) this.onchange.forEach((f) => f())
    }, 40)
  }

  addPin(e: Event): void {
    if (this.pins.has(e.id)) return
    const pin = parsePin(e)
    if (!pin || !this.o.accept(pin) || !isOpenBoard(pin.board) || !isWelcome(e)) return
    // The limit per person comes first, then the one for the board.
    const own = [...this.pins.values()].filter((p) => p.pubkey === pin.pubkey)
    if (own.length >= MAX_PER_PERSON && !this.makeRoom(pin, own)) return
    if (this.pins.size >= MAX_PINS && !this.makeRoom(pin, this.pins.values())) return
    this.pins.set(pin.id, pin)
    this.touch()
    this.rewatch()
    if (pin.id === this.open) this.around(pin.id)
  }

  /** Relays may ignore the limit. Drops the oldest note, unless the new one is older. */
  private makeRoom(pin: Pin, among: Iterable<Pin>): boolean {
    let oldest = pin
    for (const p of among) if (p.createdAt < oldest.createdAt) oldest = p
    if (oldest === pin) return false
    this.pins.delete(oldest.id)
    this.replies.delete(oldest.id)
    return true
  }

  private rewatch(): void {
    clearTimeout(this.timer)
    // Debounce with an upper bound, or a steady stream of notes would delay removals forever.
    this.waiting ||= Date.now()
    this.timer = setTimeout(
      () => {
        this.waiting = 0
        this.watchAround()
      },
      Math.max(0, Math.min(300, this.waiting + 1500 - Date.now())),
    )
  }

  /** Subscribes to everything that refers to the notes on the board. */
  private watchAround(): void {
    if (this.closed) return
    const notes = [...this.pins.values()].map((p) => p.event)
    const answers = [...this.replies.values()].flatMap((thread) => [...thread.values()])
    // Notes first: a flood of answers must not push them out of the request.
    notes.push(...answers.sort((a, b) => b.created_at - a.created_at).slice(0, 500 - notes.length))
    const ids = notes.map((n) => n.id)
    const mods = this.moderators()
    const filters: Filter[] = [
      // One filter per kind, so that many answers cannot crowd out zaps and removals.
      { kinds: [1], '#e': ids, limit: 500, ...members() },
      { kinds: [9735], '#e': ids, limit: 500 },
      { kinds: [5], '#e': ids, authors: [...new Set(notes.map((n) => n.pubkey))] },
    ]
    const kinds = [1984, 1985]
    const spoken = [...this.zaps.values()]
      .filter((z) => z.comment)
      .map((z) => z.id)
      .slice(-300)
    const targets = [ids, spoken].filter((list) => list.length)
    for (const list of targets) {
      // Separate queries for moderators, people from this board and everybody else, so
      // that reports from fresh keys cannot crowd out the ones that count.
      if (mods.length) filters.push({ kinds, '#e': list, authors: mods })
      if (config.autoHidePercent > 0 || this.isModerator()) {
        const people = [...this.people()].slice(0, 300)
        if (people.length) filters.push({ kinds: [1984], '#e': list, authors: people, limit: 500 })
        filters.push({ kinds: [1984], '#e': list, limit: 500 })
      }
    }
    const old = this.stopAround
    this.stopAround = net().subscribe(filters, { onevent: (e) => this.addAround(e) })
    old?.()
  }

  addAround(e: Event): void {
    if (e.kind === 1) {
      if (!isWelcome(e)) return
      const root = rootOf(e)
      if (!root || !this.pins.has(root)) return
      const thread = this.replies.get(root) ?? new Map<string, Event>()
      if (thread.has(e.id)) return
      const own = [...thread.values()].filter((x) => x.pubkey === e.pubkey)
      const share = e.pubkey === this.pins.get(root)!.pubkey ? MAX_ANSWERS : MAX_ANSWERS_PER_PERSON
      const crowd = own.length >= share ? own : thread.size >= MAX_ANSWERS ? [...thread.values()] : []
      if (crowd.length) {
        const oldest = crowd.reduce((a, b) => (b.created_at < a.created_at ? b : a))
        if (oldest.created_at >= e.created_at) return
        thread.delete(oldest.id)
      }
      thread.set(e.id, e)
      this.replies.set(root, thread)
      this.touch()
      this.rewatch()
    } else if (e.kind === 9735) {
      if (this.receipts.has(e.id) || this.receipts.size >= MAX_RECEIPTS) return
      this.receipts.add(e.id)
      const zap = parseReceipt(e)
      if (zap) void this.checkZap(zap)
    } else if (e.kind === 5) {
      for (const t of e.tags) {
        // Only authors can remove their notes, so ignore all other deletions.
        if (t[0] !== 'e' || !t[1] || (this.pins.get(t[1])?.pubkey ?? this.findReply(t[1])?.pubkey) !== e.pubkey)
          continue
        const by = this.removed.get(t[1]) ?? new Set<string>()
        by.add(e.pubkey)
        this.removed.set(t[1], by)
      }
      this.touch()
    } else if (e.kind === 1984 || e.kind === 1985) {
      if (!isPlausible(e) || (workOf(e) < config.minPow && !this.moderators().includes(e.pubkey))) return
      this.moderation.take(e)
      this.touch()
    }
  }

  private async checkZap(zap: Zap, asked = false): Promise<void> {
    const note = this.pins.get(zap.noteId)?.event ?? this.findReply(zap.noteId)
    // Count sats for the author or for others in the note's split, but not donations.
    if (
      !note ||
      (zap.to === config.supportPubkey && zap.to !== note.pubkey) ||
      (note.pubkey !== zap.to && !zapTargets(note).some((t) => t.pubkey === zap.to))
    )
      return
    if (!asked && !(await mayCheck(zap))) {
      if (this.closed) return
      this.unchecked.set(zap.id, zap)
      return this.touch()
    }
    if (!(await isGenuine(zap))) {
      // The provider may be offline, so try again with the next refresh.
      this.receipts.delete(zap.id)
      return
    }
    if (this.closed || (this.payments.get(zap.invoice) ?? zap.id) !== zap.id) return
    this.payments.set(zap.invoice, zap.id)
    this.zaps.set(zap.id, zap)
    this.touch()
    // Has anybody already reported these words?
    if (zap.comment) this.rewatch()
    if (zap.createdAt >= this.born - 5) this.onzap.forEach((f) => f(zap))
  }

  private findReply(id: string): Event | undefined {
    for (const thread of this.replies.values()) if (thread.has(id)) return thread.get(id)
    return undefined
  }

  private gone(e: Event): boolean {
    const s = settings()
    return (
      this.removed.get(e.id)?.has(e.pubkey) === true ||
      this.isHidden(e.id, e.pubkey) ||
      s.hidden.includes(e.id) ||
      s.muted.includes(e.pubkey) ||
      isExpired(e)
    )
  }

  visible(): Pin[] {
    const perPerson = new Map<string, number>()
    return [...this.pins.values()]
      .filter((p) => !this.gone(p.event))
      .sort((a, b) => b.createdAt - a.createdAt || (a.id < b.id ? 1 : -1))
      .filter((p) => {
        const n = (perPerson.get(p.pubkey) ?? 0) + 1
        perPerson.set(p.pubkey, n)
        return n <= MAX_PER_PERSON
      })
  }

  thread(id: string): Event[] {
    return [...(this.replies.get(id)?.values() ?? [])]
      .filter((e) => !this.gone(e))
      .sort((a, b) => a.created_at - b.created_at)
  }

  zapsOn(id: string): Zap[] {
    return [...this.zaps.values()].filter((z) => z.noteId === id).sort((a, b) => b.sats - a.sats)
  }

  /** Zaps with a comment. Comments can be reported, removed and muted like notes. */
  words(id: string): Zap[] {
    const s = settings()
    return this.zapsOn(id).filter(
      (z) =>
        z.comment &&
        mayWrite(z.from) &&
        !this.isHidden(z.id, z.from) &&
        !s.hidden.includes(z.id) &&
        !s.muted.includes(z.from),
    )
  }

  sats(id: string): number {
    return this.zapsOn(id).reduce((s, z) => s + z.sats, 0)
  }

  /** Number of zaps on this note that the reader has to check by hand. */
  uncheckedOn(id: string): number {
    return [...this.unchecked.values()].filter((z) => z.noteId === id).length
  }

  checkNow(id: string): void {
    for (const z of [...this.unchecked.values()].filter((z) => z.noteId === id)) {
      this.unchecked.delete(z.id)
      void this.checkZap(z, true)
    }
    this.touch()
  }

  private moderators(): string[] {
    return [...new Set([...this.o.moderators, ...config.moderators])]
  }

  isModerator(): boolean {
    const me = signer()?.pubkey
    return !!me && this.moderators().includes(me)
  }

  private people(): Set<string> {
    const people = new Set<string>()
    for (const pin of this.pins.values()) people.add(pin.pubkey)
    for (const thread of this.replies.values()) for (const e of thread.values()) people.add(e.pubkey)
    return people
  }

  verdictOn(id: string): Verdict {
    if (!this.verdicts) {
      const authors = new Map<string, string>()
      for (const pin of this.pins.values()) authors.set(pin.id, pin.pubkey)
      for (const thread of this.replies.values()) for (const e of thread.values()) authors.set(e.id, e.pubkey)
      for (const zap of this.zaps.values()) if (zap.comment) authors.set(zap.id, zap.from)
      this.verdicts = this.moderation.judge({ people: this.people(), authors })
    }
    return this.verdicts.get(id) ?? Moderation.clear
  }

  /** Shown to the author and to moderators, who still see hidden notes. */
  private isHidden(id: string, author: string): boolean {
    if (!this.verdictOn(id).hiddenBy) return false
    return signer()?.pubkey !== author && !this.isModerator()
  }

  close(): void {
    this.closed = true
    clearTimeout(this.timer)
    clearTimeout(this.paint)
    this.stopMain()
    this.stopAround?.()
  }
}
